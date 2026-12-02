// The execution engine. It interprets node graphs: events start chains, execution
// wires set the order, and data wires pull values when a node needs them.
import { NODES, pinsOf } from './catalog.js';
import { coerce, TYPES } from './types.js';
import { normalizeCombo } from './keys.js';

export const LIMITS = { loop: 100000, steps: 500000, depth: 200, runs: 300 };

export class NodeError extends Error {
  constructor(message, graph, node) {
    super(message);
    this.graph = graph;
    this.node = node;
  }
}
class StopSignal extends Error {}

const channel = new MessageChannel();
const waiting = [];
channel.port1.onmessage = () => waiting.shift()?.();
channel.port1.unref?.();
channel.port2.unref?.();
const macrotask = () => new Promise((r) => { waiting.push(r); channel.port2.postMessage(0); });

class Variables {
  constructor(list) {
    this.map = new Map();
    for (const v of list || []) this.create(v.name, v.type, v.value);
  }
  create(name, type, value) {
    if (!name) throw new Error('a variable needs a name');
    if (!(type in TYPES) || type === 'exec') throw new Error(`unknown variable type "${type}"`);
    const empty = value === undefined || value === null || (value === '' && type !== 'string');
    this.map.set(name, { type, value: coerce(empty ? TYPES[type].def : value, type) });
    return this.get(name);
  }
  entry(name) {
    const v = this.map.get(name);
    if (!v) throw new Error(`variable "${name}" does not exist`);
    return v;
  }
  type(name) { return this.entry(name).type; }
  get(name) { const v = this.entry(name).value; return Array.isArray(v) ? v.slice() : v; }
  set(name, value) { const v = this.entry(name); v.value = coerce(value, v.type); return this.get(name); }
}

class Timers {
  constructor(engine) { this.engine = engine; this.map = new Map(); }
  start(name, seconds, repeat) {
    this.stop(name);
    const t = { ms: Math.max(10, seconds * 1000), repeat, count: 0, handle: 0 };
    this.map.set(name, t);
    this.arm(name, t);
  }
  arm(name, t) {
    t.handle = setTimeout(() => {
      if (this.map.get(name) !== t) return;
      t.count++;
      if (t.repeat) this.arm(name, t);
      this.engine.emit('timer', { name, value: t.count });
    }, t.ms);
  }
  stop(name) { const t = this.map.get(name); if (t) clearTimeout(t.handle); }
  reset(name) {
    const t = this.map.get(name);
    if (!t) throw new Error(`timer "${name}" has not been started`);
    clearTimeout(t.handle);
    t.count = 0;
    this.arm(name, t);
  }
  clear() { for (const n of this.map.keys()) this.stop(n); this.map.clear(); }
}

export class Engine {
  constructor(project, rt, limits = {}) {
    this.project = project;
    this.rt = rt;
    this.limits = { ...LIMITS, ...limits };
    this.vars = new Variables(project.variables);
    this.timers = new Timers(this);
    this.last = new Map(); // most recent outputs of every node
    this.active = new Set();
    this.busy = new Set(); // coalesced events that are still running
    this.sleepers = new Set();
    this.generation = 0;
    this.stopped = false;
    this.closing = false;
    this.lastYield = 0;
    this.graphs = (project.graphs || []).map((g) => this.index(g));
  }

  index(g) {
    const nodes = new Map(g.nodes.map((n) => [n.id, n]));
    const inputs = new Map(), flows = new Map(), used = new Set();
    for (const l of g.links) {
      const source = nodes.get(l.from.node);
      const def = source && NODES.get(source.type);
      const out = def && pinsOf(def, source, this.project).outputs.find((p) => p.name === l.from.pin);
      if (!out || !nodes.has(l.to.node)) continue; // reported by validation
      used.add(`${l.from.node}|${l.from.pin}`);
      if (out.type === 'exec') flows.set(`${l.from.node}|${l.from.pin}`, l.to.node);
      else inputs.set(`${l.to.node}|${l.to.pin}`, l.from);
    }
    return { id: g.id, name: g.name, nodes, inputs, flows, used };
  }

  def(graph, node) {
    const d = NODES.get(node.type);
    if (!d) throw new NodeError(`unknown node type "${node.type}"`, graph, node);
    return pinsOf(d, node, this.project);
  }

  /** Starts every event node listening for `name`. Resolves when those chains end. */
  emit(name, payload = {}) {
    if (this.stopped) return Promise.resolve();
    const started = [];
    for (const graph of this.graphs) {
      for (const node of graph.nodes.values()) {
        const def = NODES.get(node.type);
        if (def?.kind !== 'event' || def.on !== name || !this.matches(def, node, payload)) continue;
        const key = `${graph.id}|${node.id}`;
        const coalesce = def.coalesce || name === 'timer';
        if (coalesce && this.busy.has(key)) continue;
        if (this.active.size >= this.limits.runs) {
          this.rt.console.log('warn', `Too many event chains are running; "${def.title}" was skipped.`);
          continue;
        }
        if (coalesce) this.busy.add(key);
        started.push(this.start(graph, node, def, payload).finally(() => this.busy.delete(key)));
      }
    }
    return Promise.all(started);
  }

  matches(def, node, payload) {
    const p = node.props || {};
    return def.inputs.every((pin) => {
      const want = p[pin.name] ?? pin.def;
      if (pin.name === 'element') return want === payload.id;
      if (pin.name === 'key') return !want || normalizeCombo(want) === payload.key;
      if (pin.name === 'item') return !want || String(want).toLowerCase() === String(payload.item).toLowerCase();
      if (pin.name === 'name') return want === payload.name;
      return true;
    });
  }

  async start(graph, node, def, payload) {
    const run = { outputs: new Map(), steps: 0, depth: 0, generation: this.generation };
    this.active.add(run);
    try {
      this.trace(graph, node, 'exec');
      const values = {};
      for (const o of def.data) values[o.name] = coerce(payload[o.name] ?? payload.value ?? o.def, o.type);
      this.store(run, graph, node, values);
      await this.follow(graph, node, 'then', run);
    } catch (e) {
      if (!(e instanceof StopSignal)) this.report(e, graph, node);
    } finally {
      this.active.delete(run);
    }
  }

  report(e, graph, node) {
    const g = e.graph || graph, n = e.node || node;
    const title = NODES.get(n?.type)?.title || n?.type || '?';
    this.rt.console.log('error', `[${g?.name} > ${title} (${n?.id})] ${e.message}`, { graph: g?.id, node: n?.id });
    this.trace(g, n, 'error');
  }

  trace(graph, node, kind) { this.rt.trace?.(graph.id, node.id, kind); }

  check(run) {
    if (this.stopped || run.generation !== this.generation) throw new StopSignal();
  }

  /** Runs the chain connected to an execution output. Linear chains do not recurse. */
  async follow(graph, node, pinName, run) {
    let next = graph.flows.get(`${node.id}|${pinName}`);
    while (next !== undefined) {
      this.check(run);
      const current = graph.nodes.get(next);
      if (++run.steps > this.limits.steps) {
        throw new NodeError(`more than ${this.limits.steps} nodes ran without a Delay. This looks like an infinite loop, so it was stopped.`, graph, current);
      }
      await this.tick(run);
      const result = await this.execute(graph, current, run);
      next = result === null ? undefined : graph.flows.get(`${current.id}|${result}`);
    }
  }

  /** Hands control back to the window regularly so that long loops never freeze it. */
  async tick(run) {
    if (!this.closing && Date.now() - this.lastYield > 24) {
      await macrotask();
      this.lastYield = Date.now();
      this.check(run);
    }
  }

  async execute(graph, node, run) {
    const def = this.def(graph, node);
    if (def.kind !== 'exec') throw new NodeError('this node cannot be executed', graph, node);
    this.trace(graph, node, 'exec');
    const ctx = this.context(graph, node, def, run);
    try {
      const args = {};
      const memo = new Map();
      for (const p of def.inputs) {
        if (p.type === 'exec' || def.lazy?.includes(p.name)) continue;
        args[p.name] = await this.input(graph, node, p, run, memo, new Set());
      }
      this.check(run);
      const result = await def.run(ctx, args);
      this.check(run);
      if (def.data.length) ctx.out(result);
    } catch (e) {
      if (e instanceof StopSignal || e instanceof NodeError) throw e;
      throw new NodeError(e.message || String(e), graph, node);
    }
    return ctx.next;
  }

  store(run, graph, node, values) {
    const key = `${graph.id}|${node.id}`;
    run.outputs.set(key, values);
    this.last.set(key, values);
  }

  shape(def, result) {
    if (def.data.length === 1) return { [def.data[0].name]: result };
    return result || {};
  }

  context(graph, node, def, run) {
    const engine = this;
    return {
      rt: this.rt, vars: this.vars, timers: this.timers, limits: this.limits, node, graph, next: 'then',
      out(value) { engine.store(run, graph, node, engine.shape(def, value)); },
      input(name) { return engine.input(graph, node, def.inputs.find((p) => p.name === name), run, new Map(), new Set()); },
      isConnected: (pinName) => graph.flows.has(`${node.id}|${pinName}`),
      tick: () => { engine.check(run); return engine.tick(run); },
      async flow(pinName) {
        if (++run.depth > engine.limits.depth) {
          throw new NodeError('circular execution detected: the execution wires keep leading back into this node', graph, node);
        }
        try { await engine.follow(graph, node, pinName, run); } finally { run.depth--; }
      },
      async sleep(ms) {
        if (engine.closing) return;
        await new Promise((resolve) => {
          const s = { handle: 0, resolve };
          s.handle = setTimeout(() => { engine.sleepers.delete(s); resolve(); }, Math.max(4, Math.min(ms, 2147483647)));
          engine.sleepers.add(s);
        });
        engine.check(run);
        run.steps = 0; // a real wait proves the chain is not spinning
      },
      stop(all) {
        if (all) engine.halt();
        throw new StopSignal();
      },
    };
  }

  async input(graph, node, p, run, memo, stack) {
    const link = graph.inputs.get(`${node.id}|${p.name}`);
    const label = p.label || p.name;
    let value;
    if (link && !p.param) {
      value = await this.output(graph, link, run, memo, stack);
    } else {
      if (p.needsLink) throw new NodeError(`input "${label}" must be connected to a value`, graph, node);
      value = node.props?.[p.name] ?? p.def;
    }
    if (p.required && (value === '' || value === null || value === undefined)) {
      const what = p.widget === 'element' ? 'no element is selected' : p.widget === 'variable' ? 'no variable is selected' : `input "${label}" is empty`;
      throw new NodeError(what, graph, node);
    }
    try {
      return coerce(value, p.type);
    } catch (e) {
      throw new NodeError(`input "${label}": ${e.message}`, graph, node);
    }
  }

  /** The value on an output pin: data nodes are evaluated now, others report their last result. */
  async output(graph, from, run, memo, stack) {
    const node = graph.nodes.get(from.node);
    const def = this.def(graph, node);
    const key = `${graph.id}|${node.id}`;
    if (def.kind !== 'pure') {
      const values = run.outputs.get(key) ?? this.last.get(key);
      if (!values) throw new NodeError(`"${def.title}" has not run yet, so its output has no value`, graph, node);
      const v = values[from.pin];
      return Array.isArray(v) ? v.slice() : v;
    }
    let values = memo.get(node.id);
    if (!values) {
      if (stack.has(node.id)) throw new NodeError('circular data connection: this value depends on itself', graph, node);
      if (stack.size > 400) throw new NodeError('the chain of data nodes is too deep', graph, node);
      stack.add(node.id);
      const args = {};
      for (const p of def.inputs) args[p.name] = await this.input(graph, node, p, run, memo, stack);
      stack.delete(node.id);
      try {
        values = this.shape(def, await def.run(this.context(graph, node, def, run), args));
      } catch (e) {
        if (e instanceof NodeError) throw e;
        throw new NodeError(e.message, graph, node);
      }
      this.trace(graph, node, 'data');
      memo.set(node.id, values);
      this.last.set(key, values);
    }
    const v = values[from.pin];
    return Array.isArray(v) ? v.slice() : v;
  }

  /** Cancels all running chains and timers. New events still work afterwards. */
  halt() {
    this.generation++;
    this.timers.clear();
    for (const s of this.sleepers) { clearTimeout(s.handle); s.resolve(); }
    this.sleepers.clear();
  }

  stop() { this.stopped = true; this.halt(); }

  /** Runs On Application Close chains. Delays are skipped because the window is closing. */
  async close() {
    if (this.closing || this.stopped) return;
    this.halt();
    this.closing = true;
    await this.emit('close');
    this.stop();
  }
}

// Project validation used by the editor, the preview button and the build window.
import { NODES, pinsOf } from './catalog.js';
import { compatible, coerce, TYPES } from './types.js';
import { ELEMENT_TYPES } from './elements.js';

export const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const idProblem = (id) => (ID_PATTERN.test(id) ? '' : 'IDs start with a letter or _ and use only letters, digits and _ (up to 64 characters).');

/** Element IDs created at run time by Create nodes with a fixed ID. */
export function declaredElements(project) {
  const out = new Map();
  for (const g of project.graphs) {
    for (const n of g.nodes) {
      const def = NODES.get(n.type);
      const p = def?.inputs.find((x) => x.name === 'id' && x.declares);
      if (!p || g.links.some((l) => l.to.node === n.id && l.to.pin === 'id')) continue;
      const id = n.props?.id ?? p.def;
      if (id) out.set(id, n.type.split('.')[0]);
    }
  }
  return out;
}

export function declaredVariables(project) {
  const out = new Map((project.variables || []).map((v) => [v.name, v.type]));
  for (const g of project.graphs) {
    for (const n of g.nodes) if (n.type === 'var.create' && n.props?.name && !out.has(n.props.name)) out.set(n.props.name, n.props.varType || 'string');
  }
  return out;
}

export function validate(project, assets = null) {
  const issues = [];
  const add = (level, message, where = {}) => issues.push({ level, message, ...where });
  const asset = (v, where, what) => {
    if (assets && typeof v === 'string' && v.startsWith('Assets/') && !assets.has(v)) add('error', `Missing asset "${v}" used by ${what}.`, where);
  };

  const elements = new Map();
  const lower = new Set();
  for (const e of project.elements) {
    const where = { element: e.id };
    if (idProblem(e.id)) add('error', `Invalid element ID "${e.id}".`, where);
    if (lower.has(String(e.id).toLowerCase())) add('error', `Duplicate element ID "${e.id}".`, where);
    lower.add(String(e.id).toLowerCase());
    if (!ELEMENT_TYPES[e.type]) add('error', `Element "${e.id}" has unknown type "${e.type}".`, where);
    elements.set(e.id, e.type);
    for (const v of Object.values(e.props)) asset(v, where, `element ${e.id}`);
  }
  for (const e of project.elements) {
    if (!e.parent) continue;
    const parent = project.elements.find((p) => p.id === e.parent);
    if (!parent) add('error', `Element "${e.id}" is inside a missing element "${e.parent}".`, { element: e.id });
    else if (!ELEMENT_TYPES[parent.type]?.container) add('error', `"${parent.id}" cannot contain other elements.`, { element: e.id });
  }
  asset(project.settings.icon, {}, 'the project icon');

  const created = declaredElements(project);
  const variables = declaredVariables(project);
  const varNames = new Set();
  for (const v of project.variables || []) {
    if (!v.name) add('error', 'A variable has no name.');
    if (varNames.has(v.name)) add('error', `Duplicate variable "${v.name}".`);
    varNames.add(v.name);
    if (!(v.type in TYPES) || v.type === 'exec') add('error', `Variable "${v.name}" has an unknown type.`);
  }

  for (const g of project.graphs) {
    const nodes = new Map();
    for (const n of g.nodes) {
      if (nodes.has(n.id)) add('error', `Duplicate node ${n.id}.`, { graph: g.id, node: n.id });
      nodes.set(n.id, n);
    }
    const info = (n) => { const d = NODES.get(n.type); return d && pinsOf(d, n, project); };
    const linkedIn = new Map(), execOut = new Set(), flows = new Map(), deps = new Map();
    const push = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
    for (const l of g.links) {
      const a = nodes.get(l.from.node), b = nodes.get(l.to.node);
      if (!a || !b) { add('error', 'A connection points to a missing node.', { graph: g.id, node: (a || b)?.id }); continue; }
      const out = info(a)?.outputs.find((p) => p.name === l.from.pin);
      const inp = info(b)?.inputs.find((p) => p.name === l.to.pin);
      if (!out || !inp || inp.param) { add('error', `Broken connection: pin "${!out ? l.from.pin : l.to.pin}" does not exist.`, { graph: g.id, node: !out ? a.id : b.id }); continue; }
      if (!compatible(out.type, inp.type)) {
        add('error', `Incompatible connection: ${TYPES[out.type].name} cannot connect to ${TYPES[inp.type].name}.`, { graph: g.id, node: b.id });
      }
      if (out.type === 'exec') {
        const key = `${a.id}|${out.name}`;
        if (execOut.has(key)) add('error', 'An execution output has two connections. Use a Sequence node.', { graph: g.id, node: a.id });
        execOut.add(key);
        push(flows, a.id, b.id);
      } else {
        const key = `${b.id}|${inp.name}`;
        if (linkedIn.has(key)) add('error', `Input "${inp.label}" has two connections.`, { graph: g.id, node: b.id });
        linkedIn.set(key, a.id);
        push(deps, b.id, a.id);
      }
    }
    // Nodes that can actually run: reachable by execution from an event, plus their data sources.
    const live = new Set();
    const visit = (id) => {
      const todo = [id];
      while (todo.length) {
        const x = todo.pop();
        if (live.has(x)) continue;
        live.add(x);
        todo.push(...(flows.get(x) || []), ...(deps.get(x) || []));
      }
    };
    for (const n of g.nodes) if (NODES.get(n.type)?.kind === 'event') visit(n.id);

    for (const n of g.nodes) {
      const def = info(n);
      const where = { graph: g.id, node: n.id };
      if (!def) { add('error', `Unknown node type "${n.type}".`, where); continue; }
      const level = live.has(n.id) ? 'error' : 'warning';
      const label = (p) => `"${def.title}": ${p.label || p.name}`;
      for (const p of def.inputs) {
        if (p.type === 'exec' || (!p.param && linkedIn.has(`${n.id}|${p.name}`))) continue;
        const value = n.props?.[p.name] ?? p.def;
        const empty = value === '' || value === null;
        if (p.needsLink) { add(level, `${label(p)} must be connected.`, where); continue; }
        if (p.required && empty) { add(level, `${label(p)} is not set.`, where); continue; }
        if (empty) continue;
        if (p.widget === 'element') {
          const kind = elements.get(value) ?? created.get(value);
          if (!kind) add(level, `"${def.title}" refers to a missing element "${value}".`, where);
          else if (p.kinds && !p.kinds.includes(kind)) add(level, `"${def.title}" needs ${p.kinds.join(' or ')}, but "${value}" is a ${kind}.`, where);
        }
        if (p.widget === 'variable' && !variables.has(value)) add(level, `"${def.title}" refers to a missing variable "${value}".`, where);
        if (p.widget === 'asset') asset(value, where, def.title);
        if (!['object', 'string'].includes(p.type)) {
          try { coerce(value, p.type); } catch (e) { add(level, `${label(p)}: ${e.message}.`, where); }
        }
      }
    }

    // Cycle detection (iterative depth-first search).
    const cycle = (edges, report) => {
      const state = new Map();
      for (const start of nodes.keys()) {
        if (state.has(start)) continue;
        const stack = [[start, 0]];
        state.set(start, 1);
        while (stack.length) {
          const top = stack[stack.length - 1];
          const next = (edges.get(top[0]) || [])[top[1]++];
          if (next === undefined) { state.set(top[0], 2); stack.pop(); continue; }
          if (state.get(next) === 1) { report(next, stack.map((s) => s[0]).slice(stack.findIndex((s) => s[0] === next))); return; }
          if (!state.has(next)) { state.set(next, 1); stack.push([next, 0]); }
        }
      }
    };
    // Only data nodes recompute their inputs, so only a loop made of data nodes is fatal.
    const pureDeps = new Map([...deps].map(([k, v]) => [k, NODES.get(nodes.get(k).type)?.kind === 'pure' ? v.filter((x) => NODES.get(nodes.get(x).type)?.kind === 'pure') : []]));
    cycle(pureDeps, (id) => add('error', 'Circular data connection: a value depends on itself.', { graph: g.id, node: id }));
    cycle(flows, (id, members) => {
      if (!members.some((m) => nodes.get(m).type === 'logic.delay')) {
        add('warning', 'Execution wires form a circle without a Delay. It will be stopped by the loop protection if it never exits.', { graph: g.id, node: id });
      }
    });
  }
  return issues;
}

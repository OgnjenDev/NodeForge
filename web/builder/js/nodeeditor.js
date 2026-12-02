// The Code tab: node library, graph canvas with curved wires, variables and node properties.
import { h } from '/shared/dom.js';
import { NODES, CATEGORIES, pinsOf } from '/shared/nodes/index.js';
import { TYPES, compatible, toText } from '/shared/types.js';
import { icon } from '/shared/icons.js';
import { confirmBox, promptBox, openWindow, dialogOpen } from '/shared/dialogs.js';
import { S, on, emit, commit, graph, currentGraph, nodeDef, variables, elementIds, element, log, status } from './store.js';
import { editorFor, searchPopup } from './editors.js';
import { contextMenu } from './menus.js';

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
let canvas, world, wires, nodeLayer, commentLayer, tempWire = null;
let clipboard = null, spaceDown = false, selectedLink = null, librarySearch = '';
let lastPointer = { x: 200, y: 150 };
const closedCats = new Set(CATEGORIES.map((c) => c.id).filter((id) => id !== 'app'));
const errorNodes = new Set();

const view = () => (S.project.editor.views[S.graphId] ||= { x: 40, y: 40, z: 1 });
const catOf = (def) => CATEGORIES.find((c) => c.id === def.cat);
const snap = (v) => (S.prefs.nodeSnap ? Math.round(v / S.prefs.nodeGridSize) * S.prefs.nodeGridSize : Math.round(v));
const newId = (g, prefix, list) => { let n = list.length + 1; while (list.some((x) => x.id === prefix + n)) n++; return prefix + n; };

export const nodeEditor = {
  init() {
    canvas = $('graph-canvas');
    commentLayer = h('div');
    wires = document.createElementNS(SVG, 'svg');
    wires.setAttribute('class', 'wires');
    nodeLayer = h('div');
    world = h('div', { class: 'graph-world' }, commentLayer, wires, nodeLayer);
    canvas.append(world);
    wireCanvas();
    buildToolbar();
    $('node-search').addEventListener('input', (e) => { librarySearch = e.target.value; library(); });
    library();
    on((what, source) => {
      if (what === 'project') errorNodes.clear();
      if (!S.project) return;
      if (what === 'project' || what === 'assets' || what === 'prefs') renderAll();
      if (what === 'change') {
        // An inline field already shows its new value; rebuilding would steal the focus.
        if (source === 'inline') { drawWires(); inspector(); variablePanel(); }
        else renderAll(source === 'inspector');
      }
      if (what === 'selection') { /* element selection does not affect the graph */ }
      if (what === 'tab' && S.tab === 'code') renderAll();
    });
  },
  copy, paste: () => paste(), cut() { copy(); remove(); }, duplicate, delete: remove,
  selectAll() { S.nodeSel = new Set(currentGraph().nodes.map((n) => n.id)); markSelection(); inspector(); },
  zoomBy: (f) => zoomAt(f, canvas.clientWidth / 2, canvas.clientHeight / 2),
  zoomReset: () => zoomAt(1 / view().z, canvas.clientWidth / 2, canvas.clientHeight / 2),
  zoomFit: () => frame(),
  find: findNode,
  keydown,
  goto(graphId, nodeId) {
    const g = graph(graphId);
    const n = g?.nodes.find((x) => x.id === nodeId);
    if (!n) return status('That node no longer exists.');
    emit('showTab', 'code');
    S.graphId = graphId;
    S.nodeSel = new Set([nodeId]);
    const v = view();
    v.z = Math.max(v.z, 0.8);
    v.x = canvas.clientWidth / 2 - (n.x + 90) * v.z;
    v.y = canvas.clientHeight / 2 - (n.y + 40) * v.z;
    renderAll();
  },
  /** Highlights a node (and its outgoing execution wire) while the preview runs. */
  flash(graphId, nodeId, kind) {
    if (kind === 'error') errorNodes.add(`${graphId}|${nodeId}`);
    if (graphId !== S.graphId) return;
    const el = nodeLayer.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`);
    if (!el) return;
    const cls = kind === 'error' ? 'failed' : 'running';
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    for (const w of wires.querySelectorAll(`g[data-to="${CSS.escape(nodeId)}"].exec`)) { w.classList.remove('running'); void w.getBBox(); w.classList.add('running'); }
    if (kind !== 'error') { clearTimeout(el.nfTimer); el.nfTimer = setTimeout(() => el.classList.remove('running'), 700); }
  },
  clearHighlights() { errorNodes.clear(); for (const el of nodeLayer.querySelectorAll('.failed,.running')) el.classList.remove('failed', 'running'); },
};

// ---------- creating and removing ----------
function createNode(type, x, y, props = {}, quiet = false) {
  const g = currentGraph();
  const def = NODES.get(type);
  const values = {};
  for (const p of def.inputs) if (p.type !== 'exec') values[p.name] = structuredClone(p.def);
  // Create nodes get an element ID that is not taken yet.
  const declares = def.inputs.find((p) => p.name === 'id' && p.declares);
  if (declares) {
    const taken = new Set(elementIds().map(([i]) => i.toLowerCase()));
    let i = 1; while (taken.has((declares.def + i).toLowerCase())) i++;
    values.id = declares.def + i;
  }
  const node = { id: newId(g, 'n', g.nodes), type, x: snap(x), y: snap(y), props: { ...values, ...props }, comment: '' };
  g.nodes.push(node);
  S.nodeSel = new Set([node.id]);
  if (!quiet) { commit(); inspector(); }
  return node;
}

export function addEventNode(type, elementId) {
  const g = currentGraph();
  const existing = g.nodes.find((n) => n.type === type && n.props.element === elementId);
  emit('showTab', 'code');
  if (existing) return nodeEditor.goto(g.id, existing.id);
  const y = g.nodes.reduce((m, n) => Math.max(m, n.y + 140), 40);
  const n = createNode(type, 48, y, { element: elementId });
  nodeEditor.goto(g.id, n.id);
}

function remove() {
  const g = currentGraph();
  if (selectedLink) {
    g.links = g.links.filter((l) => l !== selectedLink);
    selectedLink = null;
    return commit();
  }
  if (!S.nodeSel.size) return;
  g.nodes = g.nodes.filter((n) => !S.nodeSel.has(n.id));
  g.links = g.links.filter((l) => !S.nodeSel.has(l.from.node) && !S.nodeSel.has(l.to.node));
  S.nodeSel.clear();
  commit();
}

function snapshotSelection() {
  const g = currentGraph();
  const nodes = g.nodes.filter((n) => S.nodeSel.has(n.id));
  return nodes.length ? structuredClone({ nodes, links: g.links.filter((l) => S.nodeSel.has(l.from.node) && S.nodeSel.has(l.to.node)) }) : null;
}
function copy() {
  const s = snapshotSelection();
  if (s) { clipboard = s; status(`Copied ${s.nodes.length} node(s).`); }
}
function insert(data, dx, dy) {
  const g = currentGraph();
  const map = new Map();
  S.nodeSel.clear();
  for (const original of structuredClone(data.nodes)) {
    const id = newId(g, 'n', g.nodes);
    map.set(original.id, id);
    g.nodes.push({ ...original, id, x: snap(original.x + dx), y: snap(original.y + dy) });
    S.nodeSel.add(id);
  }
  for (const l of data.links) g.links.push({ id: newId(g, 'l', g.links), from: { node: map.get(l.from.node), pin: l.from.pin }, to: { node: map.get(l.to.node), pin: l.to.pin } });
  commit();
}
function paste(at) {
  if (!clipboard) return;
  const minX = Math.min(...clipboard.nodes.map((n) => n.x)), minY = Math.min(...clipboard.nodes.map((n) => n.y));
  const p = at || toWorld(lastPointer.x, lastPointer.y);
  insert(clipboard, p.x - minX, p.y - minY);
}
function duplicate() {
  const s = snapshotSelection();
  if (s) insert(s, 32, 32);
}

// ---------- connections ----------
const pinDef = (nodeId, name, dir) => {
  const n = currentGraph().nodes.find((x) => x.id === nodeId);
  const d = n && nodeDef(n);
  return d && (dir === 'in' ? d.inputs : d.outputs).find((p) => p.name === name && !p.param);
};

/** Why two pins cannot be wired, or '' when they can. `a` is the output side. */
function refusal(a, b) {
  if (a.dir === b.dir) return `Connect an output to an input.`;
  if (a.node === b.node) return 'A node cannot connect to itself.';
  const out = pinDef(a.node, a.pin, 'out'), inp = pinDef(b.node, b.pin, 'in');
  if (!out || !inp) return 'That pin cannot be connected.';
  if (!compatible(out.type, inp.type)) return `Cannot connect ${TYPES[out.type].name} to ${TYPES[inp.type].name}.`;
  return '';
}

export function connect(from, to) {
  const g = currentGraph();
  const a = { ...from, dir: 'out' }, b = { ...to, dir: 'in' };
  const why = refusal(a, b);
  if (why) { status(why); log('warn', `Connection rejected: ${why}`, { source: 'editor' }); return false; }
  const isExec = pinDef(from.node, from.pin, 'out').type === 'exec';
  // One wire per data input and one per execution output.
  g.links = g.links.filter((l) => (isExec ? !(l.from.node === from.node && l.from.pin === from.pin) : !(l.to.node === to.node && l.to.pin === to.pin)));
  g.links.push({ id: newId(g, 'l', g.links), from: { node: from.node, pin: from.pin }, to: { node: to.node, pin: to.pin } });
  commit();
  return true;
}

function breakLinks(nodeId, pin, dir) {
  const g = currentGraph();
  g.links = g.links.filter((l) => {
    const end = dir === 'in' ? l.to : l.from;
    return !(end.node === nodeId && (pin === null || end.pin === pin));
  });
  if (pin === null) g.links = g.links.filter((l) => l.from.node !== nodeId && l.to.node !== nodeId);
  commit();
}

// ---------- rendering ----------
function renderAll(keepInspector = false) {
  if (!S.project) return;
  tabs();
  const g = currentGraph();
  selectedLink = g.links.includes(selectedLink) ? selectedLink : null;
  nodeLayer.replaceChildren(...g.nodes.map(nodeElement));
  commentLayer.replaceChildren(...(g.comments || []).map(commentElement));
  applyView();
  markSelection();
  drawWires();
  variablePanel();
  if (!keepInspector || !$('node-inspector').contains(document.activeElement)) inspector();
}

function applyView() {
  const v = view();
  world.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
  canvas.style.backgroundPosition = `${v.x}px ${v.y}px`;
  const g = (S.prefs.nodeGridSize || 16) * v.z;
  canvas.style.backgroundSize = `${g * 8}px ${g * 8}px, ${g * 8}px ${g * 8}px, ${g}px ${g}px, ${g}px ${g}px`;
  $('graph-zoom').textContent = Math.round(v.z * 100) + '%';
}

function socket(p, dir, linked) {
  const t = TYPES[p.type];
  return h('i', { class: `socket ${p.type}${linked ? ' linked' : ''}`, title: `${t.name}${dir === 'out' ? ' output' : ' input'}`, style: { '--c': t.color } });
}

function nodeElement(n) {
  const g = currentGraph();
  const def = nodeDef(n);
  const el = h('div', { class: 'node', dataset: { id: n.id, type: n.type }, style: { left: n.x + 'px', top: n.y + 'px' } });
  if (errorNodes.has(`${g.id}|${n.id}`)) el.classList.add('failed');
  if (!def) {
    el.append(h('div', { class: 'node-head', style: { background: '#900' } }, 'Unknown node: ' + n.type));
    return el;
  }
  const cat = catOf(def);
  el.classList.add(def.kind);
  el.append(h('div', { class: 'node-head', style: { background: cat.color } }, icon(cat.icon), h('span', {}, def.title)));
  const ins = h('div', { class: 'ins' }), outs = h('div', { class: 'outs' });
  for (const p of def.inputs) {
    const linked = g.links.some((l) => l.to.node === n.id && l.to.pin === p.name);
    const row = h('div', { class: 'pin in' + (p.param ? ' param' : ''), dataset: p.param ? {} : { pin: p.name, dir: 'in' } }, p.param ? null : socket(p, 'in', linked), h('span', {}, p.label));
    ins.append(row);
    if (!linked && p.type !== 'exec' && !p.needsLink && (S.prefs.inlineWidgets || p.param)) {
      const ed = editorFor(p, n.props[p.name] ?? p.def, (v) => setProp(n, p, v, 'inline'), { props: n.props });
      ins.append(h('div', { class: 'inline' }, ed));
    }
  }
  for (const p of def.outputs) {
    const linked = g.links.some((l) => l.from.node === n.id && l.from.pin === p.name);
    outs.append(h('div', { class: 'pin out', dataset: { pin: p.name, dir: 'out' } }, h('span', {}, p.label), socket(p, 'out', linked)));
  }
  el.append(h('div', { class: 'node-body' }, ins, outs));
  if (n.comment) el.append(h('div', { class: 'node-note' }, n.comment));
  return el;
}

function setProp(n, p, v, source) {
  n.props[p.name] = v;
  // Changing which variable or element a node uses can change its pins.
  const structural = ['element', 'variable', 'asset'].includes(p.widget) || p.name === 'varType';
  if (p.widget === 'variable') { for (const q of NODES.get(n.type).inputs) if (q.varTyped) delete n.props[q.name]; }
  commit(`${n.id}.${p.name}`, structural ? null : source);
}

function pinCenter(nodeId, pin, dir) {
  const el = nodeLayer.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`);
  const s = el?.querySelector(`.pin.${dir}[data-pin="${CSS.escape(pin)}"] .socket`);
  if (!s) return null;
  const a = s.getBoundingClientRect(), b = world.getBoundingClientRect(), z = view().z;
  return { x: (a.left + a.width / 2 - b.left) / z, y: (a.top + a.height / 2 - b.top) / z };
}

const curve = (a, b) => {
  const d = Math.max(45, Math.min(220, Math.abs(b.x - a.x) * 0.5 + (b.x < a.x ? Math.abs(b.y - a.y) * 0.25 : 0)));
  return `M ${a.x} ${a.y} C ${a.x + d} ${a.y}, ${b.x - d} ${b.y}, ${b.x} ${b.y}`;
};

function svgPath(d, cls, color) {
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', d);
  p.setAttribute('class', cls);
  if (color) p.style.stroke = color;
  return p;
}

function drawWires() {
  if (!canvas.offsetParent) return; // hidden tabs have no layout; drawn when shown
  const g = currentGraph();
  const children = [];
  for (const l of g.links) {
    const a = pinCenter(l.from.node, l.from.pin, 'out'), b = pinCenter(l.to.node, l.to.pin, 'in');
    if (!a || !b) continue;
    const out = pinDef(l.from.node, l.from.pin, 'out'), inp = pinDef(l.to.node, l.to.pin, 'in');
    if (!out || !inp) continue;
    const bad = !compatible(out.type, inp.type);
    const group = document.createElementNS(SVG, 'g');
    group.setAttribute('class', `wire ${out.type}${bad ? ' bad' : ''}${l === selectedLink ? ' sel' : ''}`);
    group.dataset.to = l.to.node;
    group.dataset.from = l.from.node;
    const d = curve(a, b);
    const hit = svgPath(d, 'hit');
    hit.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      selectedLink = l; S.nodeSel.clear(); markSelection(); drawWires(); inspector();
      canvas.focus({ preventScroll: true });
      status('Connection selected. Press Delete to remove it.');
    });
    hit.addEventListener('dblclick', () => { g.links = g.links.filter((x) => x !== l); commit(); });
    group.append(hit, svgPath(d, 'shadow'), svgPath(d, 'line', bad ? '#ff2020' : TYPES[out.type].color));
    children.push(group);
  }
  if (tempWire) children.push(tempWire);
  wires.replaceChildren(...children);
}

function markSelection() {
  for (const el of nodeLayer.children) el.classList.toggle('sel', S.nodeSel.has(el.dataset.id));
}

function commentElement(c) {
  const title = h('div', { class: 'comment-head', title: 'Drag to move with its nodes. Double-click to rename.' }, h('span', {}, c.title),
    h('button', { type: 'button', class: 'r-tbtn', title: 'Delete comment', onclick: () => { const g = currentGraph(); g.comments = g.comments.filter((x) => x !== c); commit(); } }, '✕'));
  const grip = h('i', { class: 'comment-grip' });
  const el = h('div', { class: 'comment', style: { left: c.x + 'px', top: c.y + 'px', width: c.w + 'px', height: c.h + 'px' } }, title, grip);
  title.addEventListener('dblclick', async () => { const t = await promptBox('Comment', 'Title:', c.title); if (t !== null) { c.title = t; commit(); } });
  title.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.tagName === 'BUTTON') return;
    e.stopPropagation();
    const inside = currentGraph().nodes.filter((n) => n.x >= c.x && n.y >= c.y && n.x < c.x + c.w && n.y < c.y + c.h);
    const start = { x: c.x, y: c.y }, ns = inside.map((n) => ({ n, x: n.x, y: n.y }));
    drag(e, (ev, dx, dy) => {
      const z = view().z, mx = snap(start.x + dx / z) - start.x, my = snap(start.y + dy / z) - start.y;
      c.x = start.x + mx; c.y = start.y + my;
      el.style.left = c.x + 'px'; el.style.top = c.y + 'px';
      for (const s of ns) {
        s.n.x = s.x + mx; s.n.y = s.y + my;
        const d = nodeLayer.querySelector(`.node[data-id="${CSS.escape(s.n.id)}"]`);
        d.style.left = s.n.x + 'px'; d.style.top = s.n.y + 'px';
      }
      drawWires();
    }, () => commit());
  });
  grip.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    const w = c.w, hh = c.h;
    drag(e, (ev, dx, dy) => {
      c.w = Math.max(120, snap(w + dx / view().z)); c.h = Math.max(60, snap(hh + dy / view().z));
      el.style.width = c.w + 'px'; el.style.height = c.h + 'px';
    }, () => commit());
  });
  return el;
}

function addComment() {
  const g = currentGraph();
  const sel = g.nodes.filter((n) => S.nodeSel.has(n.id));
  let box;
  if (sel.length) {
    const rects = sel.map((n) => { const el = nodeLayer.querySelector(`.node[data-id="${CSS.escape(n.id)}"]`); return { x: n.x, y: n.y, w: el.offsetWidth, h: el.offsetHeight }; });
    const x = Math.min(...rects.map((r) => r.x)) - 16, y = Math.min(...rects.map((r) => r.y)) - 36;
    box = { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x + 16, h: Math.max(...rects.map((r) => r.y + r.h)) - y + 16 };
  } else {
    const p = toWorld(canvas.clientWidth / 2, canvas.clientHeight / 2);
    box = { x: snap(p.x - 150), y: snap(p.y - 80), w: 300, h: 160 };
  }
  (g.comments ||= []).push({ id: newId(g, 'c', g.comments), title: 'Comment', ...box });
  commit();
}

/** Lays nodes out in columns that follow the connections from left to right. */
function arrange() {
  const g = currentGraph();
  if (!g.nodes.length) return;
  const depth = new Map(g.nodes.map((n) => [n.id, 0]));
  // Longest path, bounded so that cycles cannot loop forever.
  for (let pass = 0; pass < g.nodes.length; pass++) {
    let changed = false;
    for (const l of g.links) {
      const d = Math.min(depth.get(l.from.node) + 1, g.nodes.length);
      if (d > depth.get(l.to.node) && d < 40) { depth.set(l.to.node, d); changed = true; }
    }
    if (!changed) break;
  }
  // Pull data-only nodes next to their consumer.
  for (const n of g.nodes) {
    if (NODES.get(n.type)?.kind !== 'pure') continue;
    const uses = g.links.filter((l) => l.from.node === n.id).map((l) => depth.get(l.to.node));
    if (uses.length) depth.set(n.id, Math.max(0, Math.min(...uses) - 1));
  }
  const columns = [];
  for (const n of [...g.nodes].sort((a, b) => a.y - b.y)) (columns[depth.get(n.id)] ||= []).push(n);
  let x = 48;
  for (const col of columns) {
    if (!col) continue;
    let y = 48, width = 0;
    for (const n of col) {
      const el = nodeLayer.querySelector(`.node[data-id="${CSS.escape(n.id)}"]`);
      n.x = snap(x); n.y = snap(y);
      y += el.offsetHeight + 28;
      width = Math.max(width, el.offsetWidth);
    }
    x += width + 70;
  }
  g.comments = [];
  commit();
  frame();
}

function frame() {
  const els = [...nodeLayer.children].filter((el) => !S.nodeSel.size || S.nodeSel.has(el.dataset.id));
  const v = view();
  if (!els.length) { Object.assign(v, { x: 40, y: 40, z: 1 }); applyView(); drawWires(); return; }
  const x0 = Math.min(...els.map((e) => e.offsetLeft)), y0 = Math.min(...els.map((e) => e.offsetTop));
  const x1 = Math.max(...els.map((e) => e.offsetLeft + e.offsetWidth)), y1 = Math.max(...els.map((e) => e.offsetTop + e.offsetHeight));
  v.z = Math.min(1.2, Math.max(0.2, Math.min((canvas.clientWidth - 60) / (x1 - x0), (canvas.clientHeight - 60) / (y1 - y0))));
  v.x = (canvas.clientWidth - (x0 + x1) * v.z) / 2;
  v.y = (canvas.clientHeight - (y0 + y1) * v.z) / 2;
  applyView();
  drawWires();
}

// ---------- pointer and keyboard ----------
function local(e) { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function toWorld(x, y) { const v = view(); return { x: (x - v.x) / v.z, y: (y - v.y) / v.z }; }
function zoomAt(f, x, y) {
  const v = view();
  const z = Math.min(2.5, Math.max(0.2, v.z * f));
  v.x = x - ((x - v.x) * z) / v.z;
  v.y = y - ((y - v.y) * z) / v.z;
  v.z = z;
  applyView();
  drawWires();
}

function drag(e, onMove, onUp) {
  const move = (ev) => onMove(ev, ev.clientX - e.clientX, ev.clientY - e.clientY);
  const up = (ev) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    onUp?.(ev, ev.clientX - e.clientX, ev.clientY - e.clientY);
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  e.preventDefault();
}

function wireCanvas() {
  canvas.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.inline')) { // editing a value selects its node without dragging it
      const el = e.target.closest('.node');
      S.nodeSel = new Set([el.dataset.id]); selectedLink = null; markSelection(); inspector();
      return;
    }
    document.activeElement?.blur?.();
    canvas.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && spaceDown)) return pan(e);
    if (e.button === 2) {
      return pan(e, (ev, moved) => { if (!moved) openContext(ev); });
    }
    if (e.button !== 0) return;
    const pinEl = e.target.closest('.pin[data-pin]');
    if (pinEl && e.target.classList.contains('socket')) return startWire(e, pinEl);
    const nodeEl = e.target.closest('.node');
    selectedLink = null;
    if (nodeEl) return dragNodes(e, nodeEl);
    boxSelect(e);
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointermove', (e) => { lastPointer = local(e); });
  canvas.addEventListener('wheel', (e) => {
    if (e.target.closest('textarea')) return;
    e.preventDefault();
    const p = local(e);
    zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, p.x, p.y);
  }, { passive: false });
  canvas.addEventListener('scroll', () => canvas.scrollTo(0, 0));
  canvas.addEventListener('dblclick', (e) => { if (e.target === canvas) openSearch(e); });
  canvas.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('text/nf-node') || e.dataTransfer.types.includes('text/nf-var')) e.preventDefault();
  });
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    const p = local(e), w = toWorld(p.x, p.y);
    const type = e.dataTransfer.getData('text/nf-node');
    if (type) return createNode(type, w.x, w.y);
    const name = e.dataTransfer.getData('text/nf-var');
    if (name) {
      contextMenu(e.clientX, e.clientY, ['var.get', 'var.set', 'var.add'].map((t) => ({ label: `${NODES.get(t).title}: ${name}`, run: () => createNode(t, w.x, w.y, { name }) })));
    }
  });
  addEventListener('keydown', (e) => { if (e.code === 'Space') spaceDown = true; });
  addEventListener('keyup', (e) => { if (e.code === 'Space') spaceDown = false; });
}

function pan(e, done) {
  const v = view(), start = { x: v.x, y: v.y };
  let moved = false;
  drag(e, (_, dx, dy) => {
    if (!moved && Math.hypot(dx, dy) < 4) return;
    moved = true;
    canvas.classList.add('panning');
    v.x = start.x + dx; v.y = start.y + dy;
    applyView();
  }, (ev) => { canvas.classList.remove('panning'); done?.(ev, moved); });
}

function dragNodes(e, nodeEl) {
  const id = nodeEl.dataset.id;
  if (e.ctrlKey || e.shiftKey) {
    S.nodeSel.has(id) ? S.nodeSel.delete(id) : S.nodeSel.add(id);
    markSelection(); inspector();
    return e.preventDefault();
  }
  if (!S.nodeSel.has(id)) S.nodeSel = new Set([id]);
  markSelection(); drawWires(); inspector();
  const items = currentGraph().nodes.filter((n) => S.nodeSel.has(n.id)).map((n) => ({ n, x: n.x, y: n.y, el: nodeLayer.querySelector(`.node[data-id="${CSS.escape(n.id)}"]`) }));
  const lead = items.find((i) => i.n.id === id);
  let moved = false;
  drag(e, (_, dx, dy) => {
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    const z = view().z, mx = snap(lead.x + dx / z) - lead.x, my = snap(lead.y + dy / z) - lead.y;
    for (const i of items) {
      i.n.x = i.x + mx; i.n.y = i.y + my;
      i.el.style.left = i.n.x + 'px'; i.el.style.top = i.n.y + 'px';
    }
    drawWires();
  }, () => {
    if (moved) commit('', 'inline');
    else if (S.nodeSel.size > 1) { S.nodeSel = new Set([id]); markSelection(); inspector(); }
  });
}

function boxSelect(e) {
  const start = local(e);
  const before = e.ctrlKey || e.shiftKey ? new Set(S.nodeSel) : new Set();
  S.nodeSel = new Set(before);
  markSelection(); drawWires(); inspector();
  const band = h('div', { class: 'band' });
  drag(e, (ev) => {
    const p = local(ev);
    const r = { x: Math.min(p.x, start.x), y: Math.min(p.y, start.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    Object.assign(band.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    canvas.append(band);
    const a = toWorld(r.x, r.y), b = toWorld(r.x + r.w, r.y + r.h);
    S.nodeSel = new Set(before);
    for (const el of nodeLayer.children) {
      if (el.offsetLeft < b.x && el.offsetLeft + el.offsetWidth > a.x && el.offsetTop < b.y && el.offsetTop + el.offsetHeight > a.y) S.nodeSel.add(el.dataset.id);
    }
    markSelection();
  }, () => { band.remove(); inspector(); });
}

function startWire(e, pinEl) {
  const g = currentGraph();
  let end = { node: pinEl.closest('.node').dataset.id, pin: pinEl.dataset.pin, dir: pinEl.dataset.dir };
  if (e.altKey) { breakLinks(end.node, end.pin, end.dir); return e.preventDefault(); }
  // Dragging from a wired data input picks the wire up so it can be moved or removed.
  const existing = end.dir === 'in' && pinDef(end.node, end.pin, 'in')?.type !== 'exec' && g.links.find((l) => l.to.node === end.node && l.to.pin === end.pin);
  let detached = false;
  if (existing) {
    g.links = g.links.filter((l) => l !== existing);
    end = { node: existing.from.node, pin: existing.from.pin, dir: 'out' };
    detached = true;
    drawWires();
  }
  const def = pinDef(end.node, end.pin, end.dir);
  const anchor = pinCenter(end.node, end.pin, end.dir);
  if (!def || !anchor) return;
  for (const el of nodeLayer.querySelectorAll('.pin[data-pin]')) {
    const other = { node: el.closest('.node').dataset.id, pin: el.dataset.pin, dir: el.dataset.dir };
    if (other.dir === end.dir) continue;
    const why = end.dir === 'out' ? refusal(end, other) : refusal(other, end);
    el.classList.add(why ? 'incompatible' : 'compatible');
  }
  tempWire = document.createElementNS(SVG, 'g');
  tempWire.setAttribute('class', `wire temp ${def.type}`);
  const path = svgPath('', 'line', TYPES[def.type].color);
  tempWire.append(path);
  drawWires();
  let moved = false;
  drag(e, (ev, dx, dy) => {
    if (Math.hypot(dx, dy) > 4) moved = true;
    const p = local(ev), w = toWorld(p.x, p.y);
    path.setAttribute('d', end.dir === 'out' ? curve(anchor, w) : curve(w, anchor));
  }, (ev) => {
    tempWire = null;
    for (const el of nodeLayer.querySelectorAll('.compatible,.incompatible')) el.classList.remove('compatible', 'incompatible');
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const target = under?.closest('.pin[data-pin]');
    if (target && nodeLayer.contains(target)) {
      const other = { node: target.closest('.node').dataset.id, pin: target.dataset.pin, dir: target.dataset.dir };
      if (other.node === end.node && other.pin === end.pin) { drawWires(); return; }
      const [from, to] = end.dir === 'out' ? [end, other] : [other, end];
      const why = refusal({ ...from }, { ...to });
      if (why) { status(why); log('warn', `Connection rejected: ${why}`, { source: 'editor' }); target.closest('.node').classList.add('shake'); setTimeout(() => target.closest('.node')?.classList.remove('shake'), 350); }
      else { connect(from, to); return; }
    } else if (moved && !detached && under && canvas.contains(under) && !under.closest('.node')) {
      openSearch(ev, { ...end, type: def.type });
    }
    drawWires();
    if (detached) commit();
  });
}

function searchItems(from) {
  const items = [];
  const fits = (def) => !from || (from.dir === 'out'
    ? def.inputs.some((p) => !p.param && compatible(from.type, p.type))
    : def.outputs.some((p) => compatible(p.type, from.type)));
  for (const def of NODES.values()) if (fits(def)) items.push({ value: { type: def.type }, label: def.title, detail: catOf(def).name, icon: catOf(def).icon });
  if (!from) {
    for (const name of variables().keys()) for (const t of ['var.get', 'var.set']) items.push({ value: { type: t, props: { name } }, label: `${NODES.get(t).title}: ${name}`, detail: 'Variables', icon: 'variable' });
  }
  return items;
}

/** The right-click / drag-to-empty menu for creating nodes. */
function openSearch(e, from) {
  const p = local(e), w = toWorld(p.x, p.y);
  searchPopup({ x: e.clientX, y: e.clientY, getBoundingClientRect: null }, searchItems(from), ({ type, props }) => {
    const node = createNode(type, w.x - (from?.dir === 'in' ? 180 : 0), w.y, props, true);
    renderAll();
    if (from) {
      const d = nodeDef(node);
      if (from.dir === 'out') {
        // Prefer a pin of exactly the same type, then any compatible pin.
        const usable = d.inputs.filter((x) => !x.param && compatible(from.type, x.type));
        const target = usable.find((x) => x.type === from.type) || usable[0];
        if (target && connect(from, { node: node.id, pin: target.name })) return;
      } else {
        const usable = d.outputs.filter((x) => compatible(x.type, from.type));
        const source = usable.find((x) => x.type === from.type) || usable[0];
        if (source && connect({ node: node.id, pin: source.name }, from)) return;
      }
    }
    commit();
  }, 'Search nodes...');
}

function openContext(e) {
  const nodeEl = e.target.closest?.('.node') || document.elementFromPoint(e.clientX, e.clientY)?.closest('.node');
  const pinEl = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pin[data-pin]');
  if (!nodeEl) {
    const p = local(e), w = toWorld(p.x, p.y);
    return contextMenu(e.clientX, e.clientY, [
      { label: 'Add Node...', run: () => openSearch(e) },
      { label: 'Paste', key: 'Ctrl+V', disabled: !clipboard, run: () => paste(w) },
      { label: 'Select All', key: 'Ctrl+A', run: () => nodeEditor.selectAll() },
      '-',
      { label: 'Add Comment Box', key: 'C', run: addComment },
      { label: 'Auto Arrange', run: arrange },
      { label: 'Frame All', key: 'F', run: frame },
    ]);
  }
  const id = nodeEl.dataset.id;
  if (!S.nodeSel.has(id)) { S.nodeSel = new Set([id]); markSelection(); inspector(); }
  contextMenu(e.clientX, e.clientY, [
    pinEl ? { label: 'Break Pin Links', key: 'Alt+Click', run: () => breakLinks(id, pinEl.dataset.pin, pinEl.dataset.dir) } : null,
    { label: 'Break All Node Links', run: () => breakLinks(id, null) },
    '-',
    { label: 'Cut', key: 'Ctrl+X', run: () => nodeEditor.cut() },
    { label: 'Copy', key: 'Ctrl+C', run: copy },
    { label: 'Duplicate', key: 'Ctrl+D', run: duplicate },
    { label: 'Delete', key: 'Del', run: remove },
    '-',
    { label: 'Comment Selection', key: 'C', run: addComment },
  ].filter(Boolean));
}

function keydown(e) {
  if (e.ctrlKey || e.altKey) return false;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (d && S.nodeSel.size) {
    const step = e.shiftKey ? S.prefs.nodeGridSize : 1;
    for (const n of currentGraph().nodes) if (S.nodeSel.has(n.id)) { n.x += d[0] * step; n.y += d[1] * step; }
    commit('nodenudge');
    return true;
  }
  const k = e.key.toLowerCase();
  if (k === 'f') { frame(); return true; }
  if (k === 'c') { addComment(); return true; }
  if (e.key === 'Escape') { S.nodeSel.clear(); selectedLink = null; markSelection(); drawWires(); inspector(); return true; }
  return false;
}

function findNode() {
  const items = [];
  for (const g of S.project.graphs) for (const n of g.nodes) {
    const d = NODES.get(n.type);
    const values = Object.values(n.props).filter((v) => typeof v === 'string' && v).join(', ');
    items.push({ value: [g.id, n.id], label: d?.title || n.type, detail: `${g.name} · ${n.id}${values ? ' · ' + values.slice(0, 40) : ''}${n.comment ? ' · ' + n.comment : ''}`, icon: d ? catOf(d).icon : 'error' });
  }
  const r = canvas.getBoundingClientRect();
  searchPopup({ x: r.left + 60, y: r.top + 30 }, items, ([g, n]) => nodeEditor.goto(g, n), 'Find a node in this project...');
}

// ---------- toolbar, graph tabs ----------
function buildToolbar() {
  const b = (label, title, fn, id) => h('button', { type: 'button', class: 'r-btn mini', title, onclick: fn, id }, label);
  $('graph-tools').replaceChildren(
    b('−', 'Zoom out', () => nodeEditor.zoomBy(1 / 1.2), 'graph-zoom-out'), h('span', { id: 'graph-zoom' }, '100%'), b('+', 'Zoom in', () => nodeEditor.zoomBy(1.2), 'graph-zoom-in'),
    b('1:1', 'Actual size', () => nodeEditor.zoomReset()), b('Frame', 'Show all (or the selected) nodes (F)', frame), b('Arrange', 'Organize nodes into columns', arrange),
    b('Comment', 'Add a comment box around the selection (C)', addComment), b('Find', 'Find a node (Ctrl+F)', findNode),
  );
}

function tabs() {
  const bar = $('graph-tabs');
  bar.replaceChildren(...S.project.graphs.map((g) => h('button', { type: 'button', class: 'graph-tab' + (g.id === S.graphId ? ' sel' : ''), title: 'Right-click to rename or delete',
    onclick: () => { S.graphId = g.id; S.nodeSel.clear(); renderAll(); },
    ondblclick: () => renameGraph(g),
    oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ label: 'Rename Graph...', run: () => renameGraph(g) }, { label: 'Delete Graph', disabled: S.project.graphs.length < 2, run: () => deleteGraph(g) }]); },
  }, g.name)), h('button', { type: 'button', class: 'graph-tab add', title: 'New graph', id: 'add-graph', onclick: async () => {
    const name = await promptBox('New Graph', 'Graph name:', `Graph ${S.project.graphs.length + 1}`, (v) => (v.trim() ? '' : 'Enter a name.'));
    if (name === null) return;
    const id = newId(null, 'g', S.project.graphs);
    S.project.graphs.push({ id, name: name.trim(), nodes: [], links: [], comments: [] });
    S.graphId = id; S.nodeSel.clear();
    commit();
  } }, '+'));
}
async function renameGraph(g) {
  const name = await promptBox('Rename Graph', 'Graph name:', g.name, (v) => (v.trim() ? '' : 'Enter a name.'));
  if (name !== null) { g.name = name.trim(); commit(); }
}
async function deleteGraph(g) {
  if (!(await confirmBox('Delete Graph', `Delete the graph "${g.name}" and its ${g.nodes.length} node(s)?`))) return;
  S.project.graphs = S.project.graphs.filter((x) => x !== g);
  if (S.graphId === g.id) S.graphId = S.project.graphs[0].id;
  commit();
}

// ---------- library ----------
function library() {
  const q = librarySearch.toLowerCase().split(/\s+/).filter(Boolean);
  const blocks = [];
  for (const cat of CATEGORIES) {
    const items = [...NODES.values()].filter((d) => d.cat === cat.id && q.every((w) => `${d.title} ${cat.name} ${d.type}`.toLowerCase().includes(w)));
    if (!items.length) continue;
    const open = q.length > 0 || !closedCats.has(cat.id);
    blocks.push(h('button', { type: 'button', class: 'lib-cat', dataset: { cat: cat.id }, onclick: () => { closedCats.has(cat.id) ? closedCats.delete(cat.id) : closedCats.add(cat.id); library(); } },
      h('b', {}, open ? '−' : '+'), icon(cat.icon), h('span', {}, cat.name), h('em', {}, items.length)));
    if (open) {
      for (const d of items) {
        const item = h('div', { class: 'lib-item node-item', draggable: true, tabIndex: 0, dataset: { type: d.type }, title: 'Drag onto the graph, or double-click' }, h('i', { style: { background: cat.color } }), d.title);
        const addCentre = () => { const p = toWorld(canvas.clientWidth / 2 - 90, canvas.clientHeight / 2 - 40); const n = currentGraph().nodes.length % 6; createNode(d.type, p.x + n * 20, p.y + n * 20); };
        item.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/nf-node', d.type); e.dataTransfer.effectAllowed = 'copy'; });
        item.addEventListener('dblclick', addCentre);
        item.addEventListener('keydown', (e) => { if (e.key === 'Enter') addCentre(); });
        blocks.push(item);
      }
    }
  }
  $('node-library').replaceChildren(...blocks);
}

// ---------- variables ----------
export function variableDialog(existing) {
  const v = existing ? structuredClone(existing) : { name: '', type: 'string', value: '' };
  const name = h('input', { class: 'r-field', value: v.name, spellcheck: false });
  const valueBox = h('div');
  const problem = h('div', { class: 'r-problem' });
  const valueEditor = () => valueBox.replaceChildren(editorFor({ type: v.type }, v.value, (x) => { v.value = x; }));
  const type = editorFor({ kind: 'choice', options: ['string', 'int', 'float', 'bool', 'color', 'list'] }, v.type, (t) => { v.type = t; v.value = structuredClone(TYPES[t].def); valueEditor(); });
  valueEditor();
  openWindow({ title: existing ? 'Edit Variable' : 'New Variable', width: 340, body: h('div', { class: 'form-grid' }, h('label', {}, 'Name'), name, h('label', {}, 'Type'), type, h('label', {}, 'Initial value'), valueBox, h('span'), problem), buttons: [
    { label: 'OK', primary: true, action: () => {
      document.activeElement?.blur?.(); // lets the value field report its change
      const n = name.value.trim();
      if (!n) { problem.textContent = 'Enter a name.'; return false; }
      if (S.project.variables.some((x) => x.name === n && x.name !== existing?.name)) { problem.textContent = 'A variable with that name exists.'; return false; }
      const record = { name: n, type: v.type, value: v.value };
      if (existing) {
        const i = S.project.variables.findIndex((x) => x.name === existing.name);
        S.project.variables[i] = record;
        for (const g of S.project.graphs) for (const node of g.nodes) {
          if (!node.type.startsWith('var.') || node.props.name !== existing.name) continue;
          node.props.name = n;
          if (existing.type !== v.type && node.type !== 'var.create' && 'value' in node.props) delete node.props.value;
        }
      } else S.project.variables.push(record);
      commit();
      return true;
    } },
    { label: 'Cancel', action: () => null },
  ] });
}

async function deleteVariable(v) {
  const uses = S.project.graphs.reduce((t, g) => t + g.nodes.filter((n) => n.type.startsWith('var.') && n.props.name === v.name).length, 0);
  if (!(await confirmBox('Delete Variable', `Delete "${v.name}"?` + (uses ? `\n\n${uses} node(s) use it.` : '')))) return;
  S.project.variables = S.project.variables.filter((x) => x.name !== v.name);
  commit();
}

function variablePanel() {
  const list = S.project.variables.map((v) => h('div', { class: 'var-row', draggable: true, title: 'Drag onto the graph. Double-click to edit.', ondblclick: () => variableDialog(v),
    ondragstart: (e) => e.dataTransfer.setData('text/nf-var', v.name) },
    h('i', { style: { background: TYPES[v.type]?.color } }), h('span', {}, v.name), h('em', {}, `${TYPES[v.type]?.name} = ${toText(v.value).slice(0, 18)}`),
    h('button', { type: 'button', class: 'r-tbtn', title: 'Edit', onclick: () => variableDialog(v) }, '✎'), h('button', { type: 'button', class: 'r-tbtn', title: 'Delete', onclick: () => deleteVariable(v) }, '✕')));
  $('variable-list').replaceChildren(...(list.length ? list : [h('div', { class: 'empty' }, 'No variables.')]));
}

// ---------- node inspector ----------
function inspector() {
  const box = $('node-inspector');
  const g = currentGraph();
  const nodes = g.nodes.filter((n) => S.nodeSel.has(n.id));
  if (nodes.length !== 1) {
    box.replaceChildren(h('div', { class: 'hint' }, nodes.length ? `${nodes.length} nodes selected.` :
      'Select a node to edit it.\n\nDrag nodes from the library, or right-click the canvas.\nDrag between sockets to connect them.\nAlt+click a socket to disconnect.\nWheel zooms; middle or right drag pans.'));
    return;
  }
  const n = nodes[0];
  const def = nodeDef(n);
  if (!def) { box.replaceChildren(h('div', { class: 'r-problem' }, `Unknown node type "${n.type}".`)); return; }
  const out = [h('div', { class: 'prop-head' }, def.title), h('div', { class: 'hint' }, `${catOf(def).name} · ${{ event: 'Event', exec: 'Action', pure: 'Data' }[def.kind]} node · ${n.id}`)];
  for (const p of def.inputs) {
    if (p.type === 'exec') continue;
    const link = g.links.find((l) => l.to.node === n.id && l.to.pin === p.name);
    let control;
    if (link) {
      const src = g.nodes.find((x) => x.id === link.from.node);
      control = h('div', { class: 'ed-row' }, h('span', { class: 'linked-note' }, `⇐ ${nodeDef(src)?.title} (${link.from.pin})`),
        h('button', { type: 'button', class: 'r-btn mini', title: 'Disconnect', onclick: () => breakLinks(n.id, p.name, 'in') }, '✕'));
    } else if (p.needsLink) control = h('span', { class: 'linked-note' }, 'Connect a value to this input.');
    else control = editorFor(p, n.props[p.name] ?? p.def, (v) => setProp(n, p, v, 'inspector'), { props: n.props });
    out.push(h('div', { class: 'prop' }, h('label', { title: p.label }, h('i', { class: 'dot', style: { background: TYPES[p.type].color } }), p.label), control));
  }
  const data = def.outputs.filter((p) => p.type !== 'exec');
  if (data.length) out.push(h('div', { class: 'prop-head' }, 'Outputs'), ...data.map((p) => h('div', { class: 'prop' }, h('label', {}, h('i', { class: 'dot', style: { background: TYPES[p.type].color } }), p.label), h('span', {}, TYPES[p.type].name))));
  const note = h('textarea', { class: 'r-field', rows: 2, value: n.comment || '', placeholder: 'Note shown under the node' });
  note.addEventListener('change', () => { n.comment = note.value; commit(); });
  out.push(h('div', { class: 'prop-head' }, 'Comment'), note);
  const el = n.props.element && element(n.props.element);
  if (el) out.push(h('button', { type: 'button', class: 'r-btn event-btn', onclick: () => emit('showElement', el.id) }, `Show "${el.id}" in designer`));
  box.replaceChildren(...out);
}

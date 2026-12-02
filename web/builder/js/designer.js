// The Window tab: element library, design canvas, hierarchy and property inspector.
import { h } from '/shared/dom.js';
import { ElementManager, ELEMENT_TYPES, ELEMENT_ORDER, COMMON, newElement, nextId } from '/shared/elements.js';
import { NODES } from '/shared/nodes/index.js';
import { assetURL } from '/shared/rpc.js';
import { icon, iconSVG } from '/shared/icons.js';
import { confirmBox, errorBox } from '/shared/dialogs.js';
import { S, on, commit, element, elementIds, select, topSelection, withDescendants, deleteElements, copyElements, pasteElements, duplicateElements, renameElement, referencesTo, currentGraph, log, status } from './store.js';
import { editorFor } from './editors.js';
import { contextMenu } from './menus.js';
import { uploadFile } from './assets.js';
import { addEventNode } from './nodeeditor.js';

const $ = (id) => document.getElementById(id);
let scroller, stage, mock, client, overlay, manager, zoom = 1;
const tabView = new Map(); // which tab of each tab control is being edited
let hierarchySearch = '';
let spaceDown = false;

export const designer = {
  init() {
    buildLibrary();
    buildToolbar();
    scroller = $('design-scroll');
    client = h('div', { class: 'design-client' });
    overlay = h('div', { class: 'design-overlay' });
    mock = h('div', { class: 'r-window mock-window' },
      h('div', { class: 'r-title' }, h('img', { src: '/ui/logo.png', class: 'mock-icon', alt: '' }), h('span', { class: 'r-title-text', id: 'mock-title' }),
        ...['_', '□', '✕'].map((t) => h('span', { class: 'r-tbtn' }, t))),
      h('div', { class: 'mock-area' }, client, overlay));
    stage = h('div', { class: 'design-stage' }, mock);
    scroller.append(stage);
    manager = new ElementManager(client, { design: true, assetURL, log: () => {} });
    wireCanvas();
    $('hierarchy-search').addEventListener('input', (e) => { hierarchySearch = e.target.value.toLowerCase(); hierarchy(); });
    const tree = $('hierarchy');
    tree.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/nf-tree')) e.preventDefault(); });
    tree.addEventListener('drop', (e) => { if (e.target === tree) moveInTree(e.dataTransfer.getData('text/nf-tree'), '', null); });

    on((what, source) => {
      if (what === 'project') { tabView.clear(); if (S.project) { zoom = S.project.editor.zoom || S.prefs.canvasZoom || 1; render(); scroller.scrollTo(0, 0); } }
      if (!S.project) return;
      if (what === 'change') { render(source === 'inspector'); }
      if (what === 'selection') { revealSelection(); drawOverlay(); hierarchy(); inspector(); }
      if (what === 'assets') render();
      if (what === 'prefs') render();
      if (what === 'tab' && S.tab === 'window') requestAnimationFrame(drawOverlay);
    });
  },
  copy: () => { const n = copyElements(); if (n) status(`Copied ${n} element(s).`); },
  paste: () => pasteElements(S.prefs.gridSnap ? S.prefs.gridSize : 10),
  cut() { copyElements(); deleteSelected(); },
  duplicate: duplicateElements,
  delete: () => deleteSelected(),
  selectAll: () => select(S.project.elements.filter((e) => !e.parent).map((e) => e.id)),
  zoomBy: (f) => setZoom(zoom * f),
  zoomReset: () => setZoom(1),
  zoomFit() {
    const s = S.project.settings;
    setZoom(Math.min((scroller.clientWidth - 70) / s.width, (scroller.clientHeight - 90) / s.height, 2));
  },
  redraw: () => render(),
  keydown,
};

async function deleteSelected() {
  if (!S.selection.size) return;
  const ids = withDescendants(S.selection);
  const refs = referencesTo(ids);
  if ((refs || S.prefs.confirmDelete) && !(await confirmBox('Delete Elements', `Delete ${ids.size} element(s)?` + (refs ? `\n\n${refs} node reference(s) will be left pointing at missing elements.` : '')))) return;
  deleteElements([...ids]);
}

function setZoom(z) {
  zoom = Math.min(4, Math.max(0.25, Math.round(z * 100) / 100));
  S.project.editor.zoom = zoom;
  render();
}

function snap(v) { return S.prefs.gridSnap ? Math.round(v / S.prefs.gridSize) * S.prefs.gridSize : Math.round(v); }

function models() {
  return S.project.elements.map((e) => {
    const tab = tabView.get(e.id);
    return tab && e.props.tabs?.includes(tab) ? { ...e, props: { ...e.props, active: tab } } : e;
  });
}

function render(keepInspector = false) {
  const s = S.project.settings;
  mock.dataset.theme = s.theme || 'win98';
  mock.querySelector('#mock-title').textContent = s.windowTitle;
  mock.querySelector('.r-title').style.display = s.border === false ? 'none' : '';
  client.style.width = s.width + 'px';
  client.style.height = s.height + 'px';
  client.style.background = s.background;
  overlay.style.width = s.width + 'px';
  overlay.style.height = s.height + 'px';
  const grid = $('design-grid');
  const g = Math.max(4, S.prefs.gridSize);
  grid.textContent = S.prefs.showGrid ? `.design-client::after{background-image:radial-gradient(rgba(0,0,0,.35) .8px,transparent 1px);background-size:${g}px ${g}px;background-position:-${g / 2}px -${g / 2}px}` : '';
  try { manager.load(models()); } catch (e) { log('error', 'Designer: ' + e.message, { source: 'editor' }); }
  mock.style.transform = `scale(${zoom})`;
  stage.style.width = (mock.offsetWidth * zoom + 48) + 'px';
  stage.style.height = (mock.offsetHeight * zoom + 48) + 'px';
  $('zoom-label').textContent = Math.round(zoom * 100) + '%';
  $('grid-check').checked = S.prefs.showGrid;
  $('snap-check').checked = S.prefs.gridSnap;
  drawOverlay();
  hierarchy();
  // Rebuilding the inspector while one of its fields has focus would lose the caret.
  if (!keepInspector || !$('inspector').contains(document.activeElement)) inspector();
  else markStale();
}

let stale = false;
function markStale() {
  if (stale) return;
  stale = true;
  $('inspector').addEventListener('focusout', () => setTimeout(() => {
    if (!$('inspector').contains(document.activeElement)) { stale = false; inspector(); } else { stale = false; markStale(); }
  }), { once: true });
}

const wrapOf = (id) => client.querySelector(`.el-wrap[data-id="${CSS.escape(id)}"]`);

/** Element rectangle in window-client coordinates, or null while it is on a hidden tab. */
function rectOf(id) {
  const w = wrapOf(id);
  if (!w || !w.offsetParent) return null;
  const a = w.getBoundingClientRect(), c = client.getBoundingClientRect();
  return { x: (a.left - c.left) / zoom, y: (a.top - c.top) / zoom, w: a.width / zoom, h: a.height / zoom };
}

function drawOverlay() {
  if (!S.project) return;
  const ids = [...S.selection];
  overlay.replaceChildren(...ids.map((id, i) => {
    const r = rectOf(id);
    if (!r) return null;
    const primary = i === ids.length - 1;
    const box = h('div', { class: 'sel-box' + (primary ? ' primary' : ''), style: { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' } });
    if (primary) {
      for (const d of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) box.append(h('i', { class: 'handle ' + d, dataset: { dir: d }, style: { transform: `scale(${1 / zoom})` } }));
    }
    return box;
  }).filter(Boolean));
}

/** Shows the tab pages that contain the selection. */
function revealSelection() {
  let changed = false;
  for (const id of S.selection) {
    for (let e = element(id); e?.parent; e = element(e.parent)) {
      const p = element(e.parent);
      if (p.type !== 'tabs') continue;
      const name = p.props.tabs[e.tab | 0];
      if (name && (tabView.get(p.id) ?? p.props.active) !== name) { tabView.set(p.id, name); changed = true; }
    }
  }
  if (changed) manager.load(models());
}

function clientPoint(e) {
  const c = client.getBoundingClientRect();
  return { x: (e.clientX - c.left) / zoom, y: (e.clientY - c.top) / zoom };
}

/** The innermost container under a point, ignoring `skip`. */
function containerAt(x, y, skip = new Set()) {
  let best = null, depth = -1;
  for (const e of S.project.elements) {
    if (!ELEMENT_TYPES[e.type].container || skip.has(e.id)) continue;
    const r = rectOf(e.id);
    if (!r || x < r.x || y < r.y || x > r.x + r.w || y > r.y + r.h) continue;
    let d = 0;
    for (let q = e.parent; q; q = element(q)?.parent) d++;
    if (d >= depth) { best = e; depth = d; }
  }
  return best;
}

/** Client coordinates of the origin that a child of `parent` is positioned from. */
function originOf(parent) {
  if (!parent) return { x: 0, y: 0, tab: 0 };
  const item = manager.items.get(parent.id);
  const tab = parent.type === 'tabs' ? Math.max(0, parent.props.tabs.indexOf(tabView.get(parent.id) ?? parent.props.active)) : 0;
  const host = item.view.host({ tab });
  const a = host.getBoundingClientRect(), c = client.getBoundingClientRect();
  const scroll = host.parentElement;
  const inScroll = parent.type === 'scrollarea';
  return { x: (a.left - c.left) / zoom, y: (a.top - c.top) / zoom, tab, scroll: inScroll ? scroll : null };
}

function addElement(type, at) {
  const id = nextId(type, elementIds().map(([i]) => i));
  const e = newElement(type, id);
  let x, y;
  if (at) {
    const parent = containerAt(at.x, at.y);
    const o = originOf(parent);
    e.parent = parent?.id || '';
    e.tab = o.tab;
    x = at.x - o.x; y = at.y - o.y;
  } else {
    const n = S.project.elements.length % 10;
    x = 16 + n * 16; y = 16 + n * 16;
  }
  e.props.x = Math.max(0, snap(x));
  e.props.y = Math.max(0, snap(y));
  if (e.props.text === ELEMENT_TYPES[type].name || type === 'button') e.props.text = id;
  if (type === 'text') e.props.text = 'Label';
  S.project.elements.push(e);
  S.selection.clear();
  S.selection.add(id);
  commit();
  revealSelection(); drawOverlay(); hierarchy(); inspector();
  return e;
}

function buildLibrary() {
  $('element-library').replaceChildren(...ELEMENT_ORDER.map((type) => {
    const item = h('div', { class: 'lib-item', draggable: true, tabIndex: 0, dataset: { type }, title: 'Drag onto the window, or double-click' }, icon(type), ELEMENT_TYPES[type].name);
    item.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/nf-element', type); e.dataTransfer.effectAllowed = 'copy'; });
    item.addEventListener('dblclick', () => addElement(type));
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter') addElement(type); });
    return item;
  }));
}

function wireCanvas() {
  scroller.addEventListener('dragover', (e) => {
    if (e.dataTransfer.types.includes('text/nf-element') || e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  scroller.addEventListener('drop', async (e) => {
    e.preventDefault();
    const at = clientPoint(e);
    const type = e.dataTransfer.getData('text/nf-element');
    if (type) return addElement(type, at);
    for (const file of e.dataTransfer.files) {
      try {
        const rel = await uploadFile(file);
        const kind = rel.startsWith('Assets/Images/') ? 'image' : /\.(mp4|webm|ogv)$/i.test(rel) ? 'video' : '';
        if (kind) { const el = addElement(kind, at); el.props.src = rel; commit(); }
        else status(`Imported ${rel}`);
      } catch (err) { errorBox('Import failed', err); }
    }
  });

  scroller.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }, { passive: false });

  scroller.addEventListener('pointerdown', (e) => {
    scroller.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && spaceDown)) return pan(e);
    if (e.button !== 0) return;
    const handle = e.target.closest('.handle');
    if (handle) return resize(e, handle.dataset.dir);
    const wrap = e.target.closest('.el-wrap');
    if (!wrap) {
      const r = scroller.getBoundingClientRect();
      if (e.clientX > r.left + scroller.clientWidth || e.clientY > r.top + scroller.clientHeight) return; // scrollbar
      return rubberBand(e);
    }
    const id = wrap.dataset.id;
    // Clicking a tab header switches the page being edited.
    const el = element(id);
    if (el.type === 'tabs') {
      const hit = [...wrap.querySelectorAll('.el-tabstrip button')].find((b) => { const r = b.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
      if (hit) { tabView.set(id, hit.dataset.tab); manager.load(models()); select([id]); return; }
    }
    if (e.ctrlKey || e.shiftKey) return select([id], 'toggle');
    if (!S.selection.has(id)) select([id]);
    else { S.selection.delete(id); S.selection.add(id); drawOverlay(); inspector(); } // make primary
    move(e);
  });

  scroller.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const wrap = e.target.closest('.el-wrap');
    if (wrap && !S.selection.has(wrap.dataset.id)) select([wrap.dataset.id]);
    contextMenu(e.clientX, e.clientY, elementMenu(clientPoint(e)));
  });
  addEventListener('keydown', (e) => { if (e.code === 'Space') spaceDown = true; });
  addEventListener('keyup', (e) => { if (e.code === 'Space') spaceDown = false; });
}

function elementMenu() {
  const any = S.selection.size > 0;
  return [
    { label: 'Cut', key: 'Ctrl+X', disabled: !any, run: () => designer.cut() },
    { label: 'Copy', key: 'Ctrl+C', disabled: !any, run: () => designer.copy() },
    { label: 'Paste', key: 'Ctrl+V', run: () => designer.paste() },
    { label: 'Duplicate', key: 'Ctrl+D', disabled: !any, run: duplicateElements },
    { label: 'Delete', key: 'Del', disabled: !any, run: () => deleteSelected() },
    '-',
    { label: 'Bring to Front', disabled: !any, run: () => reorder(true) },
    { label: 'Send to Back', disabled: !any, run: () => reorder(false) },
    { label: 'Select All', key: 'Ctrl+A', run: () => designer.selectAll() },
  ];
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

function pan(e) {
  const x = scroller.scrollLeft, y = scroller.scrollTop;
  scroller.classList.add('panning');
  drag(e, (_, dx, dy) => scroller.scrollTo(x - dx, y - dy), () => scroller.classList.remove('panning'));
}

function rubberBand(e) {
  const start = clientPoint(e);
  const additive = e.ctrlKey || e.shiftKey;
  const before = additive ? [...S.selection] : [];
  if (!additive) select([]);
  const band = h('div', { class: 'band' });
  drag(e, (ev) => {
    const p = clientPoint(ev);
    const r = { x: Math.min(p.x, start.x), y: Math.min(p.y, start.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    const hits = S.project.elements.filter((el) => {
      const b = rectOf(el.id);
      // A container is only picked when the band covers it completely.
      if (!b) return false;
      if (ELEMENT_TYPES[el.type].container) return b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
      return b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y;
    }).map((el) => el.id);
    select([...new Set([...before, ...hits])]);
    Object.assign(band.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    overlay.append(band);
  }, () => band.remove());
}

function move(e) {
  const moving = topSelection();
  const primary = element([...S.selection].at(-1)) || moving[0];
  const lead = moving.includes(primary) ? primary : moving[0];
  if (!lead) return;
  const start = new Map(moving.map((m) => [m.id, { x: m.props.x, y: m.props.y }]));
  let moved = false, dx = 0, dy = 0;
  drag(e, (_, mx, my) => {
    if (!moved && Math.hypot(mx, my) < 3) return;
    moved = true;
    const s0 = start.get(lead.id);
    dx = snap(s0.x + mx / zoom) - s0.x;
    dy = snap(s0.y + my / zoom) - s0.y;
    for (const m of moving) {
      const w = wrapOf(m.id), s = start.get(m.id);
      w.style.left = (s.x + dx) + 'px'; w.style.top = (s.y + dy) + 'px';
    }
    drawOverlay();
    status(`X: ${s0.x + dx}  Y: ${s0.y + dy}`);
  }, (ev) => {
    if (!moved) return;
    const skip = withDescendants(moving.map((m) => m.id));
    const p = clientPoint(ev);
    const target = containerAt(p.x, p.y, skip);
    const placements = moving.map((m) => ({ m, rect: rectOf(m.id) }));
    for (const { m, rect } of placements) {
      const s = start.get(m.id);
      const o = originOf(target);
      if ((target?.id || '') !== m.parent && rect) { // dropped into another container
        m.parent = target?.id || '';
        m.tab = o.tab;
        m.props.x = Math.round(rect.x - o.x);
        m.props.y = Math.round(rect.y - o.y);
      } else { m.props.x = s.x + dx; m.props.y = s.y + dy; }
    }
    commit();
    drawOverlay();
  });
}

function resize(e, dir) {
  const el = element([...S.selection].at(-1));
  const s = { ...el.props };
  const wrap = wrapOf(el.id);
  let next = s;
  drag(e, (_, mx, my) => {
    const dx = mx / zoom, dy = my / zoom;
    let left = s.x, top = s.y, right = s.x + s.w, bottom = s.y + s.h;
    if (dir.includes('w')) left = Math.min(snap(s.x + dx), right - 4);
    if (dir.includes('e')) right = Math.max(snap(s.x + s.w + dx), left + 4);
    if (dir.includes('n')) top = Math.min(snap(s.y + dy), bottom - 4);
    if (dir.includes('s')) bottom = Math.max(snap(s.y + s.h + dy), top + 4);
    next = { x: left, y: top, w: right - left, h: bottom - top };
    Object.assign(wrap.style, { left: left + 'px', top: top + 'px', width: next.w + 'px', height: next.h + 'px' });
    drawOverlay();
    status(`Width: ${next.w}  Height: ${next.h}`);
  }, () => {
    Object.assign(el.props, { x: next.x, y: next.y, w: next.w, h: next.h });
    commit();
    drawOverlay();
  });
}

function reorder(front) {
  const ids = withDescendants(topSelection().map((e) => e.id));
  const moving = S.project.elements.filter((e) => ids.has(e.id));
  const rest = S.project.elements.filter((e) => !ids.has(e.id));
  S.project.elements = front ? [...rest, ...moving] : [...moving, ...rest];
  commit();
}

export function align(mode) {
  const items = [...S.selection].map((id) => ({ el: element(id), r: rectOf(id) })).filter((i) => i.el && i.r);
  if (!items.length) return status('Select elements to align first.');
  if (mode.startsWith('center')) {
    const s = S.project.settings;
    for (const { el } of items) {
      const p = el.parent ? element(el.parent).props : { w: s.width, h: s.height };
      if (mode === 'centerH') el.props.x = Math.round((p.w - el.props.w) / 2);
      else el.props.y = Math.round((p.h - el.props.h) / 2);
    }
    return commit();
  }
  const need = mode.startsWith('dist') ? 3 : 2;
  if (items.length < need) return status(`Select at least ${need} elements.`);
  const ref = items.at(-1).r; // the element selected last is the reference
  const shift = (i, dx, dy) => { i.el.props.x += Math.round(dx); i.el.props.y += Math.round(dy); };
  if (mode.startsWith('dist')) {
    const [pos, size] = mode === 'distH' ? ['x', 'w'] : ['y', 'h'];
    const sorted = [...items].sort((a, b) => a.r[pos] - b.r[pos]);
    const first = sorted[0].r, last = sorted.at(-1).r;
    const gap = (last[pos] + last[size] - first[pos] - sorted.reduce((t, i) => t + i.r[size], 0)) / (sorted.length - 1);
    let at = first[pos];
    for (const i of sorted) { shift(i, pos === 'x' ? at - i.r.x : 0, pos === 'y' ? at - i.r.y : 0); at += i.r[size] + gap; }
  } else {
    for (const i of items.slice(0, -1)) {
      const r = i.r;
      if (mode === 'left') shift(i, ref.x - r.x, 0);
      if (mode === 'hcenter') shift(i, ref.x + ref.w / 2 - r.x - r.w / 2, 0);
      if (mode === 'right') shift(i, ref.x + ref.w - r.x - r.w, 0);
      if (mode === 'top') shift(i, 0, ref.y - r.y);
      if (mode === 'vcenter') shift(i, 0, ref.y + ref.h / 2 - r.y - r.h / 2);
      if (mode === 'bottom') shift(i, 0, ref.y + ref.h - r.y - r.h);
      if (mode === 'sameW') i.el.props.w = element([...S.selection].at(-1)).props.w;
      if (mode === 'sameH') i.el.props.h = element([...S.selection].at(-1)).props.h;
    }
  }
  commit();
}

function buildToolbar() {
  const b = (label, title, fn, id) => h('button', { type: 'button', class: 'r-btn mini', title, id, onclick: fn }, label);
  const glyph = (paths) => { const s = h('span'); s.innerHTML = `<svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" fill="none">${paths}</svg>`; return s; };
  const al = (mode, title, paths) => b(glyph(paths), title, () => align(mode), 'align-' + mode);
  const check = (id, label, key) => h('label', { class: 'tool-check' }, h('input', { type: 'checkbox', id, onchange: (e) => import('./app.js').then((m) => m.setPref(key, e.target.checked)) }), label);
  $('design-tools').replaceChildren(
    al('left', 'Align left edges', '<path d="M2 1v12M3 4h9M3 9h5"/>'), al('hcenter', 'Align horizontal centers', '<path d="M7 1v12M2 4h10M4 9h6"/>'),
    al('right', 'Align right edges', '<path d="M12 1v12M2 4h9M6 9h5"/>'), al('top', 'Align top edges', '<path d="M1 2h12M4 3v9M9 3v5"/>'),
    al('vcenter', 'Align vertical centers', '<path d="M1 7h12M4 2v10M9 4v6"/>'), al('bottom', 'Align bottom edges', '<path d="M1 12h12M4 2v9M9 6v5"/>'),
    al('sameW', 'Make same width', '<path d="M1 7h12M3 5L1 7l2 2M11 5l2 2-2 2"/>'), al('sameH', 'Make same height', '<path d="M7 1v12M5 3l2-2 2 2M5 11l2 2 2-2"/>'),
    al('distH', 'Distribute horizontally', '<path d="M1 2v10M13 2v10M6 4v6M8 4v6"/>'), al('distV', 'Distribute vertically', '<path d="M2 1h10M2 13h10M4 6h6M4 8h6"/>'),
    al('centerH', 'Center horizontally in container', '<path d="M1 1v12M13 1v12M4 5h6v4H4z"/>'), al('centerV', 'Center vertically in container', '<path d="M1 1h12M1 13h12M5 4v6h4V4z"/>'),
    h('span', { class: 'sep' }),
    b('Front', 'Bring to front', () => reorder(true)), b('Back', 'Send to back', () => reorder(false)),
    h('span', { class: 'sep' }),
    check('grid-check', 'Grid', 'showGrid'), check('snap-check', 'Snap', 'gridSnap'),
    h('span', { class: 'sep' }),
    b('−', 'Zoom out', () => designer.zoomBy(1 / 1.25), 'zoom-out'), h('span', { id: 'zoom-label' }, '100%'), b('+', 'Zoom in', () => designer.zoomBy(1.25), 'zoom-in'),
    b('1:1', 'Actual size', () => designer.zoomReset()), b('Fit', 'Fit window to view', () => designer.zoomFit()),
  );
}

function keydown(e) {
  const step = e.shiftKey ? S.prefs.gridSize : 1;
  const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (d && S.selection.size) {
    for (const el of topSelection()) { el.props.x += d[0]; el.props.y += d[1]; }
    commit('nudge');
    return true;
  }
  if (e.key === 'Escape') { select([]); return true; }
  if (e.key === 'F2' && S.selection.size === 1) { $('prop-id')?.focus(); $('prop-id')?.select(); return true; }
  return false;
}

// ---------- hierarchy ----------
function moveInTree(id, parentId, beforeId) {
  const moving = element(id);
  if (!moving || id === beforeId || (parentId && withDescendants([id]).has(parentId))) return;
  const parent = element(parentId);
  if (moving.parent !== parentId) {
    moving.parent = parentId;
    moving.tab = parent?.type === 'tabs' ? Math.max(0, parent.props.tabs.indexOf(tabView.get(parent.id) ?? parent.props.active)) : 0;
    moving.props.x = 8; moving.props.y = 8;
  }
  const block = withDescendants([id]);
  const items = S.project.elements.filter((e) => block.has(e.id));
  const rest = S.project.elements.filter((e) => !block.has(e.id));
  const at = beforeId ? rest.findIndex((e) => e.id === beforeId) : rest.length;
  rest.splice(at < 0 ? rest.length : at, 0, ...items);
  S.project.elements = rest;
  commit();
}

function hierarchy() {
  const tree = $('hierarchy');
  const kids = new Map();
  for (const e of S.project.elements) { if (!kids.has(e.parent)) kids.set(e.parent, []); kids.get(e.parent).push(e); }
  const rows = [h('div', { class: 'tree-row root' + (S.selection.size ? '' : ' sel'), onclick: () => select([]) }, icon('window'), h('span', {}, 'Window'))];
  const walk = (parent, depth) => {
    for (const e of kids.get(parent) || []) {
      if (!hierarchySearch || e.id.toLowerCase().includes(hierarchySearch) || e.type.includes(hierarchySearch)) {
        const eye = h('button', { type: 'button', class: 'eye' + (e.props.visible ? '' : ' off'), title: e.props.visible ? 'Visible (click to hide)' : 'Hidden (click to show)', onclick: (ev) => { ev.stopPropagation(); e.props.visible = !e.props.visible; commit(); } }, '👁');
        const row = h('div', { class: 'tree-row' + (S.selection.has(e.id) ? ' sel' : ''), draggable: true, dataset: { id: e.id }, style: { paddingLeft: (hierarchySearch ? 14 : 14 + depth * 12) + 'px' },
          onclick: (ev) => select([e.id], ev.ctrlKey || ev.shiftKey ? 'toggle' : 'set'),
          oncontextmenu: (ev) => { ev.preventDefault(); if (!S.selection.has(e.id)) select([e.id]); contextMenu(ev.clientX, ev.clientY, elementMenu()); },
          ondragstart: (ev) => ev.dataTransfer.setData('text/nf-tree', e.id),
          ondragover: (ev) => { if (ev.dataTransfer.types.includes('text/nf-tree')) ev.preventDefault(); },
          ondrop: (ev) => {
            ev.preventDefault(); ev.stopPropagation();
            const id = ev.dataTransfer.getData('text/nf-tree');
            if (ELEMENT_TYPES[e.type].container && id !== e.id) moveInTree(id, e.id, null);
            else moveInTree(id, e.parent, e.id);
          },
        }, icon(e.type), h('span', {}, e.id), h('em', {}, ELEMENT_TYPES[e.type].name), eye);
        rows.push(row);
      }
      walk(e.id, depth + 1);
    }
  };
  walk('', 0);
  tree.replaceChildren(...rows);
  tree.querySelector('.tree-row.sel[data-id]')?.scrollIntoView({ block: 'nearest' });
}

// ---------- inspector ----------
const row = (label, control) => h('div', { class: 'prop' }, h('label', { title: label }, label), control);
const section = (title) => h('div', { class: 'prop-head' }, title);

function inspector() {
  const box = $('inspector');
  const top = box.scrollTop;
  const ids = [...S.selection].filter(element);
  box.replaceChildren(...(ids.length === 0 ? windowProps() : ids.length === 1 ? elementProps(element(ids[0])) : multiProps(ids.map(element))));
  box.scrollTop = top;
}

function windowProps() {
  const s = S.project.settings;
  const field = (key, label, kind, extra = {}) => row(label, editorFor({ kind, ...extra }, s[key], (v) => {
    if (key === 'width') v = Math.min(10000, Math.max(120, v));
    if (key === 'height') v = Math.min(10000, Math.max(80, v));
    if (key === 'opacity') v = Math.min(1, Math.max(0.1, v));
    s[key] = v;
    commit('window.' + key, 'inspector');
  }));
  return [section('Window'), field('windowTitle', 'Title', 'string'), field('width', 'Width', 'int'), field('height', 'Height', 'int'),
    field('background', 'Background', 'color'), field('theme', 'App Theme', 'choice', { options: ['win98', 'xp', 'classicdev'] }),
    field('resizable', 'Resizable', 'bool'), field('border', 'Title Bar/Border', 'bool'), field('fullscreen', 'Fullscreen', 'bool'),
    field('alwaysOnTop', 'Always On Top', 'bool'), field('opacity', 'Opacity', 'float'),
    field('icon', 'Icon', 'asset', { widget: 'asset', options: 'Icons' }), section('Application'), field('appName', 'App Name', 'string'),
    h('div', { class: 'hint' }, 'Select an element to edit its properties.')];
}

function propEditor(el, spec) {
  const kind = spec.kind === 'string' ? undefined : spec.kind;
  return editorFor({ ...spec, kind, widget: spec.kind === 'asset' ? 'asset' : undefined, options: spec.options }, el.props[spec.key], (v) => {
    if (spec.key === 'w' || spec.key === 'h') v = Math.max(1, v);
    el.props[spec.key] = v;
    if (el.type === 'dropdown' && spec.key === 'options' && !v.includes(el.props.selected)) el.props.selected = v[0] ?? '';
    if (el.type === 'tabs' && spec.key === 'tabs') {
      if (!v.includes(el.props.active)) el.props.active = v[0] ?? '';
      tabView.delete(el.id);
      for (const c of S.project.elements) if (c.parent === el.id && c.tab >= v.length) c.tab = Math.max(0, v.length - 1);
    }
    if (el.type === 'tabs' && spec.key === 'active') tabView.delete(el.id);
    commit(`${el.id}.${spec.key}`, 'inspector');
  }, { props: el.props });
}

function elementProps(el) {
  const def = ELEMENT_TYPES[el.type];
  const idBox = h('input', { class: 'r-field', id: 'prop-id', value: el.id, spellcheck: false });
  const problem = h('div', { class: 'r-problem' });
  idBox.addEventListener('change', () => {
    const wanted = idBox.value.trim();
    const bad = renameElement(el.id, wanted);
    problem.textContent = bad;
    if (bad) idBox.value = el.id;
    else idBox.blur();
  });
  const out = [section(def.name), row('ID', idBox), problem];
  const parent = el.parent && element(el.parent);
  if (parent) {
    out.push(row('Container', h('span', {}, parent.id)));
    if (parent.type === 'tabs') {
      out.push(row('On Tab', editorFor({ kind: 'choice', options: parent.props.tabs }, parent.props.tabs[el.tab | 0], (v) => { el.tab = parent.props.tabs.indexOf(v); tabView.set(parent.id, v); commit(); })));
    }
  }
  out.push(section('Properties'), ...def.props.map((p) => row(p.label, propEditor(el, p))),
    section('Layout'), ...COMMON.map((p) => row(p.label, propEditor(el, p))));
  // One-click logic: add an event node for this element.
  const events = [...NODES.values()].filter((n) => n.kind === 'event' && n.inputs.some((i) => i.name === 'element' && (i.kinds ? i.kinds.includes(el.type) : n.cat === 'element')));
  const specific = events.filter((n) => n.cat !== 'element');
  const names = new Set(specific.map((n) => n.on));
  out.push(section('Logic'), ...[...specific, ...events.filter((n) => n.cat === 'element' && !names.has(n.on) && n.on !== 'changed')].map((n) =>
    h('button', { type: 'button', class: 'r-btn event-btn', onclick: () => addEventNode(n.type, el.id) }, '+ ' + n.title)));
  return out;
}

function multiProps(list) {
  const shared = COMMON.filter((p) => p.key !== 'tooltip');
  return [section(`${list.length} elements selected`), ...shared.map((p) => {
    const first = list[0].props[p.key];
    const same = list.every((e) => e.props[p.key] === first);
    return row(p.label + (same ? '' : ' *'), editorFor(p, first, (v) => { for (const e of list) e.props[p.key] = v; commit('multi.' + p.key, 'inspector'); }));
  }), h('div', { class: 'hint' }, '* values differ. Use the alignment buttons above the canvas. The last selected element is the reference.')];
}

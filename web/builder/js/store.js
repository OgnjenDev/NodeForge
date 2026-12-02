// Editor state: the open project, undo history, selection and project-wide edits.
import { call, assetURL } from '/shared/rpc.js';
import { NODES, pinsOf } from '/shared/nodes/index.js';
import { ELEMENT_TYPES, newElement, nextId } from '/shared/elements.js';
import { idProblem, declaredElements, declaredVariables, validate } from '/shared/validate.js';
import { loadProjectFonts } from '/shared/fonts.js';

export const S = {
  path: '', project: null, assets: [], prefs: null, info: null,
  tab: 'window', graphId: '', selection: new Set(), nodeSel: new Set(),
  undo: [], redo: [], snapshot: '', saved: '', autosaved: '', mergeKey: '', mergeAt: 0,
};

const listeners = [];
export const on = (fn) => listeners.push(fn);
export function emit(what, detail) {
  for (const fn of listeners) {
    try { fn(what, detail); } catch (e) { console.error(e); log('error', `Editor error: ${e.message}`, { source: 'editor' }); }
  }
}
export const log = (level, text, more = {}) => emit('log', { level, text, ...more });
export const status = (text) => emit('status', text);

export function blankProject(o) {
  return {
    format: 'nodeforge-project', version: 1, name: o.name,
    settings: { appName: o.appName || o.name, windowTitle: o.windowTitle || o.name, width: o.width || 640, height: o.height || 480,
      background: o.background || '#c0c0c0', icon: '', resizable: true, border: true, fullscreen: false, alwaysOnTop: false, opacity: 1, theme: 'win98' },
    elements: [], graphs: [{ id: 'g1', name: 'Main', nodes: [], links: [], comments: [] }], variables: [], fontFiles: [],
    build: { exeName: o.name.replace(/[^\w-]+/g, ''), outDir: '', mode: 'release', console: false },
    editor: { tab: 'window', graph: 'g1', views: {} },
  };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Repairs missing or malformed parts of a loaded file so that it can be edited. */
export function normalize(raw) {
  const warnings = [];
  const base = blankProject({ name: String(raw.name || 'Project') });
  const p = { ...base, ...raw, settings: { ...base.settings, ...(isObj(raw.settings) ? raw.settings : {}) }, build: { ...base.build, ...(raw.build || {}) }, editor: { ...base.editor, ...(raw.editor || {}) } };
  p.editor.views ||= {};
  const arr = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
  p.variables = arr(p.variables);
  p.elements = arr(p.elements).filter((e) => {
    if (ELEMENT_TYPES[e.type] && typeof e.id === 'string') return true;
    warnings.push(`An element of unknown type "${e.type}" was removed.`);
    return false;
  }).map((e) => {
    const d = newElement(e.type, e.id);
    return { ...d, ...e, props: { ...d.props, ...(e.props || {}) } };
  });
  const byId = new Map(p.elements.map((e) => [e.id, e]));
  for (const e of p.elements) {
    const seen = new Set([e.id]);
    for (let q = e.parent; q; q = byId.get(q).parent) {
      if (!byId.has(q) || seen.has(q) || !ELEMENT_TYPES[byId.get(q).type].container) {
        warnings.push(`Element "${e.id}" had a broken container and was moved to the window.`);
        e.parent = '';
        break;
      }
      seen.add(q);
    }
  }
  p.graphs = arr(p.graphs).map((g, i) => ({
    id: g.id || 'g' + (i + 1), name: g.name || 'Graph ' + (i + 1),
    nodes: arr(g.nodes).map((n) => ({ ...n, props: isObj(n.props) ? n.props : {}, x: Number(n.x) || 0, y: Number(n.y) || 0 })),
    links: arr(g.links).filter((l) => isObj(l.from) && isObj(l.to)), comments: arr(g.comments),
  }));
  if (!p.graphs.length) p.graphs = base.graphs;
  return { project: p, warnings };
}

// Undo covers the project's content, not view settings or the derived font list.
const content = (p) => { const { editor, fontFiles, ...rest } = p; return JSON.stringify(rest); };

export function setProject(path, project, { dirty = false } = {}) {
  S.path = path;
  S.project = project;
  S.undo = []; S.redo = []; S.mergeKey = '';
  S.snapshot = content(project);
  S.saved = dirty ? '' : S.snapshot;
  S.autosaved = S.snapshot;
  S.selection.clear(); S.nodeSel.clear();
  S.graphId = project.graphs.some((g) => g.id === project.editor.graph) ? project.editor.graph : project.graphs[0].id;
  S.tab = project.editor.tab === 'code' ? 'code' : 'window';
  emit('project');
}

export function closeProject() {
  S.path = ''; S.project = null; S.assets = []; S.undo = []; S.redo = []; S.snapshot = S.saved = '';
  S.selection.clear(); S.nodeSel.clear();
  emit('project');
}

export const dirty = () => !!S.project && S.snapshot !== S.saved;

/** Records the change just made to the project. Edits sharing `mergeKey` form one undo step. */
export function commit(mergeKey = '', source = null) {
  if (!S.project) return;
  const now = content(S.project);
  if (now === S.snapshot) return;
  const merge = mergeKey && mergeKey === S.mergeKey && Date.now() - S.mergeAt < 1200;
  if (!merge) {
    S.undo.push(S.snapshot);
    if (S.undo.length > 200) S.undo.shift();
  }
  S.mergeKey = mergeKey; S.mergeAt = Date.now();
  S.redo = [];
  S.snapshot = now;
  emit('change', source);
}

function restore(from, to) {
  if (!from.length) return;
  to.push(S.snapshot);
  S.snapshot = from.pop();
  S.project = { ...JSON.parse(S.snapshot), editor: S.project.editor, fontFiles: S.project.fontFiles };
  S.mergeKey = '';
  if (!graph(S.graphId)) S.graphId = S.project.graphs[0].id;
  for (const id of [...S.selection]) if (!element(id)) S.selection.delete(id);
  for (const id of [...S.nodeSel]) if (!currentGraph().nodes.some((n) => n.id === id)) S.nodeSel.delete(id);
  emit('change', null);
}
export const undo = () => restore(S.undo, S.redo);
export const redo = () => restore(S.redo, S.undo);

// ---------- lookups ----------
export const element = (id) => S.project?.elements.find((e) => e.id === id);
export const graph = (id) => S.project?.graphs.find((g) => g.id === id);
export const currentGraph = () => graph(S.graphId) || S.project.graphs[0];
export const nodeDef = (n) => { const d = NODES.get(n.type); return d && pinsOf(d, n, S.project); };
export const variables = () => declaredVariables(S.project);
export function elementIds(kinds) {
  const out = new Map(S.project.elements.map((e) => [e.id, e.type]));
  for (const [id, type] of declaredElements(S.project)) if (!out.has(id)) out.set(id, type);
  return [...out].filter(([, t]) => !kinds || kinds.includes(t));
}
export const issues = () => validate(S.project, new Set(S.assets));

export async function refreshAssets() {
  S.assets = S.path ? await call('assets.list') : [];
  loadProjectFonts(S.assets, assetURL);
  emit('assets');
}

/** The project as written to disk, previewed and built. */
export function serialize() {
  S.project.editor.tab = S.tab;
  S.project.editor.graph = S.graphId;
  return JSON.stringify({ ...S.project, fontFiles: S.assets.filter((a) => a.startsWith('Assets/Fonts/')) });
}

export async function save() {
  if (!S.path) return false;
  const text = serialize();
  const snapshot = S.snapshot; // edits made while saving stay marked as unsaved
  await call('project.save', { path: S.path, project: text });
  S.saved = S.autosaved = snapshot;
  emit('saved');
  status('Project saved.');
  return true;
}

export async function autosave() {
  if (!S.path || !dirty() || S.autosaved === S.snapshot) return;
  const snap = S.snapshot;
  await call('project.autosave', { path: S.path, project: serialize() });
  S.autosaved = snap;
  status('Autosaved a recovery copy at ' + new Date().toTimeString().slice(0, 5) + '.');
}

// ---------- element edits ----------
export function renameElement(oldId, newId) {
  if (oldId === newId) return '';
  const bad = idProblem(newId);
  if (bad) return bad;
  if (elementIds().some(([id]) => id !== oldId && id.toLowerCase() === newId.toLowerCase())) return `The ID "${newId}" is already in use.`;
  const target = element(oldId);
  target.id = newId;
  for (const e of S.project.elements) if (e.parent === oldId) e.parent = newId;
  let refs = 0;
  for (const g of S.project.graphs) {
    for (const n of g.nodes) {
      for (const p of nodeDef(n)?.inputs || []) {
        if (p.widget === 'element' && n.props[p.name] === oldId) { n.props[p.name] = newId; refs++; }
      }
    }
  }
  if (S.selection.delete(oldId)) S.selection.add(newId);
  if (refs) log('log', `Renamed "${oldId}" to "${newId}" and updated ${refs} node reference${refs === 1 ? '' : 's'}.`, { source: 'editor' });
  commit();
  return '';
}

export function referencesTo(ids) {
  let count = 0;
  for (const g of S.project.graphs) for (const n of g.nodes) {
    for (const p of nodeDef(n)?.inputs || []) if (p.widget === 'element' && ids.has(n.props[p.name])) count++;
  }
  return count;
}

export function withDescendants(ids) {
  const out = new Set(ids);
  for (let grew = true; grew;) {
    grew = false;
    for (const e of S.project.elements) if (!out.has(e.id) && out.has(e.parent)) { out.add(e.id); grew = true; }
  }
  return out;
}

/** Selected elements whose containers are not also selected. */
export function topSelection() {
  return [...S.selection].map(element).filter(Boolean).filter((e) => {
    for (let q = e.parent; q; q = element(q)?.parent) if (S.selection.has(q)) return false;
    return true;
  });
}

let elementClipboard = [];
export function copyElements() {
  const ids = withDescendants(topSelection().map((e) => e.id));
  if (ids.size) elementClipboard = structuredClone(S.project.elements.filter((e) => ids.has(e.id)));
  return ids.size;
}
export function pasteElements(offset = 12, items = elementClipboard) {
  if (!items.length) return;
  const taken = new Set(elementIds().map(([id]) => id));
  const inSet = new Set(items.map((e) => e.id));
  const rename = new Map();
  for (const e of items) {
    const id = taken.has(e.id) ? nextId(e.type, taken) : e.id;
    rename.set(e.id, id);
    taken.add(id);
  }
  S.selection.clear();
  for (const original of items) {
    const e = structuredClone(original);
    e.id = rename.get(original.id);
    if (inSet.has(original.parent)) e.parent = rename.get(original.parent);
    else {
      if (e.parent && !element(e.parent)) e.parent = '';
      e.props.x += offset; e.props.y += offset;
      S.selection.add(e.id);
    }
    S.project.elements.push(e);
  }
  commit();
  emit('selection');
}
export function duplicateElements() {
  const ids = withDescendants(topSelection().map((e) => e.id));
  pasteElements(12, structuredClone(S.project.elements.filter((e) => ids.has(e.id))));
}
export function deleteElements(ids = [...S.selection]) {
  const all = withDescendants(ids);
  if (!all.size) return;
  S.project.elements = S.project.elements.filter((e) => !all.has(e.id));
  S.selection.clear();
  commit();
  emit('selection');
}

export function select(ids, mode = 'set') {
  if (mode === 'set') S.selection.clear();
  for (const id of ids) {
    if (mode === 'toggle' && S.selection.has(id)) S.selection.delete(id);
    else S.selection.add(id);
  }
  emit('selection');
}

// Settings, project settings, backups, help and About windows.
import { call } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { openWindow, confirmBox, errorBox } from '/shared/dialogs.js';
import { NODES, CATEGORIES } from '/shared/nodes/index.js';
import { ELEMENT_ORDER } from '/shared/elements.js';
import { S, emit, commit, normalize, log } from './store.js';
import { editorFor } from './editors.js';
import { pickPath, FILTERS } from './assets.js';

export const THEMES = { win98: 'Windows 98 Classic', xp: 'Windows XP', classicdev: 'Classic Developer' };

export function applyTheme(theme) { document.documentElement.dataset.theme = theme in THEMES ? theme : 'win98'; }

export async function savePrefs(next) {
  S.prefs = await call('settings.set', next);
  applyTheme(S.prefs.theme);
  emit('prefs');
}

const themeSelect = (value, onChange) => h('select', { class: 'r-field', id: 'set-theme', onchange: (e) => onChange(e.target.value) },
  Object.entries(THEMES).map(([k, v]) => h('option', { value: k, selected: k === value }, v)));

export function settingsWindow() {
  const v = structuredClone(S.prefs);
  const original = S.prefs.theme;
  const rows = [];
  const head = (t) => rows.push(h('div', { class: 'prop-head wide' }, t));
  const add = (label, control) => rows.push(h('label', {}, label), control);
  const edit = (key, kind) => editorFor({ type: kind }, v[key], (x) => { v[key] = x; });
  const folder = (key, placeholder = '') => {
    const input = h('input', { class: 'r-field', value: v[key], placeholder, oninput: () => { v[key] = input.value; } });
    return h('div', { class: 'r-row' }, input, h('button', { type: 'button', class: 'r-btn', onclick: async () => { const p = await pickPath({ kind: 'folder', start: v[key] || S.info.home }); if (p) input.value = v[key] = p; } }, 'Browse...'));
  };
  head('Appearance'); add('Theme', themeSelect(v.theme, (t) => { v.theme = t; applyTheme(t); }));
  head('Application Preferences');
  add('Show splash screen', edit('showSplash', 'bool')); add('Reopen last project at start', edit('reopenLastProject', 'bool'));
  add('Always confirm deleting elements', edit('confirmDelete', 'bool')); add('Open output folder after build', edit('revealAfterBuild', 'bool'));
  add('Autosave interval (seconds, 0 = off)', edit('autosaveSeconds', 'int'));
  add('Default project directory', folder('projectDir')); add('Default build directory', folder('buildDir', "(the project's Build folder)"));
  head('Node Editor');
  add('Snap nodes to grid', edit('nodeSnap', 'bool')); add('Node grid size', edit('nodeGridSize', 'int')); add('Edit values directly on nodes', edit('inlineWidgets', 'bool'));
  head('Window Designer');
  add('Grid snapping', edit('gridSnap', 'bool')); add('Show grid', edit('showGrid', 'bool')); add('Grid size (pixels)', edit('gridSize', 'int')); add('Default canvas zoom (0.25-3)', edit('canvasZoom', 'float'));
  openWindow({ title: 'Settings - NodeForge', width: 540, height: 520, body: h('div', { class: 'form-grid settings-grid' }, rows), onClose: (r) => { if (r !== true) applyTheme(S.prefs.theme || original); }, buttons: [
    { label: 'OK', primary: true, action: async () => { document.activeElement?.blur?.(); try { await savePrefs(v); return true; } catch (e) { errorBox('Settings', e); return false; } } },
    { label: 'Cancel', value: null },
  ] });
}

export function projectSettings() {
  if (!S.project) return;
  const s = structuredClone(S.project.settings);
  const rows = [];
  const add = (label, key, spec) => rows.push(h('label', {}, label), editorFor(spec, s[key], (x) => { s[key] = x; }));
  add('Application name', 'appName', { type: 'string' }); add('Window title', 'windowTitle', { type: 'string' });
  add('Window width', 'width', { type: 'int' }); add('Window height', 'height', { type: 'int' });
  add('Background color', 'background', { type: 'color' });
  add('Application theme', 'theme', { kind: 'choice', options: Object.keys(THEMES) });
  add('Application icon', 'icon', { widget: 'asset', kind: 'Icons' });
  add('Resizable', 'resizable', { type: 'bool' }); add('Title bar and border', 'border', { type: 'bool' });
  add('Start fullscreen', 'fullscreen', { type: 'bool' }); add('Always on top', 'alwaysOnTop', { type: 'bool' });
  add('Opacity (0.1-1)', 'opacity', { type: 'float' });
  openWindow({ title: 'Project Settings', width: 480, body: h('div', { class: 'form-grid' }, rows, h('label', {}, 'Project file'), h('div', { class: 'path-text' }, S.path)), buttons: [
    { label: 'OK', primary: true, action: () => {
      document.activeElement?.blur?.();
      s.width = Math.min(10000, Math.max(120, s.width)); s.height = Math.min(10000, Math.max(80, s.height));
      s.opacity = Math.min(1, Math.max(0.1, s.opacity));
      S.project.settings = s;
      commit();
      return true;
    } },
    { label: 'Cancel', value: null },
  ] });
}

export async function backupsWindow() {
  if (!S.project) return;
  const files = (await call('project.backups', { path: S.path })) || [];
  let chosen = '';
  const list = h('div', { class: 'r-field issue-list' }, files.length ? files.map((f) => {
    const row = h('div', { class: 'r-file', onclick: () => { chosen = f; for (const c of list.children) c.classList.toggle('sel', c === row); } }, f.split(/[\\/]/).pop());
    return row;
  }) : h('div', { class: 'empty' }, 'No backups yet. One is made each time you save over an older version.'));
  openWindow({ title: 'Restore Backup', width: 440, body: h('div', {}, list), buttons: [
    { label: 'Restore', action: async () => {
      if (!chosen || !(await confirmBox('Restore Backup', 'Replace the current project contents with this backup? You can Undo this, and nothing is written until you save.'))) return false;
      try {
        const { project } = normalize(JSON.parse(await call('project.readBackup', { path: chosen })));
        const editor = S.project.editor;
        S.project = { ...project, editor };
        if (!S.project.graphs.some((g) => g.id === S.graphId)) S.graphId = S.project.graphs[0].id;
        S.selection.clear(); S.nodeSel.clear();
        commit();
        log('log', 'Restored a backup. Save the project to keep it.');
        return true;
      } catch (e) { errorBox('Restore Backup', e); return false; }
    } },
    { label: 'Close', primary: true, value: null },
  ] });
}

export function about() {
  openWindow({ title: 'About NodeForge', width: 400, body: h('div', { class: 'about' },
    h('img', { src: '/ui/logo.png', alt: '' }), h('h1', {}, 'NodeForge'), h('p', {}, `Version ${S.info.version} — Visual Windows Application Builder`),
    h('p', {}, `${NODES.size} node types in ${CATEGORIES.length} categories · ${ELEMENT_ORDER.length} UI elements`),
    h('dl', {}, h('dt', {}, 'System'), h('dd', {}, S.info.os), h('dt', {}, 'Runtime'), h('dd', {}, `${S.info.go}, ${(S.info.runtimeSize / 1048576).toFixed(1)} MB player`),
      h('dt', {}, 'Log file'), h('dd', {}, S.info.log))), buttons: [{ label: 'OK', primary: true }] });
}

const HELP = [
  ['1. Design the window', 'On the Window tab, drag elements from the left library onto the canvas. Drag to move, use the handles to resize, and edit properties on the right. Drop elements onto a Panel, Tab Control or Scroll Area to place them inside it. Each element has a unique ID that you can rename.'],
  ['2. Add logic', 'On the Code tab, drag nodes from the library or right-click the canvas. Start with an event such as On Button Click and choose the element. Drag from one socket to another to connect. White arrow sockets set the order of execution; colored sockets carry data. In the Window tab, the "Logic" buttons in the properties panel add event nodes for you.'],
  ['3. Preview', 'Press F5 to run the application in its own window. Nodes light up as they run and messages appear in the Debug Console. Click an error to jump to the node. Shift+F5 stops and Ctrl+F5 restarts.'],
  ['4. Build', 'Press F7, check the options and click Build. The EXE contains your window, logic and assets. It runs without NodeForge or the project files. It needs Microsoft Edge, which is included with Windows 10 and 11. It is not code-signed, so Windows SmartScreen may warn about it on other computers.'],
  ['Saving and recovery', 'Ctrl+S saves. The previous version is copied to the Backups folder. NodeForge also keeps an autosave copy and offers to recover it after an unexpected shutdown.'],
  ['Good to know', 'Data nodes are recalculated every time a node uses them. Loops are limited to 100,000 iterations, and a chain that runs 500,000 nodes without a Delay is stopped. List nodes return a new list: store it with Set Variable. Some websites refuse to be shown inside the Web Browser element; use its ↗ button to open them in your browser. The Video Player plays MP4 (H.264) and WebM.'],
];

export function help() {
  openWindow({ title: 'How to Use NodeForge', width: 600, height: 500, body: h('div', { class: 'help' }, HELP.map(([t, d]) => [h('h3', {}, t), h('p', {}, d)])), buttons: [{ label: 'Close', primary: true }] });
}

export function shortcuts() {
  const list = [['Ctrl+Alt+N', 'New project'], ['Ctrl+O', 'Open project'], ['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save As'], ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
    ['Ctrl+X / C / V', 'Cut / Copy / Paste'], ['Ctrl+D', 'Duplicate'], ['Delete', 'Delete selection'], ['Ctrl+A', 'Select all'], ['Arrows (+Shift)', 'Nudge selection'],
    ['Ctrl+F', 'Find a node'], ['F2', 'Rename element ID'], ['F5 / Shift+F5 / Ctrl+F5', 'Run / Stop / Restart preview'], ['F7', 'Build EXE'], ['F1', 'Help'],
    ['Ctrl+1 / Ctrl+2', 'Code tab / Window tab'], ['F / C (graph)', 'Frame nodes / Comment box'], ['Space+drag, middle drag', 'Pan'], ['Wheel (graph), Ctrl+Wheel (designer)', 'Zoom']];
  openWindow({ title: 'Keyboard Shortcuts', width: 470, body: h('table', { class: 'keys' }, list.map(([k, d]) => h('tr', {}, h('th', {}, k), h('td', {}, d)))), buttons: [{ label: 'Close', primary: true }] });
}

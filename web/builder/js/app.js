// Start-up (splash screen), the main window, menus, toolbar and keyboard shortcuts.
import { call, listen } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { icon } from '/shared/icons.js';
import { openWindow, errorBox, dialogOpen } from '/shared/dialogs.js';
import { NODES, CATEGORIES } from '/shared/nodes/index.js';
import { ELEMENT_ORDER } from '/shared/elements.js';
import { S, on, emit, log, status, undo, redo, dirty, save, autosave, closeProject, select } from './store.js';
import { menuBar, closeMenus } from './menus.js';
import { designer } from './designer.js';
import { nodeEditor, variableDialog } from './nodeeditor.js';
import { initConsole, clearConsole } from './console.js';
import { run, stop, validateCommand, onHostEvent, preview } from './run.js';
import { buildWindow, onBuildEvent, projectDir } from './build.js';
import { projectManager, closeManager, newProjectDialog, loadCommand, saveAs, confirmDiscard, openProject } from './projects.js';
import { assetManager } from './assets.js';
import * as windows from './settings.js';

const $ = (id) => document.getElementById(id);
const pref = {};
let consoleHidden = { window: true, code: false };

export async function setPref(key, value) { await windows.savePrefs({ ...S.prefs, [key]: value }); }

const editor = () => (S.tab === 'code' ? nodeEditor : designer);

function showTab(tab) {
  if (!S.project) return;
  S.tab = tab;
  for (const t of ['code', 'window']) {
    $('tab-' + t).classList.toggle('sel', t === tab);
    $('tab-' + t).setAttribute('aria-selected', t === tab);
    $('view-' + t).hidden = t !== tab;
  }
  $('console-dock').hidden = consoleHidden[tab];
  $('split-console').hidden = consoleHidden[tab];
  emit('tab');
}
function toggleConsole(force) {
  consoleHidden[S.tab] = force ?? !consoleHidden[S.tab];
  showTab(S.tab);
}

async function doSave() {
  if (!S.project) return;
  document.activeElement?.blur?.();
  try { await save(); } catch (e) { log('error', 'Save failed: ' + e.message); errorBox('Save failed', e); }
}

async function closeProjectCommand() {
  if (!S.project || !(await confirmDiscard())) return;
  await stopPreviewQuietly();
  await call('project.close');
  closeProject();
  clearConsole();
  openManager();
}
const stopPreviewQuietly = () => (preview.running ? stop() : Promise.resolve());

let exiting = false;
async function exit() {
  if (S.project && !(await confirmDiscard())) return;
  exiting = true;
  await call('editor.quit').catch(() => {});
  window.close();
  document.body.replaceChildren(h('div', { class: 'goodbye' }, 'NodeForge has closed. You can close this window.'));
}

const openManager = () => projectManager({ exit });
const commands = {
  new: newProjectDialog, open: loadCommand, save: doSave, undo: () => S.project && undo(), redo: () => S.project && redo(),
  run: () => run(), stop: () => stop(), restart: () => run(), build: () => buildWindow(), settings: () => windows.settingsWindow(),
};

function toolbar() {
  const defs = [['new', 'New', 'New Project', 'new'], ['open', 'Open', 'Open (Ctrl+O)', 'open'], ['save', 'Save', 'Save (Ctrl+S)', 'save'], null,
    ['undo', 'Undo', 'Undo (Ctrl+Z)', 'undo'], ['redo', 'Redo', 'Redo (Ctrl+Y)', 'redo'], null,
    ['run', 'Run', 'Preview / Run (F5)', 'run'], ['stop', 'Stop', 'Stop preview (Shift+F5)', 'stop'], ['restart', 'Restart', 'Restart preview (Ctrl+F5)', 'restart'], null,
    ['build', 'Build EXE', 'Build EXE (F7)', 'build'], ['settings', 'Settings', 'Settings', 'settings']];
  $('toolbar').replaceChildren(h('span', { class: 'grip' }), ...defs.map((d) => (d ? h('button', { type: 'button', class: 'tool', id: 'tb-' + d[0], title: d[2], onclick: () => { closeMenus(); commands[d[0]](); } }, icon(d[3]), h('span', {}, d[1])) : h('span', { class: 'sep' }))));
}

function refreshChrome() {
  const open = !!S.project;
  const title = open ? `${S.project.name}${dirty() ? ' *' : ''} - NodeForge` : 'NodeForge';
  $('app-title').textContent = title;
  document.title = title;
  const set = (id, enabled) => { $('tb-' + id).disabled = !enabled; };
  set('save', open); set('undo', open && S.undo.length > 0); set('redo', open && S.redo.length > 0);
  set('run', open && !preview.running); set('stop', preview.running); set('restart', preview.running); set('build', open);
  $('workspace').classList.toggle('no-project', !open);
  $('status-state').textContent = preview.running ? '▶ Preview running' : open ? (dirty() ? 'Modified' : 'Saved') : 'No project';
  if (open) $('status-info').textContent = `${S.project.elements.length} elements · ${S.project.graphs.reduce((t, g) => t + g.nodes.length, 0)} nodes · ${S.project.settings.width}×${S.project.settings.height}`;
  else $('status-info').textContent = '';
}

function menus() {
  const open = () => !!S.project;
  const item = (label, run_, key, enabled = open()) => ({ label, run: run_, key, disabled: !enabled });
  menuBar($('menubar'), [
    ['File', () => [
      item('New Project...', newProjectDialog, 'Ctrl+Alt+N', true), item('Open Project...', loadCommand, 'Ctrl+O', true),
      item('Project Manager...', openManager, '', true), item('Close Project', closeProjectCommand), '-',
      item('Save', doSave, 'Ctrl+S'), item('Save As...', saveAs, 'Ctrl+Shift+S'), item('Restore Backup...', windows.backupsWindow),
      item('Open Project Folder', () => call('shell.reveal', { path: projectDir() }).catch((e) => errorBox('Open Folder', e))), '-',
      item('Exit', exit, '', true)]],
    ['Edit', () => [
      item('Undo', undo, 'Ctrl+Z', open() && S.undo.length > 0), item('Redo', redo, 'Ctrl+Y', open() && S.redo.length > 0), '-',
      item('Cut', () => editor().cut(), 'Ctrl+X'), item('Copy', () => editor().copy(), 'Ctrl+C'), item('Paste', () => editor().paste(), 'Ctrl+V'),
      item('Duplicate', () => editor().duplicate(), 'Ctrl+D'), item('Delete', () => editor().delete(), 'Del'), '-',
      item('Select All', () => editor().selectAll(), 'Ctrl+A'), item('Find Node...', () => { showTab('code'); nodeEditor.find(); }, 'Ctrl+F')]],
    ['View', () => [
      { ...item('Code Tab', () => showTab('code'), 'Ctrl+1'), checked: S.tab === 'code' }, { ...item('Window Tab', () => showTab('window'), 'Ctrl+2'), checked: S.tab === 'window' }, '-',
      { ...item('Debug Console', () => toggleConsole()), checked: open() && !consoleHidden[S.tab] }, '-',
      item('Zoom In', () => editor().zoomBy(1.2)), item('Zoom Out', () => editor().zoomBy(1 / 1.2)), item('Actual Size', () => editor().zoomReset()), item('Zoom to Fit', () => editor().zoomFit()), '-',
      { ...item('Show Designer Grid', () => setPref('showGrid', !S.prefs.showGrid), '', true), checked: S.prefs.showGrid },
      { ...item('Snap Elements to Grid', () => setPref('gridSnap', !S.prefs.gridSnap), '', true), checked: S.prefs.gridSnap },
      { ...item('Snap Nodes to Grid', () => setPref('nodeSnap', !S.prefs.nodeSnap), '', true), checked: S.prefs.nodeSnap }, '-',
      ...Object.entries(windows.THEMES).map(([k, label]) => ({ label: 'Theme: ' + label, checked: S.prefs.theme === k, run: () => setPref('theme', k) }))]],
    ['Project', () => [
      item('Project Settings...', windows.projectSettings), item('New Variable...', () => { showTab('code'); variableDialog(); }), item('Asset Manager...', assetManager),
      item('Validate Project', validateCommand), '-',
      item('Run Preview', run, 'F5', open() && !preview.running), item('Stop Preview', stop, 'Shift+F5', preview.running), item('Restart Preview', run, 'Ctrl+F5', preview.running)]],
    ['Build', () => [item('Build EXE...', buildWindow, 'F7'),
      item('Open Output Folder', () => call('shell.reveal', { path: S.project.build.outDir || S.prefs.buildDir || projectDir() + S.info.sep + 'Build', kind: 'folder' }).catch((e) => errorBox('Open Folder', e)))]],
    ['Help', () => [item('How to Use NodeForge', windows.help, 'F1', true), item('Keyboard Shortcuts', windows.shortcuts, '', true), '-', item('About NodeForge', windows.about, '', true)]],
  ]);
}

function shortcuts() {
  addEventListener('keydown', (e) => {
    if (document.querySelector('.splash')) return e.preventDefault();
    const key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    const typing = e.target.closest?.('input:not([type=checkbox]):not([type=radio]):not([type=range]),textarea,select,.search-popup');
    const take = (fn) => { e.preventDefault(); fn(); };
    // Never let the browser reload the editor or open its own dialogs.
    if (['f5', 'f7', 'f1', 'f3'].includes(key) || (ctrl && ['s', 'o', 'p', 'r', 'f', 'g'].includes(key))) e.preventDefault();
    if (dialogOpen()) return;
    if (ctrl && key === 's') return take(() => (e.shiftKey ? saveAs() : doSave()));
    if (ctrl && key === 'o') return take(loadCommand);
    if (ctrl && key === 'n') return take(newProjectDialog);
    if (key === 'f1') return take(windows.help);
    if (!S.project) return;
    if (key === 'f5') return take(() => (e.shiftKey ? stop() : run()));
    if (key === 'f7') return take(buildWindow);
    if (ctrl && key === 'f') return take(() => { showTab('code'); nodeEditor.find(); });
    if (ctrl && key === '1') return take(() => showTab('code'));
    if (ctrl && key === '2') return take(() => showTab('window'));
    if (typing) return;
    if (ctrl && key === 'z') return take(() => (e.shiftKey ? redo() : undo()));
    if (ctrl && key === 'y') return take(redo);
    if (ctrl && key === 'c') { if (String(getSelection())) return; return take(() => editor().copy()); }
    if (ctrl && key === 'x') return take(() => editor().cut());
    if (ctrl && key === 'v') return take(() => editor().paste());
    if (ctrl && key === 'd') return take(() => editor().duplicate());
    if (ctrl && key === 'a') return take(() => editor().selectAll());
    if (key === 'delete' || key === 'backspace') return take(() => editor().delete());
    if (e.target.closest?.('.lib-item,.menu-title')) return;
    if (editor().keydown(e)) e.preventDefault();
  });
}

function splitters() {
  for (const el of document.querySelectorAll('.splitter')) {
    el.addEventListener('pointerdown', (e) => {
      const target = $(el.dataset.target), vertical = el.dataset.axis === 'y', sign = Number(el.dataset.sign);
      const start = vertical ? target.offsetHeight : target.offsetWidth;
      const move = (ev) => {
        const d = (vertical ? ev.clientY - e.clientY : ev.clientX - e.clientX) * sign;
        target.style[vertical ? 'height' : 'width'] = Math.min(vertical ? innerHeight - 220 : innerWidth / 2.5, Math.max(vertical ? 60 : 130, start + d)) + 'px';
      };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); emit('tab'); };
      addEventListener('pointermove', move); addEventListener('pointerup', up);
      e.preventDefault();
    });
  }
}

/** The editor window's own title bar buttons drive the real Windows window. */
async function windowButtons() {
  const marker = 'nfwin-' + Math.random().toString(36).slice(2, 10);
  document.title = marker;
  await new Promise((r) => setTimeout(r, 150));
  const native = !!(await call('win.attach', { marker }).catch(() => null))?.native;
  document.title = 'NodeForge';
  let max = true;
  $('win-min').hidden = $('win-max').hidden = !native;
  $('win-min').onclick = () => call('win.cmd', { cmd: 'minimize' });
  $('win-max').onclick = () => { max = !max; call('win.cmd', { cmd: max ? 'maximize' : 'restore' }); };
  $('win-close').onclick = exit;
}

async function splash(steps, show) {
  const fill = $('splash-fill'), text = $('splash-text'), box = $('splash');
  if (!show) box.hidden = true;
  const log_ = $('splash-log');
  for (let i = 0; i < steps.length; i++) {
    const [message, work] = steps[i];
    text.textContent = message;
    const line = h('div', {}, message);
    log_.append(line);
    log_.scrollTop = log_.scrollHeight;
    const started = performance.now();
    const result = await work();
    line.textContent = `${message} ${result || 'OK'}`;
    fill.style.width = `calc((100% - 4px) * ${(i + 1) / steps.length})`;
    if (show) await new Promise((r) => setTimeout(r, Math.max(0, 330 - (performance.now() - started))));
  }
  text.textContent = 'Ready.';
  if (show) await new Promise((r) => setTimeout(r, 250));
  box.classList.add('done');
  await new Promise((r) => setTimeout(r, show ? 400 : 0));
  box.remove();
}

async function main() {
  toolbar();
  initConsole($('console-dock'), (g, n) => nodeEditor.goto(g, n), () => toggleConsole(true));
  const early = await call('settings.get').catch(() => null);
  if (early) { S.prefs = early; windows.applyTheme(early.theme); }
  await splash([
    ['Loading settings...', async () => { S.prefs = await call('settings.get'); windows.applyTheme(S.prefs.theme); }],
    ['Connecting to the NodeForge host...', async () => { S.info = await call('editor.info'); return S.info.os; }],
    ['Registering node library...', async () => `${NODES.size} nodes in ${CATEGORIES.length} categories`],
    ['Loading UI element library...', async () => `${ELEMENT_ORDER.length} elements`],
    ['Starting window designer and node editor...', async () => { designer.init(); nodeEditor.init(); menus(); shortcuts(); splitters(); }],
    ['Checking the EXE build runtime...', async () => (S.info.runtimeSize > 1000000 ? `${(S.info.runtimeSize / 1048576).toFixed(1)} MB` : 'NOT FOUND')],
    ['Reading recent projects...', async () => `${S.prefs.recent.length} found`],
  ], !early || early.showSplash !== false);

  on((what, detail) => {
    if (what === 'status') $('status-text').textContent = detail;
    if (what === 'showTab') showTab(detail);
    if (what === 'showElement') { showTab('window'); select([detail]); }
    if (what === 'project') { consoleHidden = { window: true, code: false }; if (S.project) showTab(S.tab); }
    if (['project', 'change', 'saved', 'running'].includes(what)) refreshChrome();
  });
  for (const t of ['code', 'window']) $('tab-' + t).onclick = () => showTab(t);
  $('add-variable').onclick = () => variableDialog();
  refreshChrome();
  await windowButtons();

  listen((type, data) => {
    if (type === 'build') onBuildEvent(data);
    else onHostEvent(type, data);
  }, (up) => {
    if (!up && !exiting) status('Lost the connection to the NodeForge host. Retrying...');
  });

  // Autosave timer; the interval can change at any time.
  let last = Date.now();
  setInterval(() => {
    const every = S.prefs.autosaveSeconds * 1000;
    if (every > 0 && Date.now() - last >= every) { last = Date.now(); autosave().catch((e) => log('warn', 'Autosave failed: ' + e.message)); }
  }, 1000);

  addEventListener('beforeunload', (e) => {
    if (exiting || !dirty()) return;
    // Keep a recovery copy in case the window closes anyway.
    autosave().catch(() => {});
    e.preventDefault();
    e.returnValue = '';
  });
  addEventListener('contextmenu', (e) => { if (!e.target.closest('input,textarea')) e.preventDefault(); });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => e.preventDefault());

  if (S.info.browserProblem) log('warn', S.info.browserProblem);
  log('log', `NodeForge ${S.info.version} ready.`);
  const startFile = S.info.open || (S.prefs.reopenLastProject && S.prefs.recent[0]?.exists ? S.prefs.recent[0].path : '');
  if (!startFile || !(await openProject(startFile))) openManager();
}

addEventListener('error', (e) => log('error', 'Editor exception: ' + e.message));
addEventListener('unhandledrejection', (e) => log('error', 'Editor exception: ' + (e.reason?.message || e.reason)));
main().catch((e) => {
  console.error(e);
  document.getElementById('splash-text')?.replaceChildren('Start-up failed: ' + e.message);
});

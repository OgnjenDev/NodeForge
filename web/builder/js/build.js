// The Build window: options, validation, progress and the finished executable.
import { call } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { openWindow, errorBox } from '/shared/dialogs.js';
import { S, commit, issues, log, status, serialize, refreshAssets } from './store.js';
import { editorFor } from './editors.js';
import { pickPath, FILTERS } from './assets.js';
import { showIssues } from './run.js';

let progress = null; // set while the window is open

export function onBuildEvent(d) {
  log(d.percent < 0 ? 'error' : 'log', d.message, { source: 'build' });
  progress?.(d);
}

const join = (...parts) => parts.join(S.info.sep);
export const projectDir = () => S.path.slice(0, Math.max(S.path.lastIndexOf('/'), S.path.lastIndexOf('\\')));

export async function buildWindow() {
  if (!S.project) return;
  await refreshAssets();
  const s = S.project.settings, b = S.project.build;
  const values = {
    appName: s.appName, exeName: b.exeName || s.appName, outDir: b.outDir || S.prefs.buildDir || join(projectDir(), 'Build'),
    icon: b.icon ?? s.icon ?? '', windowTitle: s.windowTitle, width: s.width, height: s.height, fullscreen: s.fullscreen,
    mode: b.mode === 'debug' ? 'debug' : 'release', console: !!b.console,
  };
  const text = (key, attrs = {}) => h('input', { class: 'r-field', id: 'build-' + key, value: values[key], spellcheck: false, oninput: (e) => { values[key] = attrs.number ? Number(e.target.value) : e.target.value; } });
  const outDir = text('outDir');
  const iconBox = text('icon', {});
  iconBox.placeholder = '(default NodeForge icon)';
  const browseDir = h('button', { type: 'button', class: 'r-btn', onclick: async () => { const p = await pickPath({ kind: 'folder', title: 'Output Directory', start: values.outDir }); if (p) outDir.value = values.outDir = p; } }, 'Browse...');
  const browseIcon = h('button', { type: 'button', class: 'r-btn', onclick: async () => { const p = await pickPath({ kind: 'open', title: 'Application Icon', filter: FILTERS.Icons }); if (p) iconBox.value = values.icon = p; } }, 'Browse...');
  const radio = (group, value, label, checked, fn) => h('label', {}, h('input', { type: 'radio', name: group, value, checked, onchange: fn }), label);
  const bar = h('div', { class: 'el-progress build-bar' }, h('div'));
  const state = h('div', { class: 'build-state', id: 'build-state' }, 'Ready to build.');
  const output = h('div', { class: 'r-field build-log', id: 'build-log' });
  const say = (m, cls = '') => { output.append(h('div', { class: cls }, m)); output.scrollTop = output.scrollHeight; };
  const setBar = (pc, failed) => {
    bar.firstChild.style.width = `calc((100% - 4px) * ${Math.max(0, pc) / 100})`;
    bar.classList.toggle('failed', !!failed);
  };
  const row = (label, ...c) => [h('label', {}, label), h('div', { class: 'r-row' }, c)];
  const body = h('div', { class: 'build' },
    h('div', { class: 'form-grid' },
      ...row('Application Name', text('appName')), ...row('EXE File Name', text('exeName'), h('span', { class: 'suffix' }, '.exe')),
      ...row('Output Directory', outDir, browseDir), ...row('Application Icon', iconBox, browseIcon), ...row('Window Title', text('windowTitle')),
      ...row('Window Size', text('width', { number: true }), h('span', { class: 'suffix' }, '×'), text('height', { number: true })),
      ...row('Fullscreen', editorFor({ type: 'bool' }, values.fullscreen, (v) => { values.fullscreen = v; })),
      h('label', {}, 'Configuration'), h('div', { class: 'radios' }, radio('mode', 'release', 'Release', values.mode === 'release', () => { values.mode = 'release'; }), radio('mode', 'debug', 'Debug (Ctrl+Shift+D opens a console)', values.mode === 'debug', () => { values.mode = 'debug'; })),
      h('label', {}, 'Console Window'), h('div', { class: 'radios' }, radio('con', 'hide', 'Hide Console', !values.console, () => { values.console = false; }), radio('con', 'show', 'Show Console', values.console, () => { values.console = true; }))),
    state, bar, output);

  let result = null, busy = false;
  const enable = () => {
    win.buttons.Build.disabled = busy;
    win.buttons['Open Output Folder'].disabled = !result;
    win.buttons['Launch EXE'].disabled = !result || !/windows/i.test(S.info.os);
  };
  const build = async () => {
    if (busy) return false;
    busy = true; result = null; enable();
    output.replaceChildren(); setBar(2);
    const fail = (m) => { state.textContent = 'Build failed.'; say(m, 'error'); setBar(100, true); status('Build failed.'); };
    try {
      for (const k of ['width', 'height']) if (!Number.isInteger(values[k])) throw new Error('Window width and height must be whole numbers.');
      say('Checking the project...');
      await refreshAssets();
      const list = issues();
      const errors = list.filter((i) => i.level === 'error');
      for (const i of list) { say(`${i.level.toUpperCase()}: ${i.message}`, i.level === 'error' ? 'error' : 'warn'); log(i.level === 'error' ? 'error' : 'warn', i.message, { source: 'build', graph: i.graph, node: i.node }); }
      if (errors.length) {
        fail(`${errors.length} error(s) must be fixed before building.`);
        showIssues(errors, 'Build Errors', 'Click an error to go to it.').then(() => {});
        return false;
      }
      Object.assign(b, { exeName: values.exeName, outDir: values.outDir, mode: values.mode, console: values.console, icon: values.icon });
      commit();
      progress = (d) => { if (d.percent >= 0) { setBar(d.percent); state.textContent = d.message; say(d.message); } };
      const r = await call('build.start', { path: S.path, project: serialize(), ...values });
      // The reply can overtake the progress events, so finish the display here.
      progress = null;
      result = r;
      setBar(100);
      state.textContent = 'Build succeeded.';
      say(`\nOutput: ${r.path}\nSize: ${(r.size / 1048576).toFixed(2)} MB\nAssets included: ${r.assets}\nSHA-256: ${r.sha256}`, 'ok');
      for (const w of r.warnings || []) say('WARNING: ' + w, 'warn');
      status('Build succeeded: ' + r.path);
      if (S.prefs.revealAfterBuild) call('shell.reveal', { path: r.path }).catch((e) => say('Could not open the folder: ' + e.message, 'warn'));
    } catch (e) {
      progress = null;
      fail(e.message);
    } finally {
      busy = false;
      enable();
    }
    return false; // the window stays open
  };
  const win = openWindow({ title: 'Build EXE - NodeForge', width: 620, className: 'build-window', body, onClose: () => { progress = null; }, buttons: [
    { label: 'Build', primary: true, action: build },
    { label: 'Open Output Folder', action: async () => { try { await call('shell.reveal', { path: result.path }); } catch (e) { errorBox('Open Folder', e); } return false; } },
    { label: 'Launch EXE', action: async () => { try { await call('sys.openApp', { path: result.path, args: [] }); } catch (e) { errorBox('Launch', e); } return false; } },
    { label: 'Close', value: null },
  ] });
  enable();
}

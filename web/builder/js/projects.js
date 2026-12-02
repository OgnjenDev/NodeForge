// The Project Manager and the New, Open and Save As flows.
import { call } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { icon } from '/shared/icons.js';
import { openWindow, messageBox, confirmBox, errorBox } from '/shared/dialogs.js';
import { S, emit, log, status, blankProject, normalize, setProject, dirty, save, refreshAssets } from './store.js';
import { editorFor } from './editors.js';
import { pickPath, FILTERS } from './assets.js';

let manager = null;
export const closeManager = () => manager?.close(null);

/** Offers to save unsaved changes. Resolves false when the user cancels. */
export async function confirmDiscard() {
  document.activeElement?.blur?.();
  if (!dirty()) return true;
  const answer = await messageBox('Unsaved Changes', `Save the changes to "${S.project.name}"?`, { kind: 'warning', buttons: ['Save', "Don't Save", 'Cancel'] });
  if (answer === 'Save') {
    try { return await save(); } catch (e) { await errorBox('Save failed', e); return false; }
  }
  if (answer !== "Don't Save") return false;
  await call('project.discardRecovery', { path: S.path }).catch(() => {});
  return true;
}

async function activate(path, text, extra = {}) {
  const { project, warnings } = normalize(JSON.parse(text));
  setProject(path, project, extra);
  closeManager();
  await refreshAssets();
  S.prefs = await call('settings.get');
  for (const w of warnings) log('warn', w);
  log('log', `Opened ${path}`);
}

export async function openProject(path) {
  try {
    const r = await call('project.load', { path });
    let text = r.text, recovered = false;
    // The host now treats this file as open, even if the user declines recovery.
    if (r.recovery) {
      const message = r.damaged
        ? `The project file is damaged:\n${r.damaged}\n\nA recovery copy or backup is available. Load it?`
        : 'NodeForge found unsaved work from a previous session (it was probably closed unexpectedly).\n\nRecover it?';
      if (await confirmBox('Recovery', message, 'Recover', r.damaged ? 'Cancel' : 'Discard')) { text = r.recovery; recovered = true; }
      else if (r.damaged) { await call('project.close'); if (S.project) await reopenCurrent(); return false; }
      else await call('project.discardRecovery', { path: r.path });
    }
    await activate(r.path, text, { dirty: recovered });
    if (recovered) log('warn', 'Recovered unsaved work. Save the project to keep it.');
    return true;
  } catch (e) {
    log('error', `Could not open ${path}: ${e.message}`);
    await errorBox('Cannot Open Project', e);
    return false;
  }
}
// project.load moved the host to another file; point it back at the open one.
const reopenCurrent = () => call('project.load', { path: S.path }).catch(() => {});

export async function loadCommand() {
  if (S.project && !(await confirmDiscard())) return;
  const path = await pickPath({ kind: 'open', title: 'Load Project', filter: 'NodeForge Project (*.vproj)|*.vproj', start: S.prefs.projectDir });
  if (path) await openProject(path);
}

export async function newProjectDialog() {
  if (S.project && !(await confirmDiscard())) return;
  const v = { name: 'MyProject', dir: S.prefs.projectDir, appName: 'MyProject', title: 'MyProject', width: 640, height: 480, background: '#c0c0c0', icon: '' };
  const touched = new Set();
  const field = (key, number) => h('input', { class: 'r-field', id: 'new-' + key, value: v[key], spellcheck: false, oninput: (e) => {
    v[key] = number ? Number(e.target.value) : e.target.value;
    touched.add(key);
    if (key === 'name') for (const k of ['appName', 'title']) if (!touched.has(k)) { v[k] = v.name; w.el.querySelector('#new-' + k).value = v.name; }
  } });
  const dir = field('dir'), iconBox = field('icon');
  iconBox.placeholder = 'optional';
  const browseButton = (fn) => h('button', { type: 'button', class: 'r-btn', onclick: fn }, 'Browse...');
  const problem = h('div', { class: 'r-problem', id: 'new-problem' });
  const row = (label, ...c) => [h('label', {}, label), h('div', { class: 'r-row' }, c)];
  const body = h('div', {}, h('div', { class: 'form-grid' },
    ...row('Project Name', field('name')),
    ...row('Project Directory', dir, browseButton(async () => { const p = await pickPath({ kind: 'folder', title: 'Project Directory', start: v.dir }); if (p) dir.value = v.dir = p; })),
    ...row('Application Name', field('appName')), ...row('Window Title', field('title')),
    ...row('Window Width', field('width', true)), ...row('Window Height', field('height', true)),
    ...row('Background Color', editorFor({ type: 'color' }, v.background, (c) => { v.background = c; })),
    ...row('Application Icon', iconBox, browseButton(async () => { const p = await pickPath({ kind: 'open', title: 'Application Icon', filter: FILTERS.Icons }); if (p) iconBox.value = v.icon = p; }))),
    h('div', { class: 'hint' }, 'A folder named after the project is created inside the project directory.'), problem);
  const w = openWindow({ title: 'New Project - NodeForge', width: 520, body, buttons: [
    { label: 'Create', primary: true, action: async () => {
      document.activeElement?.blur?.();
      const fail = (m) => { problem.textContent = m; return false; };
      if (!v.name.trim() || /[<>:"/\\|?*]/.test(v.name)) return fail('Enter a project name without \\ / : * ? " < > | characters.');
      if (!v.dir.trim()) return fail('Choose a project directory.');
      if (!v.appName.trim()) return fail('Enter an application name.');
      if (!Number.isInteger(v.width) || v.width < 120 || v.width > 10000) return fail('Width must be a whole number from 120 to 10000.');
      if (!Number.isInteger(v.height) || v.height < 80 || v.height > 10000) return fail('Height must be a whole number from 80 to 10000.');
      const project = blankProject({ name: v.name.trim(), appName: v.appName.trim(), windowTitle: v.title, width: v.width, height: v.height, background: v.background });
      try {
        const r = await call('project.create', { dir: v.dir.trim(), name: v.name.trim(), project: JSON.stringify(project), icon: v.icon.trim() });
        await activate(r.path, r.text);
        status('Project created.');
        return true;
      } catch (e) { return fail(e.message); }
    } },
    { label: 'Cancel', value: null },
  ] });
}

export async function saveAs() {
  if (!S.project) return;
  const parent = await pickPath({ kind: 'folder', title: 'Save As: choose the folder for the copy', start: S.prefs.projectDir });
  if (!parent) return;
  const name = h('input', { class: 'r-field', value: S.project.name + ' Copy' });
  const problem = h('div', { class: 'r-problem' });
  openWindow({ title: 'Save Project As', width: 420, body: h('div', { class: 'r-form1' }, h('label', {}, `New project name (a folder is created in ${parent}):`), name, problem), buttons: [
    { label: 'Save', primary: true, action: async () => {
      const old = S.project.name;
      try {
        const { serialize } = await import('./store.js');
        S.project.name = name.value.trim();
        const file = await call('project.saveAs', { path: S.path, dir: parent, name: name.value.trim(), project: serialize() });
        S.path = file;
        S.snapshot = S.saved = S.autosaved = JSON.stringify((({ editor, fontFiles, ...rest }) => rest)(S.project));
        S.project.build.outDir = '';
        await refreshAssets();
        emit('saved');
        log('log', 'Saved a copy as ' + file);
        return true;
      } catch (e) { S.project.name = old; problem.textContent = e.message; return false; }
    } },
    { label: 'Cancel', value: null },
  ] });
}

export async function projectManager(actions) {
  if (manager) return;
  S.prefs = await call('settings.get');
  let chosen = S.prefs.recent.find((r) => r.exists)?.path || '';
  const list = h('div', { class: 'r-field recent-list', id: 'recent-list' });
  const draw = () => {
    list.replaceChildren(...S.prefs.recent.map((r) => h('div', { class: 'recent' + (r.path === chosen ? ' sel' : '') + (r.exists ? '' : ' missing'), dataset: { path: r.path },
      onclick: () => { chosen = r.path; draw(); }, ondblclick: () => openRecent(r.path) },
      icon('app'), h('div', {}, h('b', {}, r.name + (r.exists ? '' : ' (missing)')), h('small', {}, r.path)), h('em', {}, r.opened))));
    if (!S.prefs.recent.length) list.append(h('div', { class: 'empty' }, 'No recent projects.'));
  };
  const openRecent = async (path) => {
    if (S.project && !(await confirmDiscard())) return;
    await openProject(path);
  };
  const button = (label, ico, fn, id) => h('button', { type: 'button', class: 'r-btn pm-btn', id, onclick: fn }, icon(ico), label);
  const body = h('div', { class: 'pm' },
    h('div', { class: 'pm-banner' }, h('img', { src: '/ui/logo.png', alt: '' }), h('div', {}, h('h1', {}, 'NodeForge'), h('p', {}, 'Visual Windows Application Builder'))),
    h('div', { class: 'pm-main' },
      h('div', { class: 'pm-buttons' },
        button('New Project', 'new', newProjectDialog, 'pm-new'), button('Load Project', 'open', loadCommand, 'pm-load'),
        button('Open Project Folder', 'folder', async () => {
          const r = S.prefs.recent.find((x) => x.path === chosen && x.exists);
          const path = r ? r.path.slice(0, Math.max(r.path.lastIndexOf('/'), r.path.lastIndexOf('\\'))) : S.prefs.projectDir;
          try { await call('shell.reveal', { path, kind: 'folder' }); } catch (e) { errorBox('Open Folder', e); }
        }, 'pm-folder'),
        button('Exit', 'stop', () => actions.exit(), 'pm-exit')),
      h('div', { class: 'pm-recent' }, h('div', {}, 'Recent Projects'), list,
        h('div', { class: 'r-row' },
          h('button', { type: 'button', class: 'r-btn', onclick: () => chosen && openRecent(chosen) }, 'Open Selected'),
          h('button', { type: 'button', class: 'r-btn', onclick: async () => { if (!chosen) return; S.prefs = await call('recent.remove', { path: chosen }); chosen = ''; draw(); } }, 'Remove from List')))));
  draw();
  manager = openWindow({ title: 'Project Manager - NodeForge', width: 640, body, closable: !!S.project, className: 'pm-window', onClose: () => { manager = null; } });
}

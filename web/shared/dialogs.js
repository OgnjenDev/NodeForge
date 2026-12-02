// Retro windows drawn inside a page: dialogs, message boxes and the file dialog.
import { h } from './dom.js';
import { icon } from './icons.js';

const stack = [];
export const dialogOpen = () => stack.length > 0;

export function openWindow({ title, body, buttons = [], width = 420, height, className = '', closable = true, onClose }) {
  let done;
  const result = new Promise((r) => { done = r; });
  const previous = document.activeElement;
  const closeButton = h('button', { class: 'r-tbtn', type: 'button', title: 'Close', onclick: () => api.close(null) }, '✕');
  const bar = h('div', { class: 'r-title' }, h('span', { class: 'r-title-text' }, title), closable ? closeButton : null);
  const row = h('div', { class: 'r-buttons' });
  const win = h('div', { class: 'r-window r-dialog ' + className, role: 'dialog', 'aria-label': title, tabIndex: -1 }, bar, h('div', { class: 'r-body' }, body), buttons.length ? row : null);
  win.style.width = `min(${width}px, calc(100vw - 8px))`;
  if (height) win.style.height = `min(${height}px, calc(100vh - 8px))`;
  const layer = h('div', { class: 'r-modal' }, win);
  let closed = false;
  const api = {
    el: win, result, buttons: {},
    setTitle: (t) => { bar.firstChild.textContent = t; },
    close(value = null) {
      if (closed) return;
      closed = true;
      stack.splice(stack.indexOf(api), 1);
      layer.remove();
      previous?.focus?.();
      onClose?.(value);
      done(value);
    },
  };
  let primary = null;
  for (const b of buttons) {
    const el = h('button', { class: 'r-btn' + (b.primary ? ' primary' : ''), type: 'button', onclick: async () => {
      const value = b.action ? await b.action(api) : b.value ?? b.label;
      if (value !== false) api.close(value);
    } }, b.label);
    if (b.primary) primary = el;
    api.buttons[b.label] = el;
    row.append(el);
  }
  win.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && closable) { e.preventDefault(); api.close(null); }
    if (e.key === 'Enter' && primary && !primary.disabled && !['BUTTON', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) { e.preventDefault(); primary.click(); }
    if (e.key === 'Tab') {
      const items = [...win.querySelectorAll('button,input,select,textarea,[tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent);
      const edge = e.shiftKey ? items[0] : items.at(-1);
      if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? items.at(-1) : items[0])?.focus(); }
    }
    e.stopPropagation();
  });
  // Drag by the title bar, keeping it reachable.
  bar.addEventListener('pointerdown', (e) => {
    if (e.target !== bar && e.target !== bar.firstChild) return;
    const r = win.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    win.style.position = 'fixed'; win.style.margin = '0';
    const move = (ev) => {
      win.style.left = Math.min(innerWidth - 40, Math.max(40 - r.width, ev.clientX - dx)) + 'px';
      win.style.top = Math.min(innerHeight - 24, Math.max(0, ev.clientY - dy)) + 'px';
    };
    move(e);
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  stack.push(api);
  document.body.append(layer);
  requestAnimationFrame(() => {
    if (closed || win.contains(document.activeElement)) return;
    (win.querySelector('input:not([type=hidden]),select,textarea') || primary || win).focus();
  });
  return api;
}

export function messageBox(title, message, { kind = 'info', buttons = ['OK'] } = {}) {
  const body = h('div', { class: 'r-msg' }, icon(kind, 32), h('div', {}, message));
  return openWindow({ title, body, width: 400, buttons: buttons.map((label, i) => ({ label, primary: i === 0 })) }).result;
}
export const confirmBox = async (title, message, yes = 'Yes', no = 'No') => (await messageBox(title, message, { kind: 'question', buttons: [yes, no] })) === yes;
export const errorBox = (title, error) => messageBox(title, String(error?.message || error), { kind: 'error' });

export function promptBox(title, label, value = '', check) {
  const input = h('input', { class: 'r-field', value, spellcheck: false });
  const problem = h('div', { class: 'r-problem' });
  const w = openWindow({ title, body: h('div', { class: 'r-form1' }, h('label', {}, label), input, problem), width: 360, buttons: [
    { label: 'OK', primary: true, action: () => { const bad = check?.(input.value); if (bad) { problem.textContent = bad; return false; } return input.value; } },
    { label: 'Cancel', action: () => null },
  ] });
  requestAnimationFrame(() => input.select());
  return w.result;
}

export function toast(title, message, seconds = 4) {
  let area = document.querySelector('.r-toasts');
  if (!area) { area = h('div', { class: 'r-toasts' }); document.body.append(area); }
  const t = h('div', { class: 'r-window r-toast', role: 'status' },
    h('div', { class: 'r-title' }, h('span', { class: 'r-title-text' }, title), h('button', { class: 'r-tbtn', onclick: () => t.remove() }, '✕')),
    h('div', { class: 'r-body' }, message));
  area.append(t);
  setTimeout(() => t.remove(), Math.max(1, seconds) * 1000);
}

function parseFilter(filter) {
  const parts = String(filter || '').split('|');
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ name: parts[i], patterns: parts[i + 1].split(';') });
  return out.length ? out : [{ name: 'All files (*.*)', patterns: ['*.*'] }];
}
const matches = (name, patterns) => patterns.some((p) => p === '*.*' || p === '*' || name.toLowerCase().endsWith(p.trim().replace(/^\*/, '').toLowerCase()));

/** The built-in retro file dialog. `browse(path)` lists a folder. Resolves to a path or ''. */
export function fileDialog({ kind = 'open', title, filter, name = '', start = '', browse, mkdir }) {
  const filters = parseFilter(filter);
  const where = h('input', { class: 'r-field', spellcheck: false, 'aria-label': 'Folder' });
  const list = h('div', { class: 'r-field r-files', tabIndex: 0 });
  const file = h('input', { class: 'r-field', value: name, spellcheck: false, 'aria-label': 'File name' });
  const types = h('select', { class: 'r-field', onchange: () => draw() }, filters.map((f, i) => h('option', { value: i }, f.name)));
  const roots = h('div', { class: 'r-roots' });
  const problem = h('div', { class: 'r-problem' });
  let data = null;
  const join = (dir, n) => (dir.endsWith(data.sep) ? dir : dir + data.sep) + n;
  const go = async (path) => {
    try {
      data = await browse(path);
      where.value = data.path;
      problem.textContent = '';
      roots.replaceChildren(...data.roots.map((r) => h('button', { class: 'r-btn', type: 'button', title: r, onclick: () => go(r) }, r.length > 4 ? 'Home' : r)));
      draw();
    } catch (e) { problem.textContent = e.message; }
  };
  const draw = () => {
    if (!data) return;
    const f = filters[types.value | 0];
    list.replaceChildren(...data.entries.filter((e) => e.dir || (kind !== 'folder' && matches(e.name, f.patterns))).map((e) => {
      const row = h('div', { class: 'r-file', onclick: () => {
        for (const c of list.children) c.classList.remove('sel');
        row.classList.add('sel');
        if (!e.dir) file.value = e.name;
      }, ondblclick: () => (e.dir ? go(join(data.path, e.name)) : accept.click()) }, icon(e.dir ? 'folder' : 'doc'), h('span', {}, e.name));
      return row;
    }));
  };
  where.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); go(where.value); } });
  const label = kind === 'save' ? 'Save' : kind === 'folder' ? 'Select Folder' : 'Open';
  const choose = async () => {
    if (!data) return false;
    if (kind === 'folder') {
      const sel = list.querySelector('.sel span');
      return sel ? join(data.path, sel.textContent) : data.path;
    }
    const v = file.value.trim();
    if (!v) { problem.textContent = 'Enter a file name.'; return false; }
    const full = /^([a-z]:[\\/]|\/|\\\\)/i.test(v) ? v : join(data.path, v);
    const entry = data.entries.find((e) => e.name === v);
    if (entry?.dir) { go(full); return false; }
    if (kind === 'open' && !entry && full !== v) { problem.textContent = 'That file does not exist.'; return false; }
    if (kind === 'save' && entry && !(await confirmBox('Confirm Save', `${v} already exists. Replace it?`))) return false;
    return full;
  };
  const buttons = [{ label, primary: true, action: choose }, { label: 'Cancel', action: () => '' }];
  if (mkdir) {
    buttons.unshift({ label: 'New Folder', action: async () => {
      const n = await promptBox('New Folder', 'Folder name:', 'New Folder', (v) => (/^[^<>:"/\\|?*]+$/.test(v) ? '' : 'Invalid folder name.'));
      if (n && data) { try { await mkdir(join(data.path, n)); await go(join(data.path, n)); } catch (e) { problem.textContent = e.message; } }
      return false;
    } });
  }
  const body = h('div', { class: 'r-filedlg' },
    h('div', { class: 'r-row' }, h('button', { class: 'r-btn', type: 'button', title: 'Up one level', onclick: () => data?.parent && go(data.parent) }, '↑ Up'), where),
    roots, list,
    kind === 'folder' ? null : h('div', { class: 'r-row' }, h('span', {}, 'File name:'), file),
    kind === 'folder' ? null : h('div', { class: 'r-row' }, h('span', {}, 'Files of type:'), types), problem);
  const w = openWindow({ title: title || label, body, width: 520, height: 430, className: 'r-filewin', buttons });
  const accept = w.buttons[label];
  go(start);
  return w.result.then((v) => v || '');
}

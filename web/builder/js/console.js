// The debug console: logs, warnings, errors, node execution, build output and runtime exceptions.
import { h } from '/shared/dom.js';
import { on, status } from './store.js';

const entries = [];
const MAX = 3000;
let view, filter = 'all', showTrace = false, goto = () => {};

const visible = (e) => (e.source !== 'trace' || showTrace || filter === 'trace')
  && (filter === 'all' || (filter === 'trace' ? e.source === 'trace' : filter === 'build' ? e.source === 'build' : e.level === filter && e.source !== 'trace'));

function line(e) {
  const tag = { preview: 'RUN', build: 'BUILD', trace: 'NODE', editor: 'EDITOR' }[e.source] || 'EDITOR';
  const el = h('div', { class: `log-line ${e.level}${e.node ? ' link' : ''}`, title: e.node ? 'Click to show the node' : '' },
    h('span', { class: 'time' }, e.time), h('span', { class: 'tag' }, tag), h('span', { class: 'msg' }, (e.level === 'warn' ? 'WARNING: ' : e.level === 'error' ? 'ERROR: ' : '') + e.text));
  if (e.node) el.addEventListener('click', () => goto(e.graph, e.node));
  return el;
}

function redraw() {
  view.replaceChildren(...entries.filter(visible).slice(-800).map(line));
  view.scrollTop = view.scrollHeight;
}

export function addLog(e) {
  const entry = { level: 'log', source: 'editor', ...e, time: new Date().toTimeString().slice(0, 8) };
  entries.push(entry);
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
  if (!view || !visible(entry)) return;
  const bottom = view.scrollHeight - view.scrollTop - view.clientHeight < 30;
  view.append(line(entry));
  while (view.children.length > 800) view.firstChild.remove();
  if (bottom) view.scrollTop = view.scrollHeight;
}

export function clearConsole() { entries.length = 0; view.replaceChildren(); }

export function initConsole(box, onGoto, onHide) {
  goto = onGoto;
  view = h('div', { class: 'r-field log-view', id: 'log-view' });
  const select = h('select', { class: 'r-field', id: 'log-filter', onchange: () => { filter = select.value; redraw(); } },
    [['all', 'All messages'], ['log', 'Logs'], ['warn', 'Warnings'], ['error', 'Errors'], ['trace', 'Node execution'], ['build', 'Build output']].map(([v, t]) => h('option', { value: v }, t)));
  const trace = h('input', { type: 'checkbox', id: 'trace-check', onchange: () => { showTrace = trace.checked; redraw(); } });
  box.append(h('div', { class: 'panel-title' }, h('span', {}, 'Debug Console'), select, h('label', {}, trace, 'Show node execution'),
    h('span', { class: 'grow' }),
    h('button', { type: 'button', class: 'r-btn mini', onclick: async () => {
      const text = entries.filter(visible).map((e) => `${e.time} ${e.level.toUpperCase()} ${e.text}`).join('\n');
      try { await navigator.clipboard.writeText(text); status('Console copied.'); } catch { status('The browser blocked clipboard access.'); }
    } }, 'Copy'),
    h('button', { type: 'button', class: 'r-btn mini', onclick: clearConsole }, 'Clear'),
    h('button', { type: 'button', class: 'r-tbtn', title: 'Hide console', onclick: onHide }, '✕')), view);
  on((what, detail) => { if (what === 'log') addLog(detail); });
}

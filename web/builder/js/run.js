// Preview (Run / Stop / Restart) and project validation.
import { call } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { openWindow, errorBox } from '/shared/dialogs.js';
import { icon } from '/shared/icons.js';
import { NODES } from '/shared/nodes/index.js';
import { S, emit, issues, log, status, graph, serialize, refreshAssets } from './store.js';
import { nodeEditor } from './nodeeditor.js';

export const preview = { gen: 0, running: false, url: '' };
const early = []; // events that arrive before preview.start has returned

function setRunning(v) { preview.running = v; emit('running'); }

export function goToIssue(i) {
  if (i.node) nodeEditor.goto(i.graph, i.node);
  else if (i.element) emit('showElement', i.element);
}

export function showIssues(list, title, message, action) {
  const body = h('div', {}, h('p', {}, message), h('div', { class: 'r-field issue-list' }, list.map((i) => h('div', { class: 'issue', onclick: () => { w.close(null); goToIssue(i); } }, icon(i.level === 'error' ? 'error' : 'warning'), h('span', {}, i.message)))));
  const w = openWindow({ title, width: 560, body, buttons: [...(action ? [{ label: action, value: action }] : []), { label: 'Close', primary: true, value: null }] });
  return w.result;
}

export async function validateCommand() {
  await refreshAssets();
  const list = issues();
  if (!list.length) { log('log', 'Validation passed: no problems found.', { source: 'editor' }); status('No problems found.'); return openWindow({ title: 'Validate Project', width: 340, body: h('div', { class: 'r-msg' }, icon('info', 32), h('div', {}, 'No problems found.')), buttons: [{ label: 'OK', primary: true }] }).result; }
  for (const i of list) log(i.level === 'error' ? 'error' : 'warn', i.message, { source: 'editor', graph: i.graph, node: i.node });
  return showIssues(list, 'Validate Project', `${list.filter((i) => i.level === 'error').length} error(s), ${list.filter((i) => i.level !== 'error').length} warning(s). Click one to go to it.`);
}

export async function run() {
  if (!S.project) return;
  document.activeElement?.blur?.();
  try {
    await refreshAssets();
    const list = issues();
    const errors = list.filter((i) => i.level === 'error');
    if (errors.length) {
      for (const i of errors) log('error', i.message, { source: 'editor', graph: i.graph, node: i.node });
      return showIssues(errors, 'Cannot Run', 'Fix these errors before running the preview:');
    }
    for (const i of list) log('warn', i.message, { source: 'editor', graph: i.graph, node: i.node });
    nodeEditor.clearHighlights();
    status('Starting preview...');
    early.length = 0;
    preview.gen = -1;
    const r = await call('preview.start', { path: S.path, project: serialize() });
    preview.gen = r.gen;
    preview.url = r.url;
    setRunning(true);
    log('log', 'Preview started.', { source: 'preview' });
    status('Preview is running.');
    for (const [type, data] of early.splice(0)) onHostEvent(type, data);
  } catch (e) {
    preview.gen = 0;
    log('error', 'Preview failed: ' + e.message, { source: 'preview' });
    errorBox('Preview', e);
  }
}

export async function stop() {
  preview.gen = 0;
  setRunning(false);
  try { await call('preview.stop'); } catch (e) { log('error', e.message); }
  log('log', 'Preview stopped.', { source: 'preview' });
  status('Preview stopped.');
}

export function onHostEvent(type, data) {
  const gen = typeof data === 'number' ? data : data?.gen;
  if (preview.gen === -1) { early.push([type, data]); return; }
  if (gen !== preview.gen) return; // from an earlier preview
  if (type === 'previewRestart') return run();
  if (type === 'previewStopped') {
    preview.gen = 0;
    setRunning(false);
    if (data.error) log('error', 'Preview window: ' + data.error, { source: 'preview' });
    log('log', 'Preview window closed.', { source: 'preview' });
    status('Preview closed.');
    return;
  }
  for (const e of data.events) {
    if (e.kind === 'log') {
      log(e.level, e.text, { source: 'preview', graph: e.graph, node: e.node });
      if (e.level === 'error') status('Runtime error: see the debug console on the Code tab.');
    } else if (e.kind === 'trace') {
      nodeEditor.flash(e.graph, e.node, e.type);
      if (e.type === 'exec') {
        const n = graph(e.graph)?.nodes.find((x) => x.id === e.node);
        if (n) log('log', `Executed "${NODES.get(n.type)?.title}" (${n.id}) in ${graph(e.graph).name}`, { source: 'trace', graph: e.graph, node: e.node });
      }
    }
  }
}

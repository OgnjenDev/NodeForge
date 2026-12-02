// File system, console, keyboard, mouse, clipboard, timer and system nodes.
import { category, action, pure, event, S, I, F, B, KEY, CHOICE, OUT, pin } from '../catalog.js';
import { normalizeCombo } from '../keys.js';

const THEN = { name: 'then', type: 'exec', label: '' };
const FAIL = { execOut: [THEN, OUT('failed')] };
const status = [B('success'), S('error')];

category('file', 'File System', '#7c5c00', 'folder');
/** Runs a file operation. Errors are reported on the pins and in the console, never thrown. */
async function attempt(c, what, op, blank = {}) {
  try {
    return { ...blank, ...(await op()), success: true, error: '' };
  } catch (e) {
    c.rt.console.log('error', `${what}: ${e.message}`);
    c.next = c.isConnected('failed') ? 'failed' : 'then';
    return { ...blank, success: false, error: e.message };
  }
}
const FILTER = S('filter', 'All files (*.*)|*.*');
for (const [kind, name, extra] of [['open', 'Open File Dialog', [FILTER]], ['save', 'Save File Dialog', [FILTER, S('defaultName', 'untitled.txt')]], ['folder', 'Open Folder Dialog', []]]) {
  action('file', 'file.' + kind + 'Dialog', name, [S('title', name.replace(' Dialog', '')), ...extra], [S('path'), B('selected')], async (c, a) => {
    const path = await c.rt.ui.fileDialog(kind, a.title, a.filter, a.defaultName);
    if (!path) c.next = c.isConnected('canceled') ? 'canceled' : 'then';
    return { path, selected: !!path };
  }, { execOut: [THEN, OUT('canceled')] });
}
const PATH = S('path', '', { required: true });
action('file', 'file.read', 'Read File', [PATH], [S('content'), ...status], (c, a) => attempt(c, 'Read File', async () => ({ content: await c.rt.bridge('fs.read', { path: a.path }) }), { content: '' }), FAIL);
for (const [type, name, method, inputs] of [['file.write', 'Write File', 'fs.write', [PATH, S('content')]], ['file.append', 'Append File', 'fs.append', [PATH, S('content')]],
  ['file.delete', 'Delete File', 'fs.delete', [PATH]], ['file.createFolder', 'Create Folder', 'fs.mkdir', [PATH]]]) {
  action('file', type, name, inputs, status, (c, a) => attempt(c, name, async () => { await c.rt.bridge(method, { path: a.path, content: a.content }); }), FAIL);
}
pure('file', 'file.exists', 'File Exists', [PATH], [B('exists')], (c, a) => c.rt.bridge('fs.exists', { path: a.path }));
const base = (p) => p.split(/[\\/]/).pop();
pure('file', 'file.name', 'Get File Name', [PATH, B('withExtension', true)], [S('name')], (c, a) => {
  const n = base(a.path), dot = n.lastIndexOf('.');
  return a.withExtension || dot <= 0 ? n : n.slice(0, dot);
});
pure('file', 'file.extension', 'Get File Extension', [PATH], [S('extension')], (c, a) => { const n = base(a.path), dot = n.lastIndexOf('.'); return dot > 0 ? n.slice(dot) : ''; });
pure('file', 'file.path', 'Get File Path', [PATH], [S('fullPath'), S('directory')], async (c, a) => {
  const full = await c.rt.bridge('fs.abs', { path: a.path });
  const cut = Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\'));
  return { fullPath: full, directory: full.slice(0, cut < 3 ? cut + 1 : cut) };
});

category('console', 'Console & Debug', '#37474f', 'console');
for (const [type, name, level] of [['console.message', 'Print Message', 'log'], ['console.warning', 'Print Warning', 'warn'], ['console.error', 'Print Error', 'error']]) {
  action('console', type, name, [S('text', name.replace('Print ', ''))], [], (c, a) => c.rt.console.log(level, a.text));
}
const two = (n) => String(n).padStart(2, '0');
pure('console', 'console.time', 'Get Current Time', [], [S('time'), I('hours'), I('minutes'), I('seconds')], () => {
  const d = new Date();
  return { time: `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`, hours: d.getHours(), minutes: d.getMinutes(), seconds: d.getSeconds() };
});
pure('console', 'console.date', 'Get Current Date', [], [S('date'), I('year'), I('month'), I('day')], () => {
  const d = new Date();
  return { date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
});
action('console', 'console.show', 'Show Debug Console', [], [], (c) => c.rt.console.visible(true));
action('console', 'console.hide', 'Hide Debug Console', [], [], (c) => c.rt.console.visible(false));
action('console', 'console.clear', 'Clear Debug Console', [], [], (c) => c.rt.console.clear());

category('keyboard', 'Keyboard', '#455a64', 'keyboard');
const anyKey = () => KEY({ label: 'Key (empty = any)' });
event('keyboard', 'key.onPress', 'On Key Press', 'keydown', [anyKey()], [S('key')]);
event('keyboard', 'key.onRelease', 'On Key Release', 'keyup', [anyKey()], [S('key')]);
pure('keyboard', 'key.isDown', 'Is Key Down', [KEY({ required: true })], [B('down')], (c, a) => c.rt.input.isDown(normalizeCombo(a.key)));
pure('keyboard', 'key.pressed', 'Get Pressed Key', [], [S('key')], (c) => c.rt.input.lastKey());

category('mouse', 'Mouse', '#5d4037', 'mouse');
const xy = [I('x'), I('y')];
event('mouse', 'mouse.onClick', 'On Mouse Click', 'mouseclick', [], xy);
event('mouse', 'mouse.onRightClick', 'On Mouse Right Click', 'mouserightclick', [], xy);
event('mouse', 'mouse.onMove', 'On Mouse Move', 'mousemove', [], xy, { coalesce: true });
event('mouse', 'mouse.onScroll', 'On Mouse Scroll', 'wheel', [], [I('delta'), S('direction'), ...xy]);
pure('mouse', 'mouse.position', 'Get Mouse Position', [], xy, (c) => c.rt.input.mouse());
export const CURSORS = ['default', 'pointer', 'text', 'wait', 'crosshair', 'move', 'help', 'not-allowed', 'ew-resize', 'ns-resize', 'progress'];
action('mouse', 'mouse.setCursor', 'Set Cursor', [CHOICE('cursor', CURSORS)], [], (c, a) => c.rt.input.setCursor(a.cursor));
action('mouse', 'mouse.showCursor', 'Show Cursor', [], [], (c) => c.rt.input.showCursor(true));
action('mouse', 'mouse.hideCursor', 'Hide Cursor', [], [], (c) => c.rt.input.showCursor(false));

category('clipboard', 'Clipboard', '#00838f', 'clipboard');
action('clipboard', 'clipboard.copy', 'Copy To Clipboard', [S('text')], [], async (c, a) => { await c.rt.bridge('clip.write', { content: a.text }); });
action('clipboard', 'clipboard.paste', 'Paste From Clipboard', [], [S('text')], (c) => c.rt.bridge('clip.read', {}));
action('clipboard', 'clipboard.clear', 'Clear Clipboard', [], [], async (c) => { await c.rt.bridge('clip.write', { content: '' }); });

category('timer', 'Timers', '#ad1457', 'timer');
const TNAME = (x) => S('name', 'Timer1', { label: 'Timer Name', required: true, ...x });
action('timer', 'timer.start', 'Start Timer', [TNAME(), F('seconds', 1, { label: 'Duration (seconds)' }), B('repeat', true)], [], (c, a) => c.timers.start(a.name, a.seconds, a.repeat));
action('timer', 'timer.stop', 'Stop Timer', [TNAME()], [], (c, a) => c.timers.stop(a.name));
event('timer', 'timer.onTimer', 'On Timer', 'timer', [TNAME()], [I('count')]);
action('timer', 'timer.reset', 'Reset Timer', [TNAME()], [], (c, a) => c.timers.reset(a.name));

category('system', 'System', '#283593', 'system');
const sys = async (c) => c.rt.bridge('sys.info', {});
for (const [type, name, out, pick] of [['system.os', 'Get Operating System', 'os', (i) => i.os], ['system.computer', 'Get Computer Name', 'computer', (i) => i.computer],
  ['system.user', 'Get User Name', 'user', (i) => i.user], ['system.appDir', 'Get Current Application Directory', 'directory', (i) => i.appDir],
  ['system.appPath', 'Get Application Path', 'path', (i) => i.appPath]]) {
  pure('system', type, name, [], [S(out)], async (c) => pick(await sys(c)));
}
pure('system', 'system.screen', 'Get Screen Resolution', [], [I('width'), I('height')], async (c) => {
  const i = await sys(c);
  return i.screenW ? { width: i.screenW, height: i.screenH } : c.rt.win.screenSize();
});
action('system', 'system.openURL', 'Open URL', [S('url', 'https://example.com', { required: true, label: 'URL' })], status,
  (c, a) => attempt(c, 'Open URL', async () => { await c.rt.bridge('sys.openURL', { path: a.url }); }), FAIL);
action('system', 'system.openApp', 'Open Application', [S('path', 'notepad.exe', { required: true, label: 'Program' }), S('arguments', '', { label: 'Arguments (one per line)' })], status,
  (c, a) => attempt(c, 'Open Application', async () => { await c.rt.bridge('sys.openApp', { path: a.path, args: a.arguments.split('\n').filter((s) => s !== '') }); }), FAIL);
action('system', 'system.restart', 'Restart Application', [], [], (c) => c.rt.restart(), { execOut: [] });
action('system', 'system.messageBox', 'Show Message Box', [S('title', 'Message'), S('message', 'Hello!')], [], async (c, a) => { await c.rt.ui.messageBox(a.title, a.message); });
action('system', 'system.confirm', 'Show Confirmation Dialog', [S('title', 'Confirm'), S('message', 'Are you sure?')], [B('result')], async (c, a) => {
  const yes = await c.rt.ui.confirm(a.title, a.message);
  const branch = yes ? 'yes' : 'no';
  c.next = c.isConnected(branch) ? branch : 'then';
  return yes;
}, { execOut: [THEN, OUT('yes'), OUT('no')] });
action('system', 'system.notify', 'Show Notification', [S('title', 'Notification'), S('message'), F('seconds', 4)], [], (c, a) => c.rt.ui.notify(a.title, a.message, a.seconds));

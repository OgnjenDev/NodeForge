// Runs one user application: draws its window, runs its node logic and connects
// both to the native host. Used unchanged by the preview and by exported EXEs.
import { call, listen, assetURL } from '/shared/rpc.js';
import { h } from '/shared/dom.js';
import { Engine } from '/shared/engine.js';
import '/shared/nodes/index.js';
import { ElementManager, webURL } from '/shared/elements.js';
import { comboOf, keyName } from '/shared/keys.js';
import { loadProjectFonts } from '/shared/fonts.js';
import * as dialogs from '/shared/dialogs.js';

const client = document.getElementById('client');
const consoleBox = document.getElementById('console');
let engine = null, elements = null, info = null, quitting = false;

// ---------- messages to the host (preview console and node highlighting) ----------
let queue = [], timer = 0;
const traced = new Map();
function post(event) {
  if (!info || (!info.preview && event.kind !== 'log')) return;
  queue.push(event);
  if (queue.length > 400) queue.splice(0, queue.length - 400);
  if (!timer) timer = setTimeout(flush, 80);
}
function flush(keepalive = false) {
  clearTimeout(timer); timer = 0;
  if (!queue.length) return Promise.resolve();
  const events = queue; queue = [];
  const jobs = [];
  if (info.preview) jobs.push(call('app.events', { events }, { keepalive }));
  else {
    const logs = events.filter((e) => e.kind === 'log');
    if (info.console) jobs.push(call('app.log', { lines: logs.map((e) => `[${e.level.toUpperCase()}] ${e.text}`) }, { keepalive }));
    if (logs.some((e) => e.level === 'error')) jobs.push(call('app.events', { events: logs.filter((e) => e.level === 'error') }, { keepalive }));
  }
  return Promise.allSettled(jobs);
}

// ---------- debug console ----------
const logView = h('div', { class: 'log' });
consoleBox.append(h('div', { class: 'r-title' }, h('span', { class: 'r-title-text' }, 'Debug Console'),
  h('button', { class: 'r-tbtn', title: 'Clear', onclick: () => logView.replaceChildren() }, '⌫'),
  h('button', { class: 'r-tbtn', title: 'Close', onclick: () => { consoleBox.hidden = true; } }, '✕')), logView);
const debugConsole = {
  log(level, text, where = {}) {
    const line = h('div', { class: level }, `${new Date().toTimeString().slice(0, 8)}  ${level === 'log' ? '' : level.toUpperCase() + ': '}${text}`);
    logView.append(line);
    while (logView.children.length > 500) logView.firstChild.remove();
    logView.scrollTop = logView.scrollHeight;
    (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(text);
    post({ kind: 'log', level, text: String(text).slice(0, 4000), graph: where.graph, node: where.node });
  },
  visible(on) { consoleBox.hidden = !on; },
  clear() { logView.replaceChildren(); post({ kind: 'clear' }); },
};

// ---------- native host ----------
let isNative = false;
const warned = new Set();
const px = (v) => Math.round(v * devicePixelRatio);
async function windowCommand(cmd, args = {}, quiet = false) {
  if (isNative) {
    const r = await call('win.cmd', { cmd, w: px(innerWidth), h: px(innerHeight), ...args });
    return r?.value;
  }
  if (!quiet && !warned.has(cmd)) {
    warned.add(cmd);
    debugConsole.log('warn', `The window command "${cmd}" needs the Windows runtime and has no effect here.`);
  }
  return undefined;
}

async function bridge(name, args) {
  if (engine?.closing) { // the page is going away: send and do not wait
    call(name, args, { keepalive: true }).catch(() => {});
    return null;
  }
  return call(name, args);
}

const state = { fullscreen: false, resizable: true, width: 0, height: 0 };
const win = {
  setTitle(t) { document.title = t; },
  getTitle: () => document.title,
  async setSize(w, h_) {
    state.width = Math.min(10000, Math.max(120, w | 0)); state.height = Math.min(10000, Math.max(80, h_ | 0));
    if (isNative) await windowCommand('clientSize', { x: px(state.width), y: px(state.height) });
    else {
      const before = [innerWidth, innerHeight];
      window.resizeTo(state.width + outerWidth - innerWidth, state.height + outerHeight - innerHeight);
      if (before[0] === innerWidth && before[1] === innerHeight && (state.width !== innerWidth || state.height !== innerHeight)) await windowCommand('clientSize');
    }
    await new Promise((r) => setTimeout(r, 60));
  },
  getSize: () => ({ width: innerWidth, height: innerHeight }),
  async setPosition(x, y) {
    if (isNative) await windowCommand('position', { x: px(x), y: px(y) });
    else window.moveTo(x, y);
  },
  async getPosition() {
    const p = isNative ? await windowCommand('getPosition') : null;
    return p ? { x: Math.round(p.x / devicePixelRatio), y: Math.round(p.y / devicePixelRatio) } : { x: window.screenX, y: window.screenY };
  },
  screenSize: () => ({ width: px(screen.width), height: px(screen.height) }),
  async setFullscreen(on) {
    state.fullscreen = on;
    if (isNative) await windowCommand('fullscreen', { on });
    else if (on) await document.documentElement.requestFullscreen?.().catch(() => windowCommand('fullscreen'));
    else if (document.fullscreenElement) await document.exitFullscreen();
  },
  command: (cmd) => windowCommand(cmd),
  setBackground(color) { client.style.background = color; },
  async setOpacity(value) {
    if (isNative) await windowCommand('opacity', { value });
    else client.style.opacity = value;
  },
  setTopmost: (on) => windowCommand('topmost', { on }),
  setBorder: (on) => windowCommand('border', { on }),
  async setResizable(on) { state.resizable = on; state.width ||= innerWidth; state.height ||= innerHeight; await windowCommand('resizable', { on }); },
  async setIcon(path) {
    const link = document.getElementById('favicon');
    await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = resolve;
      img.onerror = () => reject(new Error(`cannot load the icon "${path}"`));
      img.src = assetURL(path);
    });
    link.href = assetURL(path);
    if (isNative) await windowCommand('icon', { path });
  },
  async close() {
    if (quitting) return;
    quitting = true;
    await engine.close();
    await flush();
    await call('app.quit').catch(() => {});
    window.close();
    setTimeout(() => showFatal('Application closed', 'You can now close this window.'), 800);
  },
};

// ---------- input state ----------
const down = new Set();
let lastKey = '', mouse = { x: 0, y: 0 }, cursor = 'default', cursorVisible = true;
const applyCursor = () => {
  let style = document.getElementById('nf-cursor');
  if (!style) { style = h('style', { id: 'nf-cursor' }); document.head.append(style); }
  const c = cursorVisible ? cursor : 'none';
  style.textContent = c === 'default' ? '' : `*{cursor:${c}!important}`;
};
const input = {
  isDown: (combo) => combo.split('+').every((k) => down.has(k)),
  lastKey: () => lastKey,
  mouse: () => ({ ...mouse }),
  setCursor(c) { cursor = c; applyCursor(); },
  showCursor(on) { cursorVisible = on; applyCursor(); },
};

function wireInput() {
  addEventListener('keydown', (e) => {
    if (dialogs.dialogOpen()) return;
    const key = keyName(e), combo = comboOf(e);
    if ((info.debug && combo === 'Ctrl+Shift+D')) { consoleBox.hidden = !consoleBox.hidden; e.preventDefault(); return; }
    down.add(key);
    lastKey = combo;
    // If the application handles this shortcut, keep the browser from acting on it too.
    if ((e.ctrlKey || e.altKey || /^F\d+$/.test(key)) && handles('keydown', combo)) e.preventDefault();
    if (!e.repeat) engine.emit('keydown', { key: combo, value: combo });
  }, true);
  addEventListener('keyup', (e) => {
    const key = keyName(e), combo = comboOf(e);
    down.delete(key);
    if (!dialogs.dialogOpen()) engine.emit('keyup', { key: combo, value: combo });
  }, true);
  addEventListener('blur', () => down.clear());
  const at = (e) => ({ x: Math.round(e.clientX), y: Math.round(e.clientY) });
  const inApp = (e) => !dialogs.dialogOpen() && !consoleBox.contains(e.target);
  addEventListener('pointermove', (e) => { mouse = at(e); if (inApp(e)) engine.emit('mousemove', mouse); });
  addEventListener('click', (e) => { if (inApp(e) && e.detail > 0) { mouse = at(e); engine.emit('mouseclick', mouse); } }, true);
  addEventListener('contextmenu', (e) => {
    if (!e.target.closest('input,textarea')) e.preventDefault();
    if (inApp(e)) { mouse = at(e); engine.emit('mouserightclick', mouse); }
  }, true);
  addEventListener('wheel', (e) => {
    if (inApp(e)) engine.emit('wheel', { ...at(e), delta: Math.round(e.deltaY), direction: e.deltaY < 0 ? 'up' : 'down' });
  }, { passive: true });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => e.preventDefault());
  let resizeTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (isNative && !state.resizable && !state.fullscreen && (Math.abs(innerWidth - state.width) > 1 || Math.abs(innerHeight - state.height) > 1)) {
        windowCommand('clientSize', { x: px(state.width), y: px(state.height) });
      }
    }, 150);
  });
}

function handles(event, combo) {
  return engine.graphs.some((g) => [...g.nodes.values()].some((n) => (event === 'keydown' && n.type === 'key.onPress' && engine.matches({ inputs: [{ name: 'key', def: '' }] }, n, { key: combo }) && n.props.key)));
}

// ---------- the runtime interface used by nodes ----------
async function pickFile(kind, title, filter, name) {
  const r = await call('dialog.native', { kind, title, filter, name });
  if (!r.unsupported) return r.path;
  return dialogs.fileDialog({ kind, title, filter, name, start: r.start, browse: (path) => call('fs.browse', { path }), mkdir: (path) => call('fs.mkdir', { path }) });
}

function makeRuntime() {
  return {
    win, input, bridge, console: debugConsole,
    el: null,
    ui: {
      messageBox: (t, m) => dialogs.messageBox(t, m),
      confirm: (t, m) => dialogs.confirmBox(t, m),
      notify: (t, m, s) => dialogs.toast(t, m, s),
      fileDialog: pickFile,
    },
    trace(graph, node, kind) {
      if (!info.preview) return;
      const key = `${graph}|${node}|${kind}`, now = Date.now();
      if (kind !== 'error' && now - (traced.get(key) || 0) < 150) return;
      traced.set(key, now);
      post({ kind: 'trace', graph, node, type: kind });
    },
    async loadImage(path) {
      try {
        const source = path.startsWith('Assets/') ? path : await call('fs.readDataURL', { path });
        await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = resolve;
          img.onerror = () => reject(new Error(`cannot load the image "${path}"`));
          img.src = assetURL(source);
        });
        return { image: source, success: true, error: '' };
      } catch (e) {
        debugConsole.log('error', 'Load Image: ' + e.message);
        return { image: '', success: false, error: e.message };
      }
    },
    async restart() {
      engine.halt();
      await flush();
      await call('sys.restart');
    },
  };
}

function showFatal(title, text) {
  if (document.querySelector('.nf-fatal')) return;
  document.body.append(h('div', { class: 'nf-fatal' }, h('div', { class: 'r-window' },
    h('div', { class: 'r-title' }, h('span', { class: 'r-title-text' }, title)), h('div', { class: 'r-body' }, text))));
}

async function main() {
  info = await call('app.load');
  const app = info.app, s = app.settings;
  document.documentElement.dataset.theme = s.theme === 'xp' ? 'xp' : s.theme === 'classicdev' ? 'classicdev' : 'win98';

  // Give the window a unique title long enough for the native host to find it.
  const marker = 'nfwin-' + Math.random().toString(36).slice(2, 10);
  document.title = marker;
  await new Promise((r) => setTimeout(r, 120));
  isNative = !!(await call('win.attach', { marker }).catch(() => null))?.native;
  document.title = s.windowTitle || s.appName;

  const assets = [];
  for (const e of app.elements) for (const v of Object.values(e.props)) if (typeof v === 'string' && v.startsWith('Assets/')) assets.push(v);
  loadProjectFonts(app.fontFiles || [], assetURL);

  client.style.background = s.background || '#c0c0c0';
  const rt = makeRuntime();
  engine = new Engine(app, rt);
  elements = new ElementManager(client, {
    assetURL,
    log: (level, text) => debugConsole.log(level, text),
    openExternal: (url) => { const safe = webURL(url); if (safe) call('sys.openURL', { path: safe }).catch((e) => debugConsole.log('error', e.message)); },
    emit: (id, name, value) => engine.emit(name, name === 'menu' ? { id, item: value, value } : { id, value }),
  });
  rt.el = elements;
  elements.load(app.elements);
  wireInput();

  state.width = s.width; state.height = s.height; state.resizable = s.resizable !== false;
  if (isNative) {
    try {
      await windowCommand('clientSize', { x: px(s.width), y: px(s.height), on: true });
      if (!state.resizable) await windowCommand('resizable', { on: false });
      if (s.border === false) await windowCommand('border', { on: false });
      if (s.alwaysOnTop) await windowCommand('topmost', { on: true });
      if (s.opacity > 0 && s.opacity < 1) await windowCommand('opacity', { value: s.opacity });
      if (s.fullscreen) await win.setFullscreen(true);
    } catch (e) { debugConsole.log('warn', 'Window setup: ' + e.message); }
  } else if (s.opacity > 0 && s.opacity < 1) client.style.opacity = s.opacity;
  if (s.icon) await win.setIcon(s.icon).catch((e) => debugConsole.log('warn', e.message));

  listen((type) => {
    if (type === 'quit') { quitting = true; engine.stop(); window.close(); setTimeout(() => showFatal('Preview stopped', 'This window can be closed.'), 500); }
  }, (up) => {
    if (!up && !quitting) setTimeout(() => call('app.events', { events: [] }).catch(() => { engine.stop(); showFatal('Disconnected', 'The application host has stopped. Close this window and start the application again.'); }), 1500);
  });

  addEventListener('pagehide', () => {
    if (quitting) return;
    quitting = true;
    engine.close();
    queueMicrotask(() => flush(true));
  });

  window.nodeforge = { engine, elements }; // for the debugger
  debugConsole.log('log', `${s.appName} started.`);
  await engine.emit('start');
}

addEventListener('error', (e) => debugConsole.log('error', 'Runtime exception: ' + e.message));
addEventListener('unhandledrejection', (e) => { debugConsole.log('error', 'Runtime exception: ' + (e.reason?.message || e.reason)); });
main().catch((e) => { console.error(e); showFatal('Application error', e.message); });

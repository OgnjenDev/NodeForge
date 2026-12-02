import { category, action, pure, event, S, I, F, B, C, IMG } from '../catalog.js';

category('app', 'Application & Window', '#1c5fb4', 'window');
const A = (...a) => action('app', ...a);
event('app', 'app.start', 'Application Start', 'start', [], []);
A('app.close', 'Close Application', [], [], (c) => c.rt.win.close(), { execOut: [] });
A('window.setTitle', 'Set Window Title', [S('title', 'My Application')], [], (c, a) => c.rt.win.setTitle(a.title));
pure('app', 'window.getTitle', 'Get Window Title', [], [S('title')], (c) => c.rt.win.getTitle());
A('window.setSize', 'Set Window Size', [I('width', 640), I('height', 480)], [], (c, a) => c.rt.win.setSize(a.width, a.height));
pure('app', 'window.getSize', 'Get Window Size', [], [I('width'), I('height')], (c) => c.rt.win.getSize());
A('window.setPosition', 'Set Window Position', [I('x', 100), I('y', 100)], [], (c, a) => c.rt.win.setPosition(a.x, a.y));
pure('app', 'window.getPosition', 'Get Window Position', [], [I('x'), I('y')], (c) => c.rt.win.getPosition());
for (const [type, name, method, arg] of [
  ['window.fullscreen', 'Fullscreen', 'setFullscreen', true], ['window.exitFullscreen', 'Exit Fullscreen', 'setFullscreen', false],
  ['window.minimize', 'Minimize Window', 'command', 'minimize'], ['window.maximize', 'Maximize Window', 'command', 'maximize'],
  ['window.restore', 'Restore Window', 'command', 'restore'], ['window.show', 'Show Window', 'command', 'show'],
  ['window.hide', 'Hide Window', 'command', 'hide'],
  ['window.topmost', 'Set Always On Top', 'setTopmost', true], ['window.noTopmost', 'Disable Always On Top', 'setTopmost', false],
]) A(type, name, [], [], (c) => c.rt.win[method](arg));
A('window.setBackground', 'Set Background Color', [C('color', '#c0c0c0')], [], (c, a) => c.rt.win.setBackground(a.color));
A('window.setOpacity', 'Set Window Opacity', [F('opacity', 1, { label: 'Opacity (0.1-1)' })], [], (c, a) => c.rt.win.setOpacity(Math.min(1, Math.max(0.1, a.opacity))));
A('window.setBorder', 'Set Window Border', [B('visible', true, { label: 'Border Visible' })], [], (c, a) => c.rt.win.setBorder(a.visible));
A('window.setResizable', 'Set Window Resizable', [B('resizable', true)], [], (c, a) => c.rt.win.setResizable(a.resizable));
A('window.setIcon', 'Set Window Icon', [IMG('icon', '', { kind: 'Icons', required: true })], [], (c, a) => c.rt.win.setIcon(a.icon));

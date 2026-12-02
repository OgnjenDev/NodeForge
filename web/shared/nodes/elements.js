// Nodes that work with any UI element by ID, plus nodes for the remaining element types.
import { category, action, pure, event, S, I, F, B, C, L, O, EL, CHOICE, pin } from '../catalog.js';

category('element', 'Any Element', '#00796b', 'element');
const any = () => EL(null);
pure('element', 'element.ref', 'Element Reference', [any()], [S('element', '', { label: 'Element ID' }), S('type')], (c, a) => ({ element: a.element, type: c.rt.el.type(a.element) }));
const set = (cat, type, name, kinds, input, prop) => action(cat, type, name, [EL(kinds), input], [], (c, a) => c.rt.el.set(a.element, prop, a[input.name]));
const flag = (cat, type, name, kinds, prop, v) => action(cat, type, name, [EL(kinds)], [], (c, a) => c.rt.el.set(a.element, prop, v));
const get = (cat, type, name, kinds, out, prop) => pure(cat, type, name, [EL(kinds)], [out], (c, a) => c.rt.el.get(a.element, prop));
action('element', 'element.setProperty', 'Set Element Property', [any(), S('property', 'text', { widget: 'property', required: true }), O('value', '')], [],
  (c, a) => c.rt.el.set(a.element, a.property, a.value));
pure('element', 'element.getProperty', 'Get Element Property', [any(), S('property', 'text', { widget: 'property', required: true })], [O('value')],
  (c, a) => c.rt.el.get(a.element, a.property));
set('element', 'element.setText', 'Set Element Text', null, S('text'), '@text');
get('element', 'element.getText', 'Get Element Text', null, S('text'), '@text');
set('element', 'element.setValue', 'Set Element Value', null, O('value', ''), '@value');
get('element', 'element.getValue', 'Get Element Value', null, O('value'), '@value');
flag('element', 'element.show', 'Show Element', null, 'visible', true);
flag('element', 'element.hide', 'Hide Element', null, 'visible', false);
flag('element', 'element.enable', 'Enable Element', null, 'enabled', true);
flag('element', 'element.disable', 'Disable Element', null, 'enabled', false);
set('element', 'element.setColor', 'Set Element Color', null, C('color', '#c0c0c0'), '@color');
set('element', 'element.setTextColor', 'Set Element Text Color', null, C('color'), '@textColor');
action('element', 'element.setPosition', 'Set Element Position', [any(), I('x'), I('y')], [], (c, a) => { c.rt.el.set(a.element, 'x', a.x); c.rt.el.set(a.element, 'y', a.y); });
action('element', 'element.setSize', 'Set Element Size', [any(), I('width', 100), I('height', 30)], [], (c, a) => { c.rt.el.set(a.element, 'w', a.width); c.rt.el.set(a.element, 'h', a.height); });
pure('element', 'element.getPosition', 'Get Element Position', [any()], [I('x'), I('y')], (c, a) => ({ x: c.rt.el.get(a.element, 'x'), y: c.rt.el.get(a.element, 'y') }));
pure('element', 'element.getSize', 'Get Element Size', [any()], [I('width'), I('height')], (c, a) => ({ width: c.rt.el.get(a.element, 'w'), height: c.rt.el.get(a.element, 'h') }));
pure('element', 'element.isVisible', 'Is Element Visible', [any()], [B('visible')], (c, a) => c.rt.el.get(a.element, 'visible'));
for (const [type, name, on] of [['onClick', 'On Element Click', 'click'], ['onRightClick', 'On Element Right Click', 'rightclick'],
  ['onHover', 'On Element Hover', 'hover'], ['onLeave', 'On Element Mouse Leave', 'leave']]) event('element', 'element.' + type, name, on, [any()], []);
event('element', 'element.onChanged', 'On Element Value Changed', 'changed', [any()], [O('value')]);

category('controls', 'Other Controls', '#5e35b1', 'controls');
const K = 'controls';
for (const [prefix, noun] of [['checkbox', 'Checkbox'], ['toggle', 'Toggle Switch']]) {
  set(K, prefix + '.set', `Set ${noun}`, [prefix], B('checked', true), 'checked');
  get(K, prefix + '.get', `Get ${noun} State`, [prefix], B('checked'), 'checked');
  event(K, prefix + '.onChanged', `On ${noun} Changed`, 'changed', [EL([prefix])], [B('value', false, { label: 'Checked' })]);
}
set(K, 'radio.set', 'Set Radio Button', ['radio'], B('selected', true), 'checked');
get(K, 'radio.get', 'Is Radio Selected', ['radio'], B('selected'), 'checked');
pure(K, 'radio.group', 'Get Selected Radio', [S('group', 'group1', { required: true })], [S('element', '', { label: 'Element ID' }), S('label')], (c, a) => c.rt.el.selectedRadio(a.group));
event(K, 'radio.onChanged', 'On Radio Selected', 'changed', [EL(['radio'])], [B('value', false, { label: 'Selected' })]);
set(K, 'dropdown.setOptions', 'Set Dropdown Options', ['dropdown'], L('options'), 'options');
set(K, 'dropdown.select', 'Set Dropdown Selection', ['dropdown'], S('option'), 'selected');
get(K, 'dropdown.get', 'Get Dropdown Selection', ['dropdown'], S('option'), 'selected');
event(K, 'dropdown.onChanged', 'On Dropdown Changed', 'changed', [EL(['dropdown'])], [S('value', '', { label: 'Selected' })]);
set(K, 'slider.set', 'Set Slider Value', ['slider'], F('value', 50), 'value');
get(K, 'slider.get', 'Get Slider Value', ['slider'], F('value'), 'value');
event(K, 'slider.onChanged', 'On Slider Changed', 'changed', [EL(['slider'])], [F('value')]);
set(K, 'progress.set', 'Set Progress Value', ['progress'], F('value', 50), 'value');
get(K, 'progress.get', 'Get Progress Value', ['progress'], F('value'), 'value');
action(K, 'progress.range', 'Set Progress Range', [EL(['progress']), F('min', 0), F('max', 100)], [], (c, a) => { c.rt.el.set(a.element, 'min', a.min); c.rt.el.set(a.element, 'max', a.max); });
set(K, 'list.setItems', 'Set List Items', ['list'], L('items'), 'items');
get(K, 'list.getItems', 'Get List Items', ['list'], L('items'), 'items');
set(K, 'list.select', 'Set Selected List Item', ['list'], S('item'), 'selected');
pure(K, 'list.selected', 'Get Selected List Item', [EL(['list'])], [S('item'), I('index')], (c, a) => {
  const item = c.rt.el.get(a.element, 'selected');
  return { item, index: c.rt.el.get(a.element, 'items').indexOf(item) };
});
event(K, 'list.onChanged', 'On List Selection Changed', 'changed', [EL(['list'])], [S('value', '', { label: 'Item' })]);
const rows = (c, id) => c.rt.el.get(id, 'rows').map((r) => r.slice());
action(K, 'table.addRow', 'Add Table Row', [EL(['table']), L('cells')], [], (c, a) => c.rt.el.set(a.element, 'rows', [...rows(c, a.element), a.cells]));
action(K, 'table.removeRow', 'Remove Table Row', [EL(['table']), I('row')], [], (c, a) => {
  const r = rows(c, a.element);
  if (a.row < 0 || a.row >= r.length) throw new Error(`row ${a.row} does not exist`);
  r.splice(a.row, 1);
  c.rt.el.set(a.element, 'rows', r);
});
action(K, 'table.clear', 'Clear Table', [EL(['table'])], [], (c, a) => c.rt.el.set(a.element, 'rows', []));
action(K, 'table.setCell', 'Set Table Cell', [EL(['table']), I('row'), I('column'), S('text')], [], (c, a) => {
  const r = rows(c, a.element);
  if (a.row < 0 || a.row >= r.length || a.column < 0 || a.column >= c.rt.el.get(a.element, 'columns').length) throw new Error(`cell (${a.row}, ${a.column}) does not exist`);
  r[a.row][a.column] = a.text;
  c.rt.el.set(a.element, 'rows', r);
});
pure(K, 'table.getCell', 'Get Table Cell', [EL(['table']), I('row'), I('column')], [S('text')], (c, a) => {
  const r = rows(c, a.element)[a.row];
  if (!r || a.column < 0 || a.column >= c.rt.el.get(a.element, 'columns').length) throw new Error(`cell (${a.row}, ${a.column}) does not exist`);
  return r[a.column] ?? '';
});
pure(K, 'table.rowCount', 'Get Table Row Count', [EL(['table'])], [I('count')], (c, a) => c.rt.el.get(a.element, 'rows').length);
event(K, 'table.onSelect', 'On Table Row Selected', 'changed', [EL(['table'])], [I('value', 0, { label: 'Row' })]);
event(K, 'menu.onClick', 'On Menu Item Click', 'menu', [EL(['menubar']), S('item', '', { label: 'Item e.g. File/Exit (empty = any)' })], [S('item')]);
set(K, 'tabs.set', 'Set Active Tab', ['tabs'], S('tab'), 'active');
get(K, 'tabs.get', 'Get Active Tab', ['tabs'], S('tab'), 'active');
event(K, 'tabs.onChanged', 'On Tab Changed', 'changed', [EL(['tabs'])], [S('value', '', { label: 'Tab' })]);
action(K, 'scroll.to', 'Scroll To', [EL(['scrollarea']), I('x'), I('y')], [], (c, a) => c.rt.el.call(a.element, 'scrollTo', a.x, a.y));
for (const [m, name] of [['play', 'Play Video'], ['pause', 'Pause Video'], ['stop', 'Stop Video']]) {
  action(K, 'video.' + m, name, [EL(['video'])], [], (c, a) => c.rt.el.call(a.element, m));
}
set(K, 'video.setSource', 'Set Video Source', ['video'], S('source', '', { widget: 'asset', kind: 'Media' }), 'src');
event(K, 'video.onEnded', 'On Video Ended', 'ended', [EL(['video'])], []);
set(K, 'browser.navigate', 'Browser Navigate', ['browser'], S('url', 'https://example.com', { label: 'URL' }), 'url');
for (const [m, name] of [['back', 'Browser Back'], ['forward', 'Browser Forward'], ['reload', 'Browser Reload']]) {
  action(K, 'browser.' + m, name, [EL(['browser'])], [], (c, a) => c.rt.el.call(a.element, m));
}
get(K, 'browser.getURL', 'Get Browser URL', ['browser'], S('url', '', { label: 'URL' }), 'url');

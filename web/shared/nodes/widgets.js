// Text, Button, Input Field and Image nodes.
import { category, action, pure, event, S, I, F, B, C, IMG, EL, CHOICE, pin } from '../catalog.js';
import { FONTS } from '../fonts.js';

const geometry = [I('x', 20), I('y', 20)];
const created = [S('element', '', { label: 'Element ID' })];
const NEW_ID = (d) => S('id', d, { label: 'New Element ID', required: true, declares: true });

/** Nodes shared by several element types. `set` writes one property from one input. */
function helpers(cat, kind, noun, prefix) {
  const el = () => EL([kind]);
  const set = (type, name, input, prop) => action(cat, `${prefix}.${type}`, name, [el(), input], [], (c, a) => c.rt.el.set(a.element, prop, a[input.name]));
  const flag = (type, name, prop, value) => action(cat, `${prefix}.${type}`, name, [el()], [], (c, a) => c.rt.el.set(a.element, prop, value));
  const get = (type, name, output, prop) => pure(cat, `${prefix}.${type}`, name, [el()], [output], (c, a) => c.rt.el.get(a.element, prop));
  const position = () => action(cat, `${prefix}.setPosition`, `Set ${noun} Position`, [el(), I('x'), I('y')], [], (c, a) => { c.rt.el.set(a.element, 'x', a.x); c.rt.el.set(a.element, 'y', a.y); });
  const size = (d = [160, 32]) => action(cat, `${prefix}.setSize`, `Set ${noun} Size`, [el(), I('width', d[0]), I('height', d[1])], [], (c, a) => { c.rt.el.set(a.element, 'w', a.width); c.rt.el.set(a.element, 'h', a.height); });
  const create = (extraInputs, w, h, props) => action(cat, `${prefix}.create`, `Create ${noun}`,
    [NEW_ID(`New${noun.replace(/\s/g, '')}`), ...extraInputs, ...geometry, I('width', w), I('height', h)], created,
    (c, a) => c.rt.el.create(kind, a.id, { x: a.x, y: a.y, w: a.width, h: a.height, ...props(a) }));
  return { el, set, flag, get, position, size, create };
}

category('text', 'Text', '#8a2f8a', 'text');
{
  const h = helpers('text', 'text', 'Text', 'text');
  h.create([S('text', 'New text')], 160, 24, (a) => ({ text: a.text }));
  h.set('setText', 'Set Text', S('text'), 'text');
  action('text', 'text.append', 'Append Text', [h.el(), S('text'), B('newLine', false)], [], (c, a) => {
    const old = String(c.rt.el.get(a.element, 'text'));
    c.rt.el.set(a.element, 'text', old + (a.newLine && old ? '\n' : '') + a.text);
  });
  h.flag('clear', 'Clear Text', 'text', '');
  h.get('getText', 'Get Text', S('text'), 'text');
  h.set('setColor', 'Set Text Color', C('color'), 'color');
  h.set('setFontSize', 'Set Font Size', I('size', 14), 'fontSize');
  h.set('setFont', 'Set Font', CHOICE('font', FONTS, FONTS[0], { widget: 'font' }), 'font');
  h.set('setAlign', 'Set Text Alignment', CHOICE('alignment', ['left', 'center', 'right']), 'align');
  h.set('setVisible', 'Set Text Visibility', B('visible', true), 'visible');
  h.flag('show', 'Show Text', 'visible', true);
  h.flag('hide', 'Hide Text', 'visible', false);
  h.position();
  h.size([160, 24]);
  pure('text', 'text.getPosition', 'Get Text Position', [h.el()], [I('x'), I('y')], (c, a) => ({ x: c.rt.el.get(a.element, 'x'), y: c.rt.el.get(a.element, 'y') }));
  pure('text', 'text.getSize', 'Get Text Size', [h.el()], [I('width'), I('height')], (c, a) => ({ width: c.rt.el.get(a.element, 'w'), height: c.rt.el.get(a.element, 'h') }));
}

category('button', 'Button', '#2e7d32', 'button');
{
  const h = helpers('button', 'button', 'Button', 'button');
  h.create([S('text', 'Button')], 100, 28, (a) => ({ text: a.text }));
  h.set('setText', 'Set Button Text', S('text'), 'text');
  h.get('getText', 'Get Button Text', S('text'), 'text');
  h.set('setEnabled', 'Set Button Enabled', B('enabled', true), 'enabled');
  h.flag('setDisabled', 'Set Button Disabled', 'enabled', false);
  h.flag('show', 'Show Button', 'visible', true);
  h.flag('hide', 'Hide Button', 'visible', false);
  h.set('setColor', 'Set Button Color', C('color', '#c0c0c0'), 'background');
  h.set('setTextColor', 'Set Button Text Color', C('color'), 'color');
  h.position();
  h.size([100, 28]);
  for (const [type, name, on] of [['onClick', 'On Button Click', 'click'], ['onRightClick', 'On Button Right Click', 'rightclick'],
    ['onHover', 'On Button Hover', 'hover'], ['onLeave', 'On Button Mouse Leave', 'leave']]) {
    event('button', `button.${type}`, name, on, [EL(['button'])], []);
  }
}

category('input', 'Input Field', '#00695c', 'input');
{
  const h = helpers('input', 'input', 'Input', 'input');
  action('input', 'input.create', 'Create Input Field', [NEW_ID('NewInput'), S('placeholder'), ...geometry, I('width', 180), I('height', 24)], created,
    (c, a) => c.rt.el.create('input', a.id, { x: a.x, y: a.y, w: a.width, h: a.height, placeholder: a.placeholder }));
  h.set('setPlaceholder', 'Set Input Placeholder', S('placeholder'), 'placeholder');
  h.set('setText', 'Set Input Text', S('text'), 'value');
  h.get('getText', 'Get Input Text', S('text'), 'value');
  h.flag('clear', 'Clear Input', 'value', '');
  h.set('setEnabled', 'Set Input Enabled', B('enabled', true), 'enabled');
  h.flag('setDisabled', 'Set Input Disabled', 'enabled', false);
  h.flag('show', 'Show Input', 'visible', true);
  h.flag('hide', 'Hide Input', 'visible', false);
  h.position();
  h.size([180, 24]);
  event('input', 'input.onChanged', 'On Input Changed', 'changed', [EL(['input'])], [S('text')]);
  event('input', 'input.onSubmitted', 'On Input Submitted', 'submit', [EL(['input'])], [S('text')]);
  h.set('setType', 'Set Input Type', CHOICE('inputType', ['text', 'password', 'number', 'email'], 'text', { label: 'Type' }), 'inputType');
}

category('image', 'Image', '#1565c0', 'image');
{
  const h = helpers('image', 'image', 'Image', 'image');
  h.create([IMG('image')], 128, 128, (a) => ({ src: a.image }));
  action('image', 'image.load', 'Load Image', [S('path', '', { widget: 'asset', kind: 'Images', required: true })], [pin('image', 'image'), B('success'), S('error')],
    (c, a) => c.rt.loadImage(a.path), { execOut: [{ name: 'then', type: 'exec', label: '' }, { name: 'failed', type: 'exec', label: 'Failed' }] });
  h.set('set', 'Set Image', IMG('image'), 'src');
  h.position();
  h.size([128, 128]);
  h.flag('show', 'Show Image', 'visible', true);
  h.flag('hide', 'Hide Image', 'visible', false);
  h.set('setOpacity', 'Set Image Opacity', F('opacity', 1, { label: 'Opacity (0-1)' }), 'opacity');
  h.get('get', 'Get Image', pin('image', 'image'), 'src');
  h.set('setScaling', 'Set Image Scaling', CHOICE('scaling', ['fit', 'fill', 'stretch', 'center', 'none']), 'scaling');
}

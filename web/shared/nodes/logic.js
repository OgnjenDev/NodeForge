// Logic, Variable, Math and Data nodes.
import { category, action, pure, event, S, I, F, B, C, L, O, CHOICE, VAR, OUT, pin } from '../catalog.js';
import { sameValue, toText, toBool, parseNumber, coerce, TYPES } from '../types.js';

category('logic', 'Logic', '#b45309', 'logic');
action('logic', 'logic.branch', 'Branch / If', [B('condition')], [], (c, a) => { c.next = a.condition ? 'true' : 'false'; },
  { execOut: [OUT('true', 'True'), OUT('false', 'False')] });
const compare = (type, name, fn, T = F) => pure('logic', type, name, [T('a'), T('b')], [B('result')], (c, a) => fn(a.a, a.b));
compare('logic.equal', 'Equal', (a, b) => sameValue(a, b), O);
compare('logic.notEqual', 'Not Equal', (a, b) => !sameValue(a, b), O);
compare('logic.greater', 'Greater Than', (a, b) => a > b);
compare('logic.less', 'Less Than', (a, b) => a < b);
compare('logic.greaterEqual', 'Greater Than or Equal', (a, b) => a >= b);
compare('logic.lessEqual', 'Less Than or Equal', (a, b) => a <= b);
compare('logic.and', 'AND', (a, b) => a && b, B);
compare('logic.or', 'OR', (a, b) => a || b, B);
pure('logic', 'logic.not', 'NOT', [B('a')], [B('result')], (c, a) => !a.a);
action('logic', 'logic.sequence', 'Sequence', [], [], async (c) => {
  for (let i = 0; i < 4; i++) await c.flow('then' + i);
  c.next = null;
}, { execOut: [0, 1, 2, 3].map((i) => OUT('then' + i, 'Then ' + i)) });
action('logic', 'logic.delay', 'Delay', [F('seconds', 1)], [], (c, a) => c.sleep(Math.max(0, a.seconds) * 1000));
action('logic', 'logic.loop', 'Loop', [I('first', 0), I('last', 9)], [I('index')], async (c, a) => {
  const count = a.last - a.first + 1;
  if (count > c.limits.loop) throw new Error(`Loop of ${count} iterations exceeds the safety limit of ${c.limits.loop}`);
  for (let i = a.first; i <= a.last; i++) {
    c.out(i);
    await c.flow('body');
    await c.tick();
  }
  c.next = 'completed';
  return Math.max(a.first, a.last);
}, { execOut: [OUT('body', 'Loop Body'), OUT('completed')] });
action('logic', 'logic.forEach', 'For Each Item', [L('list')], [O('item'), I('index')], async (c, a) => {
  if (a.list.length > c.limits.loop) throw new Error(`List is longer than the loop safety limit of ${c.limits.loop}`);
  for (let i = 0; i < a.list.length; i++) {
    c.out({ item: a.list[i], index: i });
    await c.flow('body');
    await c.tick();
  }
  c.next = 'completed';
  return { item: a.list.at(-1) ?? null, index: a.list.length - 1 };
}, { execOut: [OUT('body', 'Loop Body'), OUT('completed')] });
action('logic', 'logic.while', 'While Loop', [B('condition', false, { needsLink: true })], [I('iteration')], async (c) => {
  let n = 0;
  while (await c.input('condition')) {
    if (++n > c.limits.loop) throw new Error(`While Loop stopped after ${c.limits.loop} iterations (the condition never became false)`);
    c.out(n - 1);
    await c.flow('body');
    await c.tick();
  }
  c.next = 'completed';
  return n;
}, { execOut: [OUT('body', 'Loop Body'), OUT('completed')], lazy: ['condition'] });
action('logic', 'logic.stop', 'Stop Execution', [CHOICE('scope', ['This chain', 'All logic'])], [], (c, a) => c.stop(a.scope === 'All logic'), { execOut: [] });
action('logic', 'logic.print', 'Print / Log', [S('text', 'Hello')], [], (c, a) => c.rt.console.log('log', a.text));
event('logic', 'logic.onStart', 'On Application Start', 'start', [], []);
event('logic', 'logic.onClose', 'On Application Close', 'close', [], []);

category('variable', 'Variables', '#6d4c41', 'variable');
const VTYPES = ['string', 'int', 'float', 'bool', 'color', 'list'];
const typed = { typedByVariable: true };
const val = (x) => O('value', null, { varTyped: true, ...x });
action('variable', 'var.create', 'Create Variable', [VAR({ declares: true }), CHOICE('varType', VTYPES, 'string', { label: 'Type', literal: true }), O('value', '', { label: 'Initial Value' })], [val()],
  (c, a) => c.vars.create(a.name, a.varType, a.value), typed);
action('variable', 'var.set', 'Set Variable', [VAR(), val({ widget: 'varValue' })], [val()], (c, a) => c.vars.set(a.name, a.value), typed);
pure('variable', 'var.get', 'Get Variable', [VAR()], [val()], (c, a) => c.vars.get(a.name), typed);
function numeric(c, name) {
  const t = c.vars.type(name);
  if (t !== 'int' && t !== 'float') throw new Error(`variable "${name}" is ${TYPES[t].name}, but this node needs a number`);
  return c.vars.get(name);
}
action('variable', 'var.add', 'Add To Variable', [VAR(), O('amount', 1)], [val()], (c, a) => {
  const t = c.vars.type(a.name), v = c.vars.get(a.name);
  if (t === 'string') return c.vars.set(a.name, v + toText(a.amount));
  if (t === 'list') return c.vars.set(a.name, [...v, a.amount]);
  return c.vars.set(a.name, numeric(c, a.name) + coerce(a.amount, 'float'));
}, typed);
const arith = (type, name, d, fn) => action('variable', type, name, [VAR(), F('amount', d)], [val()], (c, a) => c.vars.set(a.name, fn(numeric(c, a.name), a.amount)), typed);
arith('var.subtract', 'Subtract From Variable', 1, (v, x) => v - x);
arith('var.multiply', 'Multiply Variable', 2, (v, x) => v * x);
action('variable', 'var.divide', 'Divide Variable', [VAR(), F('amount', 2)], [val()], (c, a) => {
  if (a.amount === 0) throw new Error('division by zero');
  const q = numeric(c, a.name) / a.amount;
  return c.vars.set(a.name, c.vars.type(a.name) === 'int' ? Math.trunc(q) : q);
}, typed);
action('variable', 'var.increment', 'Increment', [VAR()], [val()], (c, a) => c.vars.set(a.name, numeric(c, a.name) + 1), typed);
action('variable', 'var.decrement', 'Decrement', [VAR()], [val()], (c, a) => c.vars.set(a.name, numeric(c, a.name) - 1), typed);

category('math', 'Math', '#33691e', 'math');
const finite = (n) => { if (!Number.isFinite(n)) throw new Error('the result is not a finite number'); return n; };
const nonZero = (b) => { if (b === 0) throw new Error('division by zero'); return b; };
const math = (type, name, inputs, fn, out = F) => pure('math', type, name, inputs, [out('result')], (c, a) => finite(fn(a)));
const AB = (a = 0, b = 0) => [F('a', a), F('b', b)];
math('math.add', 'Add', AB(), (a) => a.a + a.b);
math('math.subtract', 'Subtract', AB(), (a) => a.a - a.b);
math('math.multiply', 'Multiply', AB(), (a) => a.a * a.b);
math('math.divide', 'Divide', AB(0, 1), (a) => a.a / nonZero(a.b));
math('math.modulo', 'Modulo', AB(0, 1), (a) => a.a % nonZero(a.b));
math('math.power', 'Power', [F('base', 2), F('exponent', 2)], (a) => a.base ** a.exponent);
math('math.sqrt', 'Square Root', [F('value', 4)], (a) => { if (a.value < 0) throw new Error('square root of a negative number'); return Math.sqrt(a.value); });
math('math.abs', 'Absolute Value', [F('value')], (a) => Math.abs(a.value));
math('math.round', 'Round', [F('value'), I('decimals', 0)], (a) => { const m = 10 ** Math.min(12, Math.max(0, a.decimals)); return Math.round(a.value * m) / m; });
math('math.floor', 'Floor', [F('value')], (a) => Math.floor(a.value), I);
math('math.ceil', 'Ceiling', [F('value')], (a) => Math.ceil(a.value), I);
math('math.random', 'Random Number', [F('min', 1), F('max', 100), B('wholeNumber', true)], (a) => {
  const lo = Math.min(a.min, a.max), hi = Math.max(a.min, a.max);
  if (!a.wholeNumber) return lo + Math.random() * (hi - lo);
  const l = Math.ceil(lo), h = Math.floor(hi);
  if (l > h) throw new Error('there is no whole number in that range');
  return l + Math.floor(Math.random() * (h - l + 1));
});
math('math.clamp', 'Clamp', [F('value'), F('min', 0), F('max', 100)], (a) => Math.min(Math.max(a.value, a.min), a.max));
math('math.min', 'Min', AB(), (a) => Math.min(a.a, a.b));
math('math.max', 'Max', AB(), (a) => Math.max(a.a, a.b));

category('data', 'Data', '#4527a0', 'data');
const literal = (type, name, T, d) => pure('data', type, name, [T('value', d, { literal: true })], [T('value')], (c, a) => a.value);
literal('data.string', 'String', S, '');
literal('data.number', 'Number', F, 0);
literal('data.boolean', 'Boolean', B, true);
literal('data.color', 'Color', C, '#ff0000');
literal('data.list', 'List', L, []);
const at = (list, i) => { if (i < 0 || i >= list.length) throw new Error(`list index ${i} is out of range (the list has ${list.length} items)`); return i; };
pure('data', 'list.get', 'Get List Item', [L('list'), I('index')], [O('item')], (c, a) => a.list[at(a.list, a.index)]);
pure('data', 'list.set', 'Set List Item', [L('list'), I('index'), O('item', '')], [L('list')], (c, a) => { a.list[at(a.list, a.index)] = a.item; return a.list; });
pure('data', 'list.add', 'Add List Item', [L('list'), O('item', '')], [L('list')], (c, a) => [...a.list, a.item]);
pure('data', 'list.remove', 'Remove List Item', [L('list'), I('index')], [L('list')], (c, a) => { a.list.splice(at(a.list, a.index), 1); return a.list; });
pure('data', 'list.length', 'List Length', [L('list')], [I('length')], (c, a) => a.list.length);
pure('data', 'convert.string', 'Convert To String', [O('value', '')], [S('result')], (c, a) => toText(a.value));
pure('data', 'convert.number', 'Convert To Number', [O('value', '0')], [F('result'), B('success')], (c, a) => {
  const n = parseNumber(a.value);
  return { result: n ?? 0, success: n !== null };
});
pure('data', 'convert.boolean', 'Convert To Boolean', [O('value', '')], [B('result')], (c, a) => toBool(a.value));
pure('data', 'string.join', 'Join Strings', [S('a'), S('b'), S('separator')], [S('result')], (c, a) => a.a + a.separator + a.b);
pure('data', 'list.join', 'Join List', [L('list'), S('separator', ', ')], [S('result')], (c, a) => a.list.map(toText).join(a.separator));
pure('data', 'string.split', 'Split String', [S('text'), S('separator', ',')], [L('parts')], (c, a) => (a.text === '' ? [] : a.text.split(a.separator.replace(/\\n/g, '\n'))));
pure('data', 'string.find', 'Find String', [S('text'), S('search'), B('ignoreCase', false)], [I('index'), B('found')], (c, a) => {
  const i = a.ignoreCase ? a.text.toLowerCase().indexOf(a.search.toLowerCase()) : a.text.indexOf(a.search);
  return { index: i, found: i >= 0 };
});
pure('data', 'string.replace', 'Replace String', [S('text'), S('search'), S('replacement')], [S('result')], (c, a) => (a.search === '' ? a.text : a.text.split(a.search).join(a.replacement)));

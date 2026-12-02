// The node registry and the small helpers node files use to declare nodes.
import { TYPES } from './types.js';

export const NODES = new Map();
export const CATEGORIES = [];

export function category(id, name, color, icon) { CATEGORIES.push({ id, name, color, icon }); }

export const pin = (name, type, def, extra = {}) => ({ name, type, def: def === undefined ? TYPES[type].def : def, label: extra.label ?? title(name), ...extra });
const title = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

export const S = (n, d, x) => pin(n, 'string', d, x);
export const I = (n, d, x) => pin(n, 'int', d, x);
export const F = (n, d, x) => pin(n, 'float', d, x);
export const B = (n, d, x) => pin(n, 'bool', d, x);
export const C = (n, d, x) => pin(n, 'color', d, x);
export const L = (n, d, x) => pin(n, 'list', d, x);
export const O = (n, d, x) => pin(n, 'object', d, x);
export const IMG = (n, d, x) => pin(n, 'image', d, { widget: 'asset', kind: 'Images', ...x });
export const CHOICE = (n, options, d, x) => pin(n, 'string', d ?? options[0], { widget: 'choice', options, ...x });
/** A reference to a UI element by ID. `kinds` limits the element types (null = any). */
export const EL = (kinds, x) => pin('element', 'string', '', { widget: 'element', kinds, required: true, ...x });
export const VAR = (x) => pin('name', 'string', '', { widget: 'variable', label: 'Variable', required: true, literal: true, ...x });
export const KEY = (x) => pin('key', 'string', '', { widget: 'key', ...x });

const EXEC_IN = { name: 'exec', type: 'exec', label: '' };
export const OUT = (name, label) => ({ name, type: 'exec', label: label ?? title(name) });
const THEN = OUT('then', '');

function add(def) {
  if (NODES.has(def.type)) throw new Error('duplicate node type ' + def.type);
  NODES.set(def.type, def);
  return def;
}

/** A node with execution pins. `run` returns the output value (or an object when it has several). */
export function action(cat, type, name, inputs, outputs, run, extra = {}) {
  const execOut = extra.execOut ?? [THEN];
  return add({ cat, type, title: name, kind: 'exec', inputs: [EXEC_IN, ...inputs], outputs: [...execOut, ...outputs], data: outputs, run, ...extra });
}
/** A data node: evaluated whenever a connected input needs its value. */
export function pure(cat, type, name, inputs, outputs, run, extra = {}) {
  return add({ cat, type, title: name, kind: 'pure', inputs, outputs, data: outputs, run, ...extra });
}
/** An entry point. `params` are fixed settings that filter which occurrences start it. */
export function event(cat, type, name, on, params, outputs, extra = {}) {
  const inputs = params.map((p) => ({ ...p, param: true, literal: true }));
  return add({ cat, type, title: name, kind: 'event', on, inputs, outputs: [THEN, ...outputs], data: outputs, ...extra });
}

/** Pins of a particular node. Variable nodes take the type of the chosen variable. */
export function pinsOf(def, node, project) {
  if (!def.typedByVariable) return def;
  const name = node.props?.name;
  const v = (project.variables || []).find((x) => x.name === name);
  if (!v) return def;
  const fix = (p) => (p.varTyped ? { ...p, type: v.type, def: TYPES[v.type].def } : p);
  return { ...def, inputs: def.inputs.map(fix), outputs: def.outputs.map(fix) };
}

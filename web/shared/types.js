// Socket types, connection rules and value conversion.
export const TYPES = {
  exec:   { name: 'Execution', color: '#f4f4f4' },
  string: { name: 'String',    color: '#ff4fd8', def: '' },
  int:    { name: 'Integer',   color: '#1fd6b0', def: 0 },
  float:  { name: 'Float',     color: '#8be234', def: 0 },
  bool:   { name: 'Boolean',   color: '#e23b3b', def: false },
  color:  { name: 'Color',     color: '#ffb000', def: '#000000' },
  image:  { name: 'Image',     color: '#3d9bff', def: '' },
  list:   { name: 'List',      color: '#a56bff', def: [] },
  object: { name: 'Object',    color: '#9aa3ad', def: null },
};

/** Whether an output of type `from` may feed an input of type `to`. */
export function compatible(from, to) {
  if (from === 'exec' || to === 'exec') return from === to;
  if (from === to || from === 'object' || to === 'object') return true;
  const num = (t) => t === 'int' || t === 'float';
  if (num(from) && num(to)) return true;
  return to === 'string' && (num(from) || from === 'bool');
}

export function toText(v) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(toText).join(', ');
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(parseFloat(v.toPrecision(12)));
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function parseNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : null;
}

export function toBool(v) {
  if (typeof v === 'string') return !['', 'false', '0', 'no', 'off'].includes(v.trim().toLowerCase());
  if (Array.isArray(v)) return v.length > 0;
  return !!v;
}

export function normalizeColor(v) {
  const s = String(v ?? '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return ('#' + [...s.slice(1)].map((c) => c + c).join('')).toLowerCase();
  if (/^[a-z]+$/i.test(s) && globalThis.CSS?.supports?.('color', s)) return s.toLowerCase();
  if (/^(rgb|rgba|hsl|hsla)\([\d\s.,%/]+\)$/i.test(s)) return s;
  return null;
}

/** Converts a value for an input of the given type, or throws an explanatory Error. */
export function coerce(v, type) {
  switch (type) {
    case 'string': case 'image': return toText(v);
    case 'int': case 'float': {
      if (v === '' || v === null || v === undefined) return 0;
      const n = parseNumber(v);
      if (n === null) throw new Error(`cannot convert "${toText(v)}" to a number`);
      return type === 'int' ? Math.round(n) : n;
    }
    case 'bool': return toBool(v);
    case 'color': {
      const c = normalizeColor(v);
      if (!c) throw new Error(`"${toText(v)}" is not a color (use #RRGGBB)`);
      return c;
    }
    case 'list':
      if (Array.isArray(v)) return v.slice();
      if (v === '' || v === null || v === undefined) return [];
      throw new Error(`expected a List but received "${toText(v)}"`);
    default: return v;
  }
}

export function sameValue(a, b) {
  if (typeof a === 'number' || typeof b === 'number') {
    const x = parseNumber(a), y = parseNumber(b);
    if (x !== null && y !== null) return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return toBool(a) === toBool(b);
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
  return toText(a) === toText(b);
}

// Value editors used by the property inspector, the node inspector and node bodies.
import { h } from '/shared/dom.js';
import { FONTS, fontName } from '/shared/fonts.js';
import { ELEMENT_TYPES, COMMON } from '/shared/elements.js';
import { comboOf, normalizeCombo } from '/shared/keys.js';
import { normalizeColor, parseNumber, toText } from '/shared/types.js';
import { iconSVG } from '/shared/icons.js';
import { S, elementIds, element, variables, status } from './store.js';
import { importAsset } from './assets.js';

const options = (list, value, label = (v) => v) => {
  const all = list.includes(value) || value === undefined ? list : [value, ...list];
  return all.map((v) => h('option', { value: v, selected: v === value }, label(v)));
};
const select = (list, value, onChange, label) => h('select', { class: 'r-field', onchange: (e) => onChange(e.target.value) }, options(list, value, label));

/** A popup list with a search box. */
export function searchPopup(anchor, items, onPick, placeholder = 'Search...') {
  document.querySelector('.search-popup')?.remove();
  const box = h('input', { class: 'r-field', placeholder, spellcheck: false });
  const list = h('div', { class: 'r-field search-list' });
  let shown = [], index = 0;
  const pop = h('div', { class: 'r-menu search-popup' }, box, list);
  const close = () => { pop.remove(); removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (!pop.contains(e.target)) close(); };
  const pick = (it) => { if (it) { close(); onPick(it.value); } };
  const mark = () => [...list.children].forEach((c, i) => { c.classList.toggle('sel', i === index); if (i === index) c.scrollIntoView({ block: 'nearest' }); });
  const draw = () => {
    const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
    const text = (it) => `${it.label} ${it.detail || ''}`.toLowerCase();
    const q = words.join(' ');
    // Exact and leading matches on the name come first.
    const rank = (it) => { const l = it.label.toLowerCase(); return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : 3; };
    shown = items.filter((it) => words.every((w) => text(it).includes(w)));
    if (q) shown.sort((a, b) => rank(a) - rank(b));
    shown = shown.slice(0, 300);
    index = 0;
    list.replaceChildren(...shown.map((it, i) => {
      const row = h('div', { class: 'search-item', onclick: () => pick(it), onpointermove: () => { if (index !== i) { index = i; mark(); } } });
      row.innerHTML = it.icon ? iconSVG(it.icon) : '';
      row.append(h('span', {}, it.label), h('em', {}, it.detail || ''));
      return row;
    }));
    if (!shown.length) list.append(h('div', { class: 'empty' }, 'Nothing found'));
    mark();
  };
  box.addEventListener('input', draw);
  pop.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key === 'Enter') { e.preventDefault(); pick(shown[index]); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      index = Math.max(0, Math.min(shown.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)));
      mark();
    }
  });
  document.body.append(pop);
  draw();
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y };
  pop.style.left = Math.max(2, Math.min(r.left, innerWidth - pop.offsetWidth - 4)) + 'px';
  pop.style.top = Math.max(2, Math.min(r.bottom, innerHeight - pop.offsetHeight - 4)) + 'px';
  addEventListener('pointerdown', outside, true);
  box.focus();
  return close;
}

function numberField(value, whole, onChange) {
  const input = h('input', { class: 'r-field', value: toText(value ?? 0), inputMode: 'decimal' });
  input.addEventListener('change', () => {
    const n = parseNumber(input.value);
    if (n === null) { status(`"${input.value}" is not a number.`); input.value = toText(value); return; }
    value = whole ? Math.round(n) : n;
    input.value = toText(value);
    onChange(value);
  });
  return input;
}

function colorField(value, optional, onChange) {
  const text = h('input', { class: 'r-field', value: value ?? '', spellcheck: false, placeholder: optional ? 'default' : '#000000' });
  const swatch = h('input', { type: 'color', class: 'swatch', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#c0c0c0', title: 'Choose a color' });
  swatch.addEventListener('change', () => { text.value = swatch.value; onChange(swatch.value); });
  text.addEventListener('change', () => {
    const v = text.value.trim();
    if (v === '' && optional) return onChange('');
    const c = normalizeColor(v);
    if (!c) { status(`"${v}" is not a color. Use #RRGGBB.`); text.value = value ?? ''; return; }
    if (/^#/.test(c)) swatch.value = c;
    onChange(c);
  });
  return h('div', { class: 'ed-row' }, swatch, text);
}

function elementField(spec, value, onChange) {
  const found = elementIds().find(([id]) => id === value);
  const ok = found && (!spec.kinds || spec.kinds.includes(found[1]));
  const button = h('button', { type: 'button', class: 'r-field ed-pick' + (value && !ok ? ' invalid' : ''), title: value && !ok ? 'Missing or wrong kind of element' : 'Choose an element by ID' },
    value ? (ok ? value : `${value} (missing)`) : '(select element)');
  button.addEventListener('click', () => searchPopup(button, elementIds(spec.kinds).map(([id, type]) => ({ value: id, label: id, detail: ELEMENT_TYPES[type]?.name || type, icon: type })), onChange, 'Search element IDs...'));
  return button;
}

function assetField(kind, value, onChange) {
  const list = ['', ...S.assets.filter((a) => a.startsWith(`Assets/${kind}/`))];
  const sel = select(list, value ?? '', onChange, (v) => (v ? v.replace(`Assets/${kind}/`, '') : '(none)'));
  sel.classList.toggle('invalid', !!value && value.startsWith('Assets/') && !S.assets.includes(value));
  const add = h('button', { type: 'button', class: 'r-btn mini', title: `Import into Assets/${kind}`, onclick: async () => { const rel = await importAsset(kind); if (rel) onChange(rel); } }, '...');
  const row = h('div', { class: 'ed-row' }, sel, add);
  // Media sources and image paths may also be web addresses or files on disk.
  if (kind !== 'Media' && !(value && !value.startsWith('Assets/'))) return row;
  const free = h('input', { class: 'r-field', value: value && !value.startsWith('Assets/') ? value : '', placeholder: 'or type a path / URL', onchange: () => onChange(free.value.trim()) });
  return h('div', { class: 'ed-col' }, row, free);
}

function keyField(value, onChange) {
  const input = h('input', { class: 'r-field', value: value ?? '', placeholder: 'e.g. Ctrl+S', spellcheck: false });
  input.addEventListener('change', () => { input.value = normalizeCombo(input.value); onChange(input.value); });
  const capture = h('button', { type: 'button', class: 'r-btn mini', title: 'Press a key or combination' }, '⌨');
  capture.addEventListener('click', () => {
    capture.textContent = 'press...';
    let combo = '';
    const down = (e) => { e.preventDefault(); e.stopImmediatePropagation(); combo = comboOf(e); input.value = combo; };
    const up = (e) => {
      e.preventDefault(); e.stopImmediatePropagation();
      removeEventListener('keydown', down, true); removeEventListener('keyup', up, true);
      capture.textContent = '⌨';
      if (combo) onChange(combo);
    };
    addEventListener('keydown', down, true); addEventListener('keyup', up, true);
  });
  return h('div', { class: 'ed-row' }, input, capture);
}

const listField = (value, rows, onChange) => {
  const lines = (Array.isArray(value) ? value : []).map((v) => (Array.isArray(v) ? v.join('|') : toText(v)));
  const area = h('textarea', { class: 'r-field', rows: Math.min(8, Math.max(3, lines.length + 1)), value: lines.join('\n'), spellcheck: false, placeholder: rows ? 'cell|cell' : 'one item per line' });
  area.addEventListener('change', () => {
    const next = area.value === '' ? [] : area.value.replace(/\n+$/, '').split('\n');
    onChange(rows ? next.map((l) => l.split('|')) : next);
  });
  return area;
};

/**
 * Builds the editor for a property or pin. `spec` has a kind (or type) and optionally a
 * widget; `ctx.props` gives access to sibling values.
 */
export function editorFor(spec, value, onChange, ctx = {}) {
  const kind = spec.widget || spec.kind || spec.type;
  switch (kind) {
    case 'bool': {
      const box = h('input', { type: 'checkbox', checked: !!value && value !== 'false', onchange: () => onChange(box.checked) });
      return h('label', { class: 'ed-bool' }, box);
    }
    case 'int': case 'float': return numberField(value, kind === 'int', onChange);
    case 'color': return colorField(value, false, onChange);
    case 'optcolor': return colorField(value, true, onChange);
    case 'choice': return select(spec.options, value, onChange);
    case 'font': return select([...FONTS, ...S.assets.filter((a) => a.startsWith('Assets/Fonts/')).map(fontName)], value, onChange);
    case 'element': return elementField(spec, value, onChange);
    case 'variable': {
      const names = ['', ...variables().keys()];
      // Create Variable declares a new name, so it is typed rather than chosen.
      if (spec.declares) return h('input', { class: 'r-field', value: value ?? '', placeholder: 'variable name', onchange: (e) => onChange(e.target.value.trim()) });
      return select(names, value ?? '', onChange, (v) => v || '(select variable)');
    }
    case 'asset': {
      const assetKind = typeof spec.kind === 'string' && /^[A-Z]/.test(spec.kind) ? spec.kind : spec.options;
      return assetField(assetKind || 'Images', value, onChange);
    }
    case 'key': return keyField(value, onChange);
    case 'list': return listField(value, false, onChange);
    case 'rows': return listField(value, true, onChange);
    case 'property': {
      const target = element(ctx.props?.element);
      if (!target) break;
      const all = [...COMMON, ...ELEMENT_TYPES[target.type].props];
      return select(all.map((p) => p.key), value, onChange, (k) => all.find((p) => p.key === k)?.label || k);
    }
    case 'text': {
      return h('textarea', { class: 'r-field', rows: 3, value: value ?? '', onchange: (e) => onChange(e.target.value) });
    }
    default: break;
  }
  return h('input', { class: 'r-field', value: toText(value), spellcheck: false, onchange: (e) => onChange(e.target.value) });
}

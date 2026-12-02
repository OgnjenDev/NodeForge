// Every UI element type: its properties, how it is drawn and how it behaves.
// The designer, the preview and exported applications all use this renderer.
import { h } from './dom.js';
import { fontCSS } from './fonts.js';
import { coerce } from './types.js';

export const ELEMENT_TYPES = {};
export const ELEMENT_ORDER = [];

/** Property: [key, label, kind, default, options]. Kinds: string text int float bool color optcolor choice list rows asset font. */
function type(id, name, w, h_, idBase, props, extra) {
  ELEMENT_TYPES[id] = { type: id, name, w, h: h_, idBase, props: props.map(([key, label, kind, def, options]) => ({ key, label, kind, def, options })), ...extra };
  ELEMENT_ORDER.push(id);
}

export const COMMON = [
  { key: 'x', label: 'X', kind: 'int', def: 0 }, { key: 'y', label: 'Y', kind: 'int', def: 0 },
  { key: 'w', label: 'Width', kind: 'int', def: 100 }, { key: 'h', label: 'Height', kind: 'int', def: 24 },
  { key: 'visible', label: 'Visible', kind: 'bool', def: true }, { key: 'enabled', label: 'Enabled', kind: 'bool', def: true },
  { key: 'tooltip', label: 'Tooltip', kind: 'string', def: '' },
];

const FONT = [['font', 'Font', 'font', 'MS Sans Serif'], ['fontSize', 'Font Size', 'int', 11], ['color', 'Text Color', 'color', '#000000']];
const font = (node, p) => { node.style.fontFamily = fontCSS(p.font); node.style.fontSize = p.fontSize + 'px'; node.style.color = p.color; };
const setText = (node, v) => { if (node.textContent !== v) node.textContent = v; };
const setValue = (node, v) => { if (node.value !== String(v)) node.value = v; };
/** Rebuilds a list of child nodes only when the data behind it changes. */
const cached = () => { let last; return (key, build) => { const k = JSON.stringify(key); if (k !== last) { last = k; build(); } }; };

type('text', 'Text', 160, 20, 'Text', [['text', 'Text', 'text', 'Label'], ...FONT.map((f) => (f[0] === 'fontSize' ? ['fontSize', 'Font Size', 'int', 12] : f)),
  ['align', 'Alignment', 'choice', 'left', ['left', 'center', 'right']], ['bold', 'Bold', 'bool', false], ['italic', 'Italic', 'bool', false],
  ['editable', 'Editable by User', 'bool', false], ['background', 'Background', 'optcolor', '']], {
  textProp: 'text', valueProp: 'text', colorProp: 'color', textColorProp: 'color',
  build(m, env) {
    const root = h('div', { class: 'el-text' });
    let area = null;
    const span = h('span');
    root.append(span);
    return { root, apply() {
      const p = m.props;
      if (p.editable && !area) {
        area = h('textarea', { class: 'r-field', spellcheck: false, oninput: () => { p.text = area.value; env.emit(m, 'changed', p.text); } });
        root.replaceChildren(area);
      } else if (!p.editable && area) { area = null; root.replaceChildren(span); }
      const t = area || span;
      area ? setValue(area, p.text) : setText(span, p.text);
      if (area) area.disabled = !p.enabled;
      font(t, p);
      Object.assign(t.style, { textAlign: p.align, fontWeight: p.bold ? 'bold' : 'normal', fontStyle: p.italic ? 'italic' : 'normal' });
      root.style.background = p.background || 'transparent';
    } };
  },
});

type('button', 'Button', 88, 26, 'Button', [['text', 'Label', 'string', 'Button'], ['background', 'Background', 'optcolor', ''], ...FONT], {
  textProp: 'text', valueProp: 'text', colorProp: 'background', textColorProp: 'color',
  build(m) {
    const root = h('button', { class: 'r-btn el-button', type: 'button' });
    return { root, apply() {
      const p = m.props;
      setText(root, p.text);
      font(root, p);
      if (!p.enabled) root.style.color = '';
      root.style.background = p.background || '';
      root.disabled = !p.enabled;
    } };
  },
});

type('input', 'Input Field', 160, 22, 'Input', [['placeholder', 'Placeholder', 'string', ''], ['value', 'Default Value', 'string', ''],
  ['inputType', 'Input Type', 'choice', 'text', ['text', 'password', 'number', 'email']], ['maxLength', 'Max Length (0 = none)', 'int', 0], ...FONT], {
  textProp: 'value', valueProp: 'value', textColorProp: 'color', colorProp: 'color',
  build(m, env) {
    const root = h('input', { class: 'r-field el-input', autocomplete: 'off', spellcheck: false });
    root.addEventListener('input', () => { m.props.value = root.value; env.emit(m, 'changed', root.value); });
    root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); env.emit(m, 'submit', root.value); } });
    return { root, apply() {
      const p = m.props;
      // Number and email fields stay text inputs so that partly typed values are never lost.
      root.type = p.inputType === 'password' ? 'password' : 'text';
      root.inputMode = p.inputType === 'number' ? 'decimal' : p.inputType === 'email' ? 'email' : 'text';
      root.onbeforeinput = p.inputType === 'number' ? (e) => {
        if (e.data && !/^[-+0-9.eE]+$/.test(e.data)) e.preventDefault();
      } : null;
      root.classList.toggle('invalid', p.inputType === 'email' && p.value !== '' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.value));
      root.placeholder = p.placeholder;
      if (p.maxLength > 0) root.maxLength = p.maxLength; else root.removeAttribute('maxlength');
      setValue(root, p.value);
      root.disabled = !p.enabled;
      font(root, p);
    } };
  },
});

type('image', 'Image', 128, 96, 'Image', [['src', 'Image', 'asset', '', 'Images'], ['scaling', 'Scaling Mode', 'choice', 'fit', ['fit', 'fill', 'stretch', 'center', 'none']],
  ['opacity', 'Opacity (0-1)', 'float', 1]], {
  valueProp: 'src',
  build(m, env) {
    const img = h('img', { draggable: false, alt: '' });
    const empty = h('div', { class: 'el-placeholder' }, 'Image');
    const root = h('div', { class: 'el-img' }, img, empty);
    img.addEventListener('error', () => { if (img.dataset.src) { img.style.display = 'none'; empty.style.display = ''; empty.textContent = 'Image not found'; env.log('error', `Element ${m.id}: cannot load image "${img.dataset.src}"`); } });
    return { root, apply() {
      const p = m.props;
      if (img.dataset.src !== p.src) {
        img.dataset.src = p.src;
        img.style.display = p.src ? '' : 'none';
        empty.style.display = p.src || !env.design ? 'none' : '';
        empty.textContent = 'Image';
        if (p.src) img.src = env.assetURL(p.src); else img.removeAttribute('src');
      }
      const fit = { fit: 'contain', fill: 'cover', stretch: 'fill', center: 'none', none: 'none' }[p.scaling];
      Object.assign(img.style, { objectFit: fit, objectPosition: p.scaling === 'none' ? 'left top' : 'center', opacity: Math.min(1, Math.max(0, p.opacity)) });
    } };
  },
});

function toggleType(id, name, idBase, extraProps, inputType, cls) {
  type(id, name, 130, 20, idBase, [['text', 'Label', 'string', name], ['checked', inputType === 'radio' ? 'Selected' : 'Default State', 'bool', false], ...extraProps, ...FONT], {
    textProp: 'text', valueProp: 'checked', textColorProp: 'color', colorProp: 'color',
    build(m, env) {
      const input = h('input', { type: inputType });
      const label = h('span');
      const root = h('label', { class: cls }, input, cls === 'el-toggle' ? h('i', {}, h('b')) : null, label);
      input.addEventListener('change', () => {
        m.props.checked = input.checked;
        if (inputType === 'radio') env.selectRadio(m);
        env.emit(m, 'changed', input.checked);
      });
      return { root, apply() {
        const p = m.props;
        input.checked = p.checked;
        input.disabled = !p.enabled;
        if (inputType === 'radio') input.name = 'radio-' + p.group;
        setText(label, p.text);
        font(label, p);
      } };
    },
  });
}
toggleType('checkbox', 'Checkbox', 'Checkbox', [], 'checkbox', 'el-check');
toggleType('radio', 'Radio Button', 'Radio', [['group', 'Radio Group', 'string', 'group1']], 'radio', 'el-check');

type('dropdown', 'Dropdown', 130, 22, 'Dropdown', [['options', 'Options (one per line)', 'list', ['Option 1', 'Option 2']], ['selected', 'Default Option', 'string', 'Option 1'], ...FONT], {
  textProp: 'selected', valueProp: 'selected', textColorProp: 'color', colorProp: 'color',
  build(m, env) {
    const root = h('select', { class: 'r-field el-select', onchange: () => { m.props.selected = root.value; env.emit(m, 'changed', root.value); } });
    const rebuild = cached();
    return { root, apply() {
      const p = m.props;
      rebuild(p.options, () => root.replaceChildren(...p.options.map((o) => h('option', { value: o }, o))));
      root.value = p.selected;
      root.disabled = !p.enabled;
      font(root, p);
    } };
  },
});

type('slider', 'Slider', 160, 24, 'Slider', [['min', 'Minimum', 'float', 0], ['max', 'Maximum', 'float', 100], ['value', 'Default Value', 'float', 50], ['step', 'Step', 'float', 1]], {
  valueProp: 'value',
  build(m, env) {
    const root = h('input', { type: 'range', class: 'el-slider', oninput: () => { m.props.value = Number(root.value); env.emit(m, 'changed', m.props.value); } });
    return { root, apply() {
      const p = m.props;
      root.min = p.min; root.max = p.max; root.step = p.step > 0 ? p.step : 'any';
      setValue(root, p.value);
      root.disabled = !p.enabled;
    } };
  },
});

type('progress', 'Progress Bar', 180, 20, 'ProgressBar', [['min', 'Minimum', 'float', 0], ['max', 'Maximum', 'float', 100], ['value', 'Current Value', 'float', 40], ['color', 'Bar Color', 'color', '#000080'],
  ['blocks', 'Segmented Blocks', 'bool', true]], {
  valueProp: 'value', colorProp: 'color',
  build(m) {
    const fill = h('div');
    const root = h('div', { class: 'el-progress', role: 'progressbar' }, fill);
    return { root, apply() {
      const p = m.props;
      const t = p.max > p.min ? Math.min(1, Math.max(0, (p.value - p.min) / (p.max - p.min))) : 0;
      fill.style.width = `calc((100% - 4px) * ${t})`;
      fill.style.background = p.blocks ? `repeating-linear-gradient(90deg, ${p.color} 0 8px, transparent 8px 10px)` : p.color;
      root.setAttribute('aria-valuenow', p.value);
    } };
  },
});

type('panel', 'Panel', 220, 140, 'Panel', [['title', 'Group Title', 'string', ''], ['background', 'Background Color', 'optcolor', '#c0c0c0'],
  ['border', 'Border', 'choice', 'raised', ['raised', 'sunken', 'etched', 'flat', 'none']], ['padding', 'Padding', 'int', 4]], {
  container: true, colorProp: 'background', textProp: 'title',
  build(m, env) {
    const content = h('div', { class: 'el-content' });
    const title = h('span', { class: 'el-legend' });
    const root = h('div', { class: 'el-panel' }, content, title);
    return { root, host: () => content, apply() {
      const p = m.props;
      root.className = 'el-panel border-' + p.border + (p.enabled ? '' : ' el-off');
      root.style.background = p.background || 'transparent';
      setText(title, p.title);
      title.style.display = p.title ? '' : 'none';
      title.style.background = p.background || 'inherit';
      content.style.inset = Math.max(0, p.padding) + 'px';
      content.inert = !p.enabled && !env.design;
    } };
  },
});

type('separator', 'Separator', 180, 4, 'Separator', [['orientation', 'Orientation', 'choice', 'horizontal', ['horizontal', 'vertical']], ['color', 'Color', 'color', '#808080']], {
  colorProp: 'color',
  build(m) {
    const line = h('div');
    const root = h('div', { class: 'el-sep' }, line);
    return { root, apply() {
      const p = m.props;
      root.className = 'el-sep ' + p.orientation;
      line.style.borderColor = `${p.color} #fff #fff ${p.color}`;
    } };
  },
});

toggleType('toggle', 'Toggle Switch', 'Toggle', [], 'checkbox', 'el-toggle');

type('list', 'List', 150, 110, 'List', [['items', 'Items (one per line)', 'list', ['Item 1', 'Item 2', 'Item 3']], ['selected', 'Selected Item', 'string', ''], ...FONT], {
  textProp: 'selected', valueProp: 'selected', textColorProp: 'color', colorProp: 'color',
  build(m, env) {
    const root = h('div', { class: 'r-field el-list', tabIndex: 0, role: 'listbox' });
    const rebuild = cached();
    const choose = (item) => {
      if (!m.props.enabled || m.props.selected === item) return;
      m.props.selected = item; api.apply(); env.emit(m, 'changed', item);
    };
    root.addEventListener('keydown', (e) => {
      const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const i = m.props.items.indexOf(m.props.selected);
      const next = m.props.items[Math.min(m.props.items.length - 1, Math.max(0, i + d))];
      if (next !== undefined) choose(next);
    });
    const api = { root, apply() {
      const p = m.props;
      rebuild(p.items, () => root.replaceChildren(...p.items.map((it) => h('div', { role: 'option', onclick: () => choose(it) }, it))));
      [...root.children].forEach((c, i) => c.classList.toggle('sel', p.items[i] === p.selected));
      root.classList.toggle('el-off', !p.enabled);
      font(root, p);
      if (!p.enabled) root.style.color = '#808080';
    } };
    return api;
  },
});

type('table', 'Table', 260, 120, 'Table', [['columns', 'Columns (one per line)', 'list', ['Name', 'Value']], ['rows', 'Rows (cells separated by |)', 'rows', [['Apple', '1'], ['Banana', '2']]],
  ['selectedRow', 'Selected Row', 'int', -1], ...FONT], {
  valueProp: 'rows', textColorProp: 'color', colorProp: 'color',
  build(m, env) {
    const table = h('table');
    const root = h('div', { class: 'r-field el-table' }, table);
    const rebuild = cached();
    return { root, apply() {
      const p = m.props;
      rebuild([p.columns, p.rows], () => table.replaceChildren(
        h('thead', {}, h('tr', {}, p.columns.map((c) => h('th', {}, c)))),
        h('tbody', {}, p.rows.map((r, i) => h('tr', { onclick: () => {
          if (!m.props.enabled) return;
          m.props.selectedRow = i; this.apply(); env.emit(m, 'changed', i);
        } }, p.columns.map((_, c) => h('td', {}, r[c] ?? '')))))));
      [...table.tBodies[0].rows].forEach((r, i) => r.classList.toggle('sel', i === p.selectedRow));
      font(root, p);
    } };
  },
});

/** "File: New, Open, -, Exit" becomes { title: 'File', items: ['New', 'Open', '-', 'Exit'] }. */
export function parseMenus(lines) {
  return lines.filter((l) => l.trim()).map((l) => {
    const [title, ...rest] = l.split(':');
    return { title: title.trim(), items: rest.join(':').split(',').map((s) => s.trim()).filter(Boolean) };
  });
}

type('menubar', 'Menu Bar', 320, 20, 'MenuBar', [['menus', 'Menus (Title: Item, Item, -, Item)', 'list', ['File: New, Open, -, Exit', 'Help: About']], ...FONT], {
  valueProp: 'menus', textColorProp: 'color', colorProp: 'color',
  build(m, env) {
    const root = h('div', { class: 'el-menubar' });
    const rebuild = cached();
    let popup = null;
    const close = () => { popup?.remove(); popup = null; document.removeEventListener('pointerdown', outside, true); };
    const outside = (e) => { if (!popup?.contains(e.target) && !root.contains(e.target)) close(); };
    const open = (menu, button) => {
      close();
      popup = h('div', { class: 'r-menu', dataset: { owner: m.id } }, menu.items.map((it) => (it === '-' ? h('hr') : h('div', { class: 'r-menu-item', onclick: () => {
        close(); env.emit(m, 'menu', `${menu.title}/${it}`);
      } }, it))));
      const r = button.getBoundingClientRect();
      Object.assign(popup.style, { left: r.left + 'px', top: r.bottom + 'px' });
      document.body.append(popup);
      document.addEventListener('pointerdown', outside, true);
    };
    return { root, destroy: close, apply() {
      const p = m.props;
      rebuild(p.menus, () => root.replaceChildren(...parseMenus(p.menus).map((menu) => {
        const b = h('button', { type: 'button', onclick: () => {
          if (!menu.items.length) return env.emit(m, 'menu', menu.title);
          popup ? close() : open(menu, b);
        } }, menu.title);
        return b;
      })));
      for (const b of root.children) { b.disabled = !p.enabled; font(b, p); }
    } };
  },
});

type('tabs', 'Tab Control', 280, 180, 'TabControl', [['tabs', 'Tab Names (one per line)', 'list', ['Tab 1', 'Tab 2']], ['active', 'Active Tab', 'string', 'Tab 1'], ...FONT], {
  container: true, tabbed: true, textProp: 'active', valueProp: 'active', textColorProp: 'color', colorProp: 'color',
  build(m, env) {
    const strip = h('div', { class: 'el-tabstrip' });
    const body = h('div', { class: 'el-tabbody' });
    const root = h('div', { class: 'el-tabs' }, strip, body);
    const pages = [];
    const page = (i) => {
      while (pages.length <= i) { const p = h('div', { class: 'el-content' }); pages.push(p); body.append(p); }
      return pages[i];
    };
    const rebuild = cached();
    return { root, host: (child) => page(Math.max(0, child.tab | 0)), apply() {
      const p = m.props;
      rebuild(p.tabs, () => strip.replaceChildren(...p.tabs.map((name) => h('button', { type: 'button', dataset: { tab: name }, onclick: () => {
        if (!m.props.enabled || m.props.active === name) return;
        m.props.active = name; this.apply(); env.emit(m, 'changed', name);
      } }, name))));
      const active = Math.max(0, p.tabs.indexOf(p.active));
      [...strip.children].forEach((b, i) => { b.classList.toggle('sel', i === active); font(b, p); });
      p.tabs.forEach((_, i) => page(i));
      pages.forEach((pg, i) => { pg.style.display = i === active ? '' : 'none'; pg.inert = !p.enabled && !env.design; });
    } };
  },
});

type('scrollarea', 'Scroll Area', 220, 140, 'ScrollArea', [['contentWidth', 'Content Width', 'int', 200], ['contentHeight', 'Content Height', 'int', 300], ['background', 'Background', 'optcolor', '#ffffff']], {
  container: true, colorProp: 'background',
  build(m, env) {
    const content = h('div', { class: 'el-scroll-content' });
    const root = h('div', { class: 'r-field el-scroll' }, content);
    return { root, host: () => content, apply() {
      const p = m.props;
      content.style.width = Math.max(0, p.contentWidth) + 'px';
      content.style.height = Math.max(0, p.contentHeight) + 'px';
      content.inert = !p.enabled && !env.design;
      root.style.background = p.background || 'transparent';
    }, methods: { scrollTo: (x, y) => root.scrollTo(x, y) } };
  },
});

type('video', 'Video Player', 320, 200, 'Video', [['src', 'Video Source (asset or URL)', 'asset', '', 'Media'], ['controls', 'Playback Controls', 'bool', true],
  ['autoplay', 'Auto Play', 'bool', false], ['loop', 'Loop', 'bool', false], ['muted', 'Muted', 'bool', false]], {
  valueProp: 'src',
  build(m, env) {
    const video = h('video', { preload: 'metadata', playsInline: true });
    const note = h('div', { class: 'el-placeholder' }, 'Video Player');
    const root = h('div', { class: 'el-video' }, video, note);
    video.addEventListener('ended', () => env.emit(m, 'ended', ''));
    video.addEventListener('error', () => {
      if (!video.dataset.src) return;
      note.style.display = ''; note.textContent = 'Cannot play this video';
      env.log('error', `Element ${m.id}: cannot play "${video.dataset.src}". MP4 (H.264) and WebM are supported.`);
    });
    return { root, apply() {
      const p = m.props;
      video.controls = p.controls && p.enabled; video.loop = p.loop; video.muted = p.muted;
      video.autoplay = p.autoplay && !env.design;
      if (video.dataset.src !== p.src) {
        video.dataset.src = p.src;
        note.textContent = p.src ? (env.design ? 'Video: ' + p.src.split('/').pop() : '') : 'Video Player';
        note.style.display = !p.src || env.design ? '' : 'none';
        if (p.src && !env.design) video.src = /^https?:\/\//i.test(p.src) ? p.src : env.assetURL(p.src);
        else video.removeAttribute('src');
      }
    }, methods: {
      play: () => video.play().catch((e) => env.log('error', `Element ${m.id}: ${e.message}`)),
      pause: () => video.pause(),
      stop: () => { video.pause(); video.currentTime = 0; },
    } };
  },
});

/** Accepts web addresses only; other schemes could run script inside the application. */
export function webURL(text) {
  let s = String(text || '').trim();
  if (!s || s === 'about:blank') return 'about:blank';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) || /^[\w.-]+:\d+/.test(s)) s = 'https://' + s;
  return /^https?:\/\//i.test(s) ? s : null;
}

type('browser', 'Web Browser', 400, 260, 'Browser', [['url', 'URL', 'string', 'https://example.com'], ['showNav', 'Navigation Controls', 'bool', true]], {
  valueProp: 'url', textProp: 'url',
  build(m, env) {
    const history = [];
    let pos = -1, shown = null;
    const address = h('input', { class: 'r-field', spellcheck: false, onkeydown: (e) => { if (e.key === 'Enter') go(address.value); } });
    const frame = h('iframe', { sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups', referrerPolicy: 'no-referrer' });
    const note = h('div', { class: 'el-placeholder' }, 'Web Browser');
    const btn = (label, title, fn) => h('button', { type: 'button', class: 'r-btn', title, onclick: fn }, label);
    const nav = h('div', { class: 'el-nav' }, btn('◄', 'Back', () => move(-1)), btn('►', 'Forward', () => move(1)), btn('↻', 'Reload', () => reload()),
      address, btn('Go', 'Go', () => go(address.value)), btn('↗', 'Open in the default browser (use this if a site refuses to be embedded)', () => env.openExternal(m.props.url)));
    const root = h('div', { class: 'el-browser' }, nav, h('div', { class: 'el-frame' }, frame, note));
    const load = (url) => {
      shown = url;
      address.value = url;
      if (!env.design) frame.src = url;
    };
    const go = (text) => {
      if (!m.props.enabled) return;
      const url = webURL(text);
      if (!url) return env.log('error', `Element ${m.id}: only http and https addresses can be opened`);
      m.props.url = url;
      history.splice(++pos, history.length, url);
      load(url);
      env.emit(m, 'changed', url);
    };
    const move = (d) => { if (history[pos + d] !== undefined) { pos += d; m.props.url = history[pos]; load(history[pos]); } };
    const reload = () => load(shown);
    return { root, apply() {
      const p = m.props;
      nav.style.display = p.showNav ? '' : 'none';
      note.style.display = env.design ? '' : 'none';
      note.textContent = env.design ? 'Web Browser: ' + p.url : '';
      const url = webURL(p.url);
      if (url && url !== shown) { history.splice(++pos, history.length, url); load(url); }
      else if (!url) env.log('error', `Element ${m.id}: only http and https addresses can be opened`);
    }, methods: { back: () => move(-1), forward: () => move(1), reload } };
  },
});

export function propSpec(typeId, key) {
  return COMMON.find((p) => p.key === key) || ELEMENT_TYPES[typeId]?.props.find((p) => p.key === key);
}

/** Default element model of a type. */
export function newElement(typeId, id, x = 0, y = 0) {
  const def = ELEMENT_TYPES[typeId];
  const props = {};
  for (const p of [...COMMON, ...def.props]) props[p.key] = Array.isArray(p.def) ? structuredClone(p.def) : p.def;
  Object.assign(props, { x, y, w: def.w, h: def.h });
  return { id, type: typeId, parent: '', tab: 0, props };
}

export function nextId(typeId, taken) {
  const lower = new Set([...taken].map((s) => s.toLowerCase()));
  for (let i = 1; ; i++) {
    const id = ELEMENT_TYPES[typeId].idBase + i;
    if (!lower.has(id.toLowerCase())) return id;
  }
}

function convert(spec, value) {
  switch (spec.kind) {
    case 'int': return coerce(value, 'int');
    case 'float': return coerce(value, 'float');
    case 'bool': return coerce(value, 'bool');
    case 'color': return coerce(value, 'color');
    case 'optcolor': return value === '' ? '' : coerce(value, 'color');
    case 'list': return coerce(value, 'list').map((v) => coerce(v, 'string'));
    case 'rows': return coerce(value, 'list').map((r) => (Array.isArray(r) ? r : String(r).split('|')).map((v) => coerce(v, 'string')));
    case 'choice': {
      const s = String(value).toLowerCase();
      if (!spec.options.includes(s)) throw new Error(`"${value}" is not one of: ${spec.options.join(', ')}`);
      return s;
    }
    default: return coerce(value, 'string');
  }
}

/**
 * Holds the live elements of one window. `env` supplies assetURL, emit(id, name, value),
 * log(level, text) and openExternal(url); design mode draws without activating media.
 */
export class ElementManager {
  constructor(container, env) {
    this.container = container;
    this.items = new Map();
    this.env = {
      design: !!env.design,
      assetURL: env.assetURL,
      openExternal: env.openExternal || (() => {}),
      log: env.log || (() => {}),
      emit: (m, name, value) => env.emit?.(m.id, name, value),
      selectRadio: (m) => this.selectRadio(m),
    };
  }

  load(models) {
    for (const it of this.items.values()) it.view.destroy?.();
    this.items.clear();
    this.container.replaceChildren();
    const models2 = models.map((m) => structuredClone(m));
    for (const m of models2) this.items.set(m.id, { model: m, view: this.make(m) });
    // Parents are attached after all views exist, so order in the file does not matter.
    for (const it of this.items.values()) this.attach(it);
    for (const it of this.items.values()) this.refresh(it);
    for (const it of this.items.values()) if (it.model.type === 'radio' && it.model.props.checked) this.selectRadio(it.model);
  }

  make(m) {
    const def = ELEMENT_TYPES[m.type];
    if (!def) throw new Error(`unknown element type "${m.type}"`);
    const base = newElement(m.type, m.id).props;
    m.props = { ...base, ...m.props };
    const view = def.build(m, this.env);
    const root = view.root;
    root.classList.add('el');
    const wrap = h('div', { class: 'el-wrap', dataset: { id: m.id, type: m.type } }, root);
    view.wrap = wrap;
    for (const [dom, name] of [['click', 'click'], ['contextmenu', 'rightclick'], ['mouseenter', 'hover'], ['mouseleave', 'leave']]) {
      wrap.addEventListener(dom, (e) => {
        if (this.env.design || !m.props.enabled) return;
        if (dom === 'click' || dom === 'contextmenu') {
          // A click belongs to the innermost element, not to the panels around it.
          if (e.target.closest('.el-wrap') !== wrap) return;
          if (dom === 'contextmenu') e.preventDefault();
          // Labels forward their click to the input; count it once.
          if (dom === 'click' && e.target.tagName === 'INPUT' && e.target.closest('label') && e.detail === 0) return;
        }
        this.env.emit(m, name, '');
      });
    }
    return view;
  }

  attach(it) {
    const parent = this.items.get(it.model.parent);
    const target = parent?.view.host ? parent.view.host(it.model) : this.container;
    target.append(it.view.wrap);
  }

  refresh(it) {
    const { model, view } = it;
    const p = model.props, s = view.wrap.style;
    s.left = p.x + 'px'; s.top = p.y + 'px';
    s.width = Math.max(1, p.w) + 'px'; s.height = Math.max(1, p.h) + 'px';
    s.display = p.visible || this.env.design ? '' : 'none';
    view.wrap.classList.toggle('design-hidden', this.env.design && !p.visible);
    view.wrap.classList.toggle('disabled', !p.enabled);
    view.wrap.title = p.tooltip || '';
    view.apply();
  }

  item(id) {
    const it = this.items.get(id);
    if (!it) throw new Error(`element "${id}" does not exist`);
    return it;
  }

  has(id) { return this.items.has(id); }
  type(id) { return this.item(id).model.type; }

  resolve(id, prop) {
    const it = this.item(id);
    const def = ELEMENT_TYPES[it.model.type];
    let key = prop;
    if (prop.startsWith('@')) {
      key = def[prop.slice(1) + 'Prop'];
      if (!key) throw new Error(`${def.name} elements ("${id}") have no ${prop.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase()}`);
    }
    const alias = { width: 'w', height: 'h', id: null }[key];
    if (alias) key = alias;
    const spec = propSpec(it.model.type, key);
    if (!spec) throw new Error(`${def.name} elements have no property "${prop}"`);
    return { it, key, spec };
  }

  get(id, prop) {
    const { it, key } = this.resolve(id, prop);
    const v = it.model.props[key];
    return Array.isArray(v) ? structuredClone(v) : v;
  }

  set(id, prop, value) {
    const { it, key, spec } = this.resolve(id, prop);
    const p = it.model.props;
    let v = convert(spec, value);
    const t = it.model.type;
    if ((t === 'slider' || t === 'progress') && key === 'value') v = Math.min(Math.max(v, p.min), Math.max(p.min, p.max));
    if (t === 'dropdown' && key === 'selected' && !p.options.includes(v)) throw new Error(`dropdown "${id}" has no option "${v}"`);
    if (t === 'list' && key === 'selected' && v !== '' && !p.items.includes(v)) throw new Error(`list "${id}" has no item "${v}"`);
    if (t === 'tabs' && key === 'active' && !p.tabs.includes(v)) throw new Error(`tab control "${id}" has no tab "${v}"`);
    if (t === 'browser' && key === 'url' && !webURL(v)) throw new Error('only http and https addresses can be opened');
    p[key] = v;
    if (t === 'dropdown' && key === 'options' && !v.includes(p.selected)) p.selected = v[0] ?? '';
    if (t === 'list' && key === 'items' && !v.includes(p.selected)) p.selected = '';
    if (t === 'table' && key === 'rows') p.selectedRow = Math.min(p.selectedRow, v.length - 1);
    if ((t === 'slider' || t === 'progress') && (key === 'min' || key === 'max')) p.value = Math.min(Math.max(p.value, p.min), Math.max(p.min, p.max));
    if (t === 'radio' && key === 'checked' && v) this.selectRadio(it.model);
    this.refresh(it);
  }

  selectRadio(chosen) {
    for (const it of this.items.values()) {
      const m = it.model;
      if (m !== chosen && m.type === 'radio' && m.props.group === chosen.props.group && m.props.checked) {
        m.props.checked = false;
        it.view.apply();
      }
    }
  }

  selectedRadio(group) {
    for (const { model: m } of this.items.values()) {
      if (m.type === 'radio' && m.props.group === group && m.props.checked) return { element: m.id, label: m.props.text };
    }
    return { element: '', label: '' };
  }

  call(id, method, ...args) {
    const it = this.item(id);
    const fn = it.view.methods?.[method];
    if (!fn) throw new Error(`element "${id}" cannot ${method}`);
    return fn(...args);
  }

  create(typeId, id, props) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(id)) throw new Error(`"${id}" is not a valid element ID`);
    const old = this.items.get(id);
    if (old) {
      if (old.model.type !== typeId) throw new Error(`the ID "${id}" is already used by a ${old.model.type} element`);
      for (const [k, v] of Object.entries(props)) this.set(id, k, v);
      return id;
    }
    if (this.items.size >= 2000) throw new Error('too many elements (the limit is 2000)');
    const m = newElement(typeId, id);
    const it = { model: m, view: this.make(m) };
    this.items.set(id, it);
    this.attach(it);
    this.refresh(it);
    for (const [k, v] of Object.entries(props)) this.set(id, k, v);
    return id;
  }
}

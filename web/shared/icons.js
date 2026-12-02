// Original 16x16 pixel icons drawn as SVG.
const doc = '<path fill="#fff" stroke="#000" d="M3.500 1.500h6l3 3v10h-9z"/><path fill="none" stroke="#000" d="M9.500 1.500v3h3"/>';
const folder = '<path fill="#e8c35a" stroke="#5c4700" d="M1.500 3.500h5l1 2h7v8h-13z"/><path stroke="#fff3bd" fill="none" d="M2.500 6.500h11"/>';
const win = '<path fill="#c0c0c0" stroke="#000" d="M1.500 2.500h13v11h-13z"/><path fill="#000080" d="M2 3h12v3H2z"/>';
const box = (c) => `<path fill="${c}" stroke="#000" d="M2.500 4.500h11v7h-11z"/><path stroke="#fff" fill="none" d="M3.500 10.500v-5h9"/>`;
const letter = (t, c = '#000') => `<text x="8" y="12.500" font-family="Tahoma,Arial" font-size="12" font-weight="bold" text-anchor="middle" fill="${c}">${t}</text>`;
const ICONS = {
  new: doc, doc, open: folder + '<path fill="#fbe08a" stroke="#5c4700" d="M3.500 8.500h12l-2 5h-12z"/>', folder,
  save: '<path fill="#31319c" stroke="#000" d="M1.500 1.500h12l1 1v12h-13z"/><path fill="#c0c0c0" d="M4 2h8v5H4z"/><path fill="#fff" d="M4 9h8v5H4z"/><path fill="#31319c" d="M9 3h2v3H9z"/>',
  undo: '<path fill="none" stroke="#14418c" stroke-width="2" d="M4 6h6a3.500 3.500 0 010 7H7"/><path fill="#14418c" d="M6 2v8L1 6z"/>',
  redo: '<path fill="none" stroke="#14418c" stroke-width="2" d="M12 6H6a3.500 3.500 0 000 7h3"/><path fill="#14418c" d="M10 2v8l5-4z"/>',
  run: '<path fill="#1a8a1a" stroke="#063d06" d="M3.500 2l10 6-10 6z"/>',
  stop: '<path fill="#c22525" stroke="#4d0707" d="M3.500 3.500h9v9h-9z"/>',
  restart: '<path fill="none" stroke="#1a6a8a" stroke-width="2" d="M12.500 5A5 5 0 1013 9.500"/><path fill="#1a6a8a" d="M9 7h6V1z"/>',
  build: win + '<path fill="#ffd21f" stroke="#000" d="M8.500 6.500l6 3-6 3-1-3z"/><path stroke="#000" d="M2 10h4M1 12h5"/>',
  settings: '<path fill="#9a9a9a" stroke="#222" d="M7 1h2l.500 2 1.500.700 1.800-1 1.400 1.500-1.100 1.700.600 1.600 2 .500v2l-2 .500-.700 1.500 1.100 1.800-1.500 1.400-1.700-1.100-1.500.600-.500 2H7l-.500-2-1.500-.700-1.800 1.100-1.400-1.500 1.100-1.700L2.300 10l-2-.500v-2l2-.500L3 5.500 1.900 3.700l1.500-1.400 1.700 1.100L6.500 3z"/><circle cx="8" cy="8.500" r="2.500" fill="#fff" stroke="#222"/>',
  window: win, app: win + '<path fill="#fff" d="M4 8h8v4H4z"/>',
  text: letter('A', '#6a1b6a'), button: box('#c0c0c0'),
  input: '<path fill="#fff" stroke="#000" d="M1.500 4.500h13v7h-13z"/><path stroke="#000" d="M4.500 6v4"/>',
  image: '<path fill="#bfe3ff" stroke="#000" d="M1.500 2.500h13v11h-13z"/><path fill="#2e7d32" d="M2 13l4-6 3 4 2-2 3 4z"/><circle cx="11" cy="5.500" r="1.600" fill="#ffd21f"/>',
  logic: '<path fill="#ffd21f" stroke="#5c3a00" d="M8 1.500l6.500 6.500L8 14.500 1.500 8z"/>' + letter('?'),
  variable: letter('x=', '#4a2c18'), math: letter('±', '#1f4d1f'), data: '<path fill="#d9d0ff" stroke="#2a1a70" d="M2.500 3.500h11v3h-11zM2.500 6.500h11v3h-11zM2.500 9.500h11v3h-11z"/>',
  console: '<path fill="#000" stroke="#808080" d="M1.500 2.500h13v11h-13z"/><path fill="none" stroke="#c0ffc0" d="M3 5l3 2.500L3 10M7 11h5"/>',
  keyboard: '<path fill="#ddd" stroke="#000" d="M1.500 4.500h13v8h-13z"/><path stroke="#000" stroke-dasharray="1.500 1" d="M3 6.500h11M3 8.500h11M5 10.500h6"/>',
  mouse: '<path fill="#eee" stroke="#000" d="M4.500 6a3.500 4.500 0 017 0v5a3.500 3.500 0 01-7 0z"/><path stroke="#000" d="M8 2v6M5 8.500h6"/>',
  clipboard: '<path fill="#b98a4a" stroke="#000" d="M2.500 2.500h11v12h-11z"/><path fill="#fff" d="M4 5h8v8H4z"/><path fill="#c0c0c0" stroke="#000" d="M5.500 1.500h5v2h-5z"/>',
  timer: '<circle cx="8" cy="9" r="5.500" fill="#fff" stroke="#000"/><path stroke="#c22525" fill="none" d="M8 5.500V9h3M6 1.500h4"/>',
  system: '<path fill="#c0c0c0" stroke="#000" d="M2.500 2.500h11v8h-11zM4.500 13.500h7"/><path fill="#008080" d="M4 4h8v5H4z"/><path stroke="#000" d="M8 11v2"/>',
  element: '<path fill="#8fd3c8" stroke="#000" d="M2.500 2.500h7v7h-7z"/><path fill="#f6d365" stroke="#000" d="M6.500 6.500h7v7h-7z"/>',
  controls: '<path fill="#fff" stroke="#000" d="M2.500 3.500h8v8h-8z"/><path fill="none" stroke="#000" stroke-width="2" d="M4 7l2 2.500L13 2"/>',
  checkbox: '<path fill="#fff" stroke="#000" d="M3.500 3.500h9v9h-9z"/><path fill="none" stroke="#000" stroke-width="2" d="M5 8l2 2 4-4"/>',
  radio: '<circle cx="8" cy="8" r="5.500" fill="#fff" stroke="#000"/><circle cx="8" cy="8" r="2.500"/>',
  dropdown: '<path fill="#fff" stroke="#000" d="M1.500 4.500h13v7h-13z"/><path fill="#c0c0c0" d="M10 5h4v6h-4z"/><path d="M10.500 7h3L12 9z"/>',
  slider: '<path stroke="#000" d="M1 8.500h14"/><path fill="#c0c0c0" stroke="#000" d="M5.500 3.500h4v8l-2 2-2-2z"/>',
  progress: '<path fill="#fff" stroke="#000" d="M1.500 5.500h13v5h-13z"/><path stroke="#000080" stroke-width="4" stroke-dasharray="2 1" d="M2 8h8"/>',
  panel: '<path fill="#c0c0c0" stroke="#000" d="M1.500 2.500h13v11h-13z"/><path fill="none" stroke="#fff" d="M2.500 12.500v-9h11"/>',
  separator: '<path stroke="#555" d="M1 7.500h14"/><path stroke="#fff" d="M1 8.500h14"/>',
  toggle: '<rect x="1.500" y="4.500" width="13" height="7" rx="1" fill="#2e7d32" stroke="#000"/><path fill="#c0c0c0" stroke="#000" d="M8.500 3.500h5v9h-5z"/>',
  list: '<path fill="#fff" stroke="#000" d="M2.500 1.500h11v13h-11z"/><path stroke="#000080" stroke-width="2" d="M4 5h8"/><path stroke="#000" d="M4 8.500h8M4 11.500h8"/>',
  table: '<path fill="#fff" stroke="#000" d="M1.500 2.500h13v11h-13zM1 6.500h14M1 10.500h14M6.500 3v11M10.500 3v11"/>',
  menubar: '<path fill="#c0c0c0" stroke="#000" d="M1.500 2.500h13v11h-13z"/><path stroke="#000" d="M3 5h3M7 5h3M11 5h2"/><path fill="#fff" stroke="#000" d="M3.500 6.500h6v6h-6z"/>',
  tabs: '<path fill="#c0c0c0" stroke="#000" d="M1.500 5.500h13v9h-13zM2.500 5.500v-3h5v3M7.500 5.500v-2h5v2"/>',
  scrollarea: '<path fill="#fff" stroke="#000" d="M1.500 1.500h13v13h-13z"/><path fill="#c0c0c0" d="M11 2h3v12h-3z"/><path d="M11.500 5h2l-1-2zM11.500 11h2l-1 2z"/>',
  video: '<path fill="#222" stroke="#000" d="M1.500 2.500h13v11h-13z"/><path fill="#fff" d="M6 5l5 3-5 3z"/>',
  browser: '<circle cx="8" cy="8" r="6.500" fill="#4aa3ff" stroke="#0b3d73"/><path fill="none" stroke="#fff" d="M2 8h12M8 2c-4 4-4 8 0 12M8 2c4 4 4 8 0 12"/>',
  copy: doc, trash: '<path fill="#bbb" stroke="#000" d="M3.500 4.500h9l-1 10h-7zM2 4.500h12M6 2.500h4"/>',
  info: '<circle cx="8" cy="8" r="7" fill="#fff" stroke="#123c8c"/>' + letter('i', '#123c8c'),
  question: '<circle cx="8" cy="8" r="7" fill="#fff" stroke="#123c8c"/>' + letter('?', '#123c8c'),
  warning: '<path fill="#ffd21f" stroke="#000" d="M8 1.500l7 13H1z"/>' + letter('!'),
  error: '<circle cx="8" cy="8" r="7" fill="#d11" stroke="#500"/><path stroke="#fff" stroke-width="2" d="M5 5l6 6M11 5l-6 6"/>',
};

export function iconSVG(name, size = 16) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="geometricPrecision" aria-hidden="true">${ICONS[name] || ICONS.doc}</svg>`;
}
export function icon(name, size = 16) {
  const t = document.createElement('template');
  t.innerHTML = iconSVG(name, size);
  return t.content.firstChild;
}

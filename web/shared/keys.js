// Keyboard names. Combos are written as Ctrl+Alt+Shift+Key.
const NAMES = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space', Control: 'Ctrl', Escape: 'Escape', Meta: 'Win' };
const MODS = ['Ctrl', 'Alt', 'Shift'];
const ALIASES = { control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', esc: 'Escape', escape: 'Escape', space: 'Space', spacebar: 'Space', enter: 'Enter', return: 'Enter',
  del: 'Delete', delete: 'Delete', arrowleft: 'Left', arrowright: 'Right', arrowup: 'Up', arrowdown: 'Down', left: 'Left', right: 'Right', up: 'Up', down: 'Down',
  tab: 'Tab', backspace: 'Backspace', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert', win: 'Win' };

export function keyName(e) {
  const code = e.code || '';
  if (/^Key[A-Z]$/.test(code)) return e.key && /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : code.slice(3);
  if (/^(Digit|Numpad)\d$/.test(code)) return code.slice(-1);
  if (NAMES[e.key]) return NAMES[e.key];
  if (!e.key) return '';
  return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}
export function comboOf(e) {
  const k = keyName(e);
  const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter((m) => m && m !== k);
  return [...mods, k].join('+');
}
export function normalizeCombo(text) {
  const parts = String(text || '').split('+').map((p) => p.trim()).filter(Boolean).map((p) => {
    const low = p.toLowerCase();
    if (ALIASES[low]) return ALIASES[low];
    if (/^f\d{1,2}$/.test(low)) return low.toUpperCase();
    return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
  });
  const mods = MODS.filter((m) => parts.includes(m));
  const rest = parts.filter((p) => !MODS.includes(p));
  if (!rest.length) return mods.join('+');
  return [...mods, ...rest].join('+');
}

// Classic drop-down and context menus.
import { h } from '/shared/dom.js';

let open = null;
export function closeMenus() {
  if (!open) return;
  open.el.remove();
  open.button?.classList.remove('open');
  removeEventListener('pointerdown', outside, true);
  removeEventListener('keydown', keys, true);
  open = null;
}
const outside = (e) => { if (!open.el.contains(e.target) && !e.target.closest?.('#menubar')) closeMenus(); };
const keys = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenus(); } };

export function contextMenu(x, y, items, button = null) {
  closeMenus();
  const el = h('div', { class: 'r-menu', role: 'menu' }, items.map((it) => (it === '-' ? h('hr') : h('div', {
    class: 'r-menu-item' + (it.disabled ? ' disabled' : ''), role: 'menuitem',
    onclick: () => { closeMenus(); it.run(); },
  }, h('span', { class: 'tick' }, it.checked ? '✓' : ''), it.label, it.key ? h('span', { class: 'key' }, it.key) : null))));
  document.body.append(el);
  el.style.left = Math.max(0, Math.min(x, innerWidth - el.offsetWidth - 2)) + 'px';
  el.style.top = Math.max(0, Math.min(y, innerHeight - el.offsetHeight - 2)) + 'px';
  open = { el, button };
  button?.classList.add('open');
  addEventListener('pointerdown', outside, true);
  addEventListener('keydown', keys, true);
}

/** `menus` is a list of [title, () => items]. */
export function menuBar(container, menus) {
  const show = (button, items) => {
    const r = button.getBoundingClientRect();
    contextMenu(r.left, r.bottom, items(), button);
  };
  container.replaceChildren(...menus.map(([title, items]) => {
    const button = h('button', { type: 'button', class: 'menu-title', dataset: { menu: title } }, h('u', {}, title[0]), title.slice(1));
    button.addEventListener('click', () => (open?.button === button ? closeMenus() : show(button, items)));
    button.addEventListener('pointerenter', () => { if (open?.button && open.button !== button) show(button, items); });
    return button;
  }));
}

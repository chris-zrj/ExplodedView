// Classic menu bar: click a title to open, move over other titles while open, Esc or click outside to close.
import { h } from './dom.js';

/**
 * @typedef {{label: string, key?: string, action: () => void, checked?: () => boolean, enabled?: () => boolean}} MenuItem
 * @typedef {{title: string, items: (MenuItem|'-')[]}} Menu
 */

export class MenuBar {
  /** @param {HTMLElement} el @param {Menu[]} menus */
  constructor(el, menus) {
    this.el = el;
    this.menus = menus;
    /** @type {HTMLElement|null} */ this.open = null;
    for (const m of menus) {
      const list = h('div', { class: 'mlist', role: 'menu' });
      const title = h('div', { class: 'mtitle' }, m.title);
      const wrap = h('div', { class: 'menu', role: 'menuitem' }, title, list);
      title.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (this.open === wrap) this.close(); else this._open(wrap, m, list);
      });
      title.addEventListener('mouseenter', () => { if (this.open && this.open !== wrap) this._open(wrap, m, list); });
      el.append(wrap);
    }
    document.addEventListener('mousedown', (e) => { if (this.open && !this.el.contains(/** @type {Node} */ (e.target))) this.close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.open) { this.close(); e.stopPropagation(); } }, true);
    window.addEventListener('blur', () => this.close());
  }

  /** Build the items now, so check marks and disabled states are current. */
  _open(wrap, m, list) {
    this.close();
    list.replaceChildren();
    for (const it of m.items) {
      if (it === '-') { list.append(h('div', { class: 'msep' })); continue; }
      const on = it.enabled ? it.enabled() : true;
      const row = h('div', { class: 'mitem' + (on ? '' : ' disabled'), role: 'menuitemcheckbox' },
        h('span', { class: 'chk' }, it.checked && it.checked() ? '✓' : ''),
        h('span', { class: 'lbl' }, it.label),
        h('span', { class: 'key' }, it.key || ''));
      row.addEventListener('mouseup', () => { if (!on) return; this.close(); setTimeout(() => it.action(), 0); });
      list.append(row);
    }
    wrap.classList.add('open');
    this.open = wrap;
  }

  close() {
    if (this.open) this.open.classList.remove('open');
    this.open = null;
  }
}

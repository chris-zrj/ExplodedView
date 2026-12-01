// Left panel: user groups.
import { h } from './dom.js';

/** @typedef {import('../main.js').App} App */

export class GroupList {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.el = el;
    this.app = app;
  }

  render() {
    const { model } = this.app;
    this.el.replaceChildren();
    if (!model || !model.groups.size) {
      this.el.append(h('div', { class: 'note' }, 'Select parts, then make a group. A group moves as one unit.'));
      return;
    }
    for (const g of model.groups.values()) {
      const members = model.membersOf(g.id).map((p) => p.id);
      const col = /** @type {HTMLInputElement} */ (h('input', { type: 'color', value: g.color, title: 'Group color' }));
      this.app.live(col, 'Group color', () => [{ kind: 'group', id: g.id, key: 'color', value: col.value }]);
      const name = h('span', { class: 'name', title: 'Click: select. Double-click: rename.' }, g.name);
      name.addEventListener('click', () => this.app.selection.set(members));
      name.addEventListener('dblclick', () => {
        const v = prompt('Group name', g.name);
        if (v && v.trim()) this.app.change('Rename group', [{ kind: 'group', id: g.id, key: 'name', value: v.trim() }]);
      });
      this.el.append(h('div', { class: 'grow-item' }, col, name,
        h('span', { class: 'count' }, String(members.length)),
        h('button', { class: 'small', title: 'Remove the group (parts stay)', onclick: () => this.app.removeGroup(g.id) }, '×')));
    }
  }
}

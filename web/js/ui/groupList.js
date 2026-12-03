// Left panel: user groups. A group color (if set) colors its members over the color scheme; a part color wins.
import { h } from './dom.js';
import { colorField } from './colorField.js';
import { distinctColors } from '../colors.js';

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
      this.el.append(h('div', { class: 'note' }, 'Select parts, then "New from selection". A group moves as one unit and can have its own color.'));
      return;
    }
    for (const g of model.groups.values()) {
      const members = model.membersOf(g.id).map((p) => p.id);
      const le = this.app.liveEdit('Group color');
      const mk = (x) => [{ kind: 'group', id: g.id, key: 'color', value: x }];
      const col = colorField(g.color || '#a0a0a0', { preview: (x) => le.preview(mk(x)), commit: (x) => le.commit(mk(x)), cancel: le.cancel,
        title: 'Group color: colors its parts (a part color wins)',
        auto: { label: 'No group color (parts use the scheme)', text: 'None', color: '#a0a0a0', active: !g.color,
          pick: () => this.app.change('No group color', [{ kind: 'group', id: g.id, key: 'color', value: null }]) },
        distinct: () => distinctColors(model, members, true)[0] });
      const name = h('span', { class: 'name', title: 'Click: select the parts. Double-click: rename.' }, g.name);
      name.addEventListener('click', () => this.app.selection.set(members));
      name.addEventListener('dblclick', () => {
        const v = prompt('Group name', g.name);
        if (v && v.trim()) this.app.change('Rename group', [{ kind: 'group', id: g.id, key: 'name', value: v.trim() }]);
      });
      this.el.append(h('div', { class: 'grow-item' }, col, name,
        h('span', { class: 'count' }, String(members.length)),
        h('button', { class: 'small', title: 'Remove the group (parts stay)', onclick: () => this.app.removeGroup(g.id) }, 'X')));
    }
  }
}

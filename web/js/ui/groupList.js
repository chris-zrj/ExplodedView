// Left panel: user groups. A painted group colors its members in every color mode.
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
      const paint = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!g.paint, title: 'Paint: use the group color for its parts' }));
      paint.addEventListener('change', () => this.app.change(paint.checked ? 'Paint group' : 'Unpaint group',
        [{ kind: 'group', id: g.id, key: 'paint', value: paint.checked }]));
      const le = this.app.liveEdit('Group color');
      // Picking a color also turns paint on.
      const mk = (x) => [{ kind: 'group', id: g.id, key: 'color', value: x }, { kind: 'group', id: g.id, key: 'paint', value: true }];
      const col = colorField(g.color, { preview: (x) => le.preview(mk(x)), commit: (x) => le.commit(mk(x)), cancel: le.cancel, title: 'Group color (paints its parts)',
        auto: { label: 'No group color (parts keep theirs)', color: '#a0a0a0', active: !g.paint,
          pick: () => this.app.change('Unpaint group', [{ kind: 'group', id: g.id, key: 'paint', value: false }]) },
        distinct: () => distinctColors(model, members, true)[0] });
      const name = h('span', { class: 'name', title: 'Click: select the parts. Double-click: rename.' }, g.name);
      name.addEventListener('click', () => this.app.selection.set(members));
      name.addEventListener('dblclick', () => {
        const v = prompt('Group name', g.name);
        if (v && v.trim()) this.app.change('Rename group', [{ kind: 'group', id: g.id, key: 'name', value: v.trim() }]);
      });
      void paint;
      this.el.append(h('div', { class: 'grow-item' }, col, name,
        h('span', { class: 'count' }, String(members.length)),
        h('button', { class: 'small', title: 'Remove the group (parts stay)', onclick: () => this.app.removeGroup(g.id) }, 'X')));
    }
  }
}

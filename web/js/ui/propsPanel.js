// Right panel: properties of the selected part(s). Edits go through app.change / app.live (commands).
import { h, field, fmt } from './dom.js';

/** @typedef {import('../main.js').App} App */

export class PropsPanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.el = el;
    this.app = app;
  }

  render() {
    const { model, selection } = this.app;
    this.el.replaceChildren();
    if (!model || !selection.ids.size) {
      this.el.append(h('div', { class: 'empty' }, model ? 'Click a part in 3D or in the list.' : 'No model.'));
      return;
    }
    const ids = [...selection.ids];
    const p = model.partById.get(selection.primary || ids[0]) || model.partById.get(ids[0]);
    if (!p) return;
    const u = model.unitOf(p);
    const multi = ids.length > 1;
    const units = this.app.selectedUnits();
    /** @returns {{kind: 'part'|'group', id: string}} */
    const uref = (x) => ('center' in x ? { kind: 'part', id: x.id } : { kind: 'group', id: x.id });
    const app = this.app;

    // Name
    const name = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: p.name, disabled: multi }));
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (v) app.change('Rename', [{ kind: 'part', id: p.id, key: 'name', value: v }]);
    });
    this.el.append(field('Name', name));
    if (multi) this.el.append(h('div', { class: 'note' }, `${ids.length} parts selected. Changes apply to all.`));
    if (p.group) {
      const g = model.groups.get(p.group);
      this.el.append(h('div', { class: 'note' }, `Moves with group "${g ? g.name : p.group}" (axis and offset are the group's).`));
    }

    // Axis
    const axSel = /** @type {HTMLSelectElement} */ (h('select', {},
      ...[['auto', 'Auto (PCA)'], ['x', 'Global X'], ['y', 'Global Y'], ['z', 'Global Z'], ['custom', 'Custom']]
        .map(([v, t]) => h('option', { value: v, selected: u.axis.mode === v }, t))));
    axSel.addEventListener('change', () => {
      const mode = axSel.value;
      app.change('Set axis', units.map((x) => {
        const cur = model.axisOf(x);
        const axis = { ...x.axis, mode, flip: false };
        if (mode === 'custom') { axis.dir = cur.dir; axis.origin = null; }
        return { ...uref(x), key: 'axis', value: axis };
      }));
    });
    const flip = h('button', { title: 'Flip the axis direction', onclick: () => {
      app.change('Flip axis', units.flatMap((x) => [
        { ...uref(x), key: 'axis', value: { ...x.axis, flip: !x.axis.flip } },
        // Keep the part where it is: the offset changes sign.
        { ...uref(x), key: 'offset', value: -x.offset },
      ]));
    } }, 'Flip');
    this.el.append(field('Axis', axSel, flip));
    const ax = model.axisOf(u);
    this.el.append(h('div', { class: 'note' }, `Direction: (${ax.dir.map((v) => fmt(v, 3)).join(', ')})` +
      (u.axis.mode === 'auto' && 'autoSnapped' in u && u.autoSnapped ? ` — snapped to ${u.autoSnapped.toUpperCase()}` : '')));
    this.el.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Click two points on the model', onclick: () => app.startPick('points') }, 'Axis: 2 points'),
      h('button', { title: 'Click a flat face (normal) or a round face (center axis)', onclick: () => app.startPick('face') }, 'Axis: from face')));

    // Offset
    const step = niceStep(model.radius / 100);
    const off = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step, value: fmt(u.offset, 4) }));
    off.addEventListener('change', () => {
      const v = parseFloat(off.value);
      if (!isFinite(v)) return;
      // Same delta for all selected units.
      const delta = v - u.offset;
      app.change('Set offset', units.map((x) => ({ ...uref(x), key: 'offset', value: x === u ? v : x.offset + delta })));
    });
    this.el.append(field('Offset', off, h('span', { class: 'note' }, model.units.split(' ')[0])));

    // Explode direction
    const ex = /** @type {HTMLSelectElement} */ (h('select', { title: 'Direction for "Explode all"' },
      ...[['auto', 'Auto (away from center)'], ['+', 'Plus (+)'], ['-', 'Minus (−)'], ['none', 'Do not move']]
        .map(([v, t]) => h('option', { value: v, selected: u.explodeDir === v }, t))));
    ex.addEventListener('change', () => app.change('Explode direction', units.map((x) => ({ ...uref(x), key: 'explodeDir', value: ex.value }))));
    this.el.append(field('Explode dir', ex));

    // Opacity (live preview, one command at the end)
    const opv = h('span', { class: 'val' }, Math.round(p.opacity * 100) + '%');
    const op = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, value: Math.round(p.opacity * 100) }));
    app.live(op, 'Opacity', () => {
      opv.textContent = op.value + '%';
      return ids.map((id) => ({ kind: 'part', id, key: 'opacity', value: Number(op.value) / 100 }));
    });
    this.el.append(field('Opacity', op, opv));

    // Color
    const col = /** @type {HTMLInputElement} */ (h('input', { type: 'color', value: model.displayColor(p) }));
    app.live(col, 'Color', () => ids.map((id) => ({ kind: 'part', id, key: 'color', value: col.value })));
    const clr = h('button', { title: 'Use the color of the color mode', disabled: !ids.some((i) => model.partById.get(i)?.color),
      onclick: () => app.change('Clear color', ids.map((id) => ({ kind: 'part', id, key: 'color', value: null }))) }, 'Auto');
    this.el.append(field('Color', col, clr));

    // Group
    const gs = /** @type {HTMLSelectElement} */ (h('select', {},
      h('option', { value: '' }, '(none)'),
      ...[...model.groups.values()].map((g) => h('option', { value: g.id, selected: p.group === g.id }, g.name))));
    gs.addEventListener('change', () => app.setGroup(ids, gs.value || null));
    this.el.append(field('Group', gs));

    this.el.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.resetSelected() }, 'Reset position'),
      h('button', { onclick: () => app.viewer.fit(ids) }, 'Zoom to'),
      h('button', { onclick: () => app.setVisible(ids, false) }, 'Hide'),
      h('button', { onclick: () => app.isolate() }, 'Isolate')));
    this.el.append(h('div', { class: 'note' }, p.treePath));
  }
}

/** Round step for number fields. @param {number} x */
function niceStep(x) {
  const e = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-9))));
  return e;
}

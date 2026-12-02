// Part tab: properties of the selected part(s). Edits go through app.change / app.liveEdit (commands).
import { h, field, fmt } from './dom.js';
import { colorField } from './colorField.js';
import { defaultLabel } from '../partModel.js';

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
      this.el.append(h('div', { class: 'empty' }, model ? 'Select a part in the 3D view or in the list.' : 'No model. Use File > Open.'));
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
    const parts = ids.map((i) => model.partById.get(i)).filter(Boolean);

    // ---- Part
    const fsPart = h('fieldset', {}, h('legend', {}, multi ? `${ids.length} parts (changes apply to all)` : 'Part'));
    const name = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: p.name, disabled: multi }));
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (v) app.change('Rename', [{ kind: 'part', id: p.id, key: 'name', value: v }]);
    });
    fsPart.append(field('Name', name));
    const gs = /** @type {HTMLSelectElement} */ (h('select', {},
      h('option', { value: '' }, '(none)'),
      ...[...model.groups.values()].map((g) => h('option', { value: g.id, selected: p.group === g.id }, g.name))));
    gs.addEventListener('change', () => app.setGroup(ids, gs.value || null));
    fsPart.append(field('Group', gs));
    fsPart.append(h('div', { class: 'note' }, p.treePath));
    this.el.append(fsPart);

    // ---- Move
    const fsMove = h('fieldset', {}, h('legend', {}, p.group ? `Move (group "${model.groups.get(p.group)?.name}")` : 'Move'));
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
        { ...uref(x), key: 'offset', value: -x.offset }, // the part stays where it is
      ]));
    } }, 'Flip');
    fsMove.append(field('Axis', axSel, flip));
    const ax = model.axisOf(u);
    fsMove.append(h('div', { class: 'note num' }, `dir (${ax.dir.map((v) => fmt(v, 3)).join(', ')})` +
      (u.axis.mode === 'auto' && 'autoSnapped' in u && u.autoSnapped ? ` snap ${String(u.autoSnapped).toUpperCase()}` : '')));
    fsMove.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Click two points on the model', onclick: () => app.startPick('points') }, 'Axis by 2 points'),
      h('button', { title: 'Click a flat face (normal) or a round face (center axis)', onclick: () => app.startPick('face') }, 'Axis from face')));
    const step = Math.pow(10, Math.floor(Math.log10(Math.max(model.radius / 100, 1e-9))));
    const off = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step, value: fmt(u.offset, 4), 'data-role': 'offset' }));
    off.addEventListener('change', () => {
      const v = parseFloat(off.value);
      if (!isFinite(v)) return;
      const delta = v - u.offset; // same delta for all selected units
      app.change('Set offset', units.map((x) => ({ ...uref(x), key: 'offset', value: x === u ? v : x.offset + delta })));
    });
    fsMove.append(field('Offset', off, h('span', {}, model.units.split(' ')[0])));
    const ex = /** @type {HTMLSelectElement} */ (h('select', { title: 'Direction for Explode' },
      ...[['auto', 'Auto (away from center)'], ['+', 'Plus (+)'], ['-', 'Minus (−)'], ['none', 'Do not move']]
        .map(([v, t]) => h('option', { value: v, selected: u.explodeDir === v }, t))));
    ex.addEventListener('change', () => app.change('Explode direction', units.map((x) => ({ ...uref(x), key: 'explodeDir', value: ex.value }))));
    fsMove.append(field('Explode dir', ex));
    fsMove.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.resetSelected() }, 'Reset position'),
      h('button', { onclick: () => app.viewer.fit(ids) }, 'Zoom to'),
      h('button', { onclick: () => app.setVisible(ids, false) }, 'Hide'),
      h('button', { onclick: () => app.isolate() }, 'Isolate')));
    this.el.append(fsMove);

    // ---- Look
    const fsLook = h('fieldset', {}, h('legend', {}, 'Look'));
    const opv = h('span', { class: 'val' }, Math.round(p.opacity * 100) + '%');
    const op = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, value: Math.round(p.opacity * 100) }));
    app.live(op, 'Opacity', () => {
      opv.textContent = op.value + '%';
      return ids.map((id) => ({ kind: 'part', id, key: 'opacity', value: Number(op.value) / 100 }));
    });
    fsLook.append(field('Opacity', op, opv));
    const le = app.liveEdit('Color');
    const mk = (hex) => ids.map((id) => ({ kind: 'part', id, key: 'color', value: hex }));
    const col = colorField(model.displayColor(p), { preview: (v) => le.preview(mk(v)), commit: (v) => le.commit(mk(v)) });
    const clr = h('button', { title: 'Remove the part color (use the group or color mode)', disabled: !parts.some((q) => q && q.color),
      onclick: () => app.change('Clear color', ids.map((id) => ({ kind: 'part', id, key: 'color', value: null }))) }, 'Auto');
    fsLook.append(field('Color', col, clr));
    const cut = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: parts.every((q) => q && q.cut) }));
    cut.indeterminate = !cut.checked && parts.some((q) => q && q.cut);
    cut.addEventListener('change', () => app.change(cut.checked ? 'Cut by section' : 'Not cut by section',
      ids.map((id) => ({ kind: 'part', id, key: 'cut', value: cut.checked }))));
    fsLook.append(field('Section', h('label', { class: 'inline' }, cut, 'Cut by section planes')));
    this.el.append(fsLook);

    // ---- Label
    const fsLab = h('fieldset', {}, h('legend', {}, 'Label'));
    const shown = parts.every((q) => q && model.labelShown(q));
    const show = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: shown }));
    show.addEventListener('change', () => app.markLabels(ids, show.checked));
    fsLab.append(field('Show', h('label', { class: 'inline' }, show, 'Label in 3D view')));
    const txt = /** @type {HTMLTextAreaElement} */ (h('textarea', { rows: 2, disabled: multi, placeholder: p.name }));
    txt.value = p.label.text ?? '';
    txt.addEventListener('keydown', (e) => e.stopPropagation());
    txt.addEventListener('change', () => app.change('Label text', [{ kind: 'part', id: p.id, key: 'label',
      value: { ...p.label, text: txt.value.trim() ? txt.value : null } }]));
    fsLab.append(field('Text', txt));
    const size = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: 6, max: 96, step: 1, value: p.label.size ?? '',
      placeholder: String(model.globals.labels.size) }));
    size.addEventListener('change', () => {
      const v = size.value === '' ? null : Math.max(6, Math.min(96, Number(size.value)));
      app.change('Label size', parts.map((q) => ({ kind: 'part', id: q.id, key: 'label', value: { ...q.label, size: v } })));
    });
    fsLab.append(field('Size', size, h('span', { class: 'note' }, 'px (empty = default)')));
    fsLab.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Automatic label place', onclick: () => app.change('Reset label place',
        parts.map((q) => ({ kind: 'part', id: q.id, key: 'label', value: { ...q.label, dx: null, dy: null } }))) }, 'Auto place'),
      h('button', { title: 'Anchor at the part center', onclick: () => app.change('Reset label anchor',
        parts.map((q) => ({ kind: 'part', id: q.id, key: 'label', value: { ...q.label, anchor: null } }))) }, 'Center anchor'),
      h('button', { title: 'Default text, place and size', onclick: () => app.change('Reset label',
        parts.map((q) => ({ kind: 'part', id: q.id, key: 'label', value: { ...defaultLabel(), show: q.label.show } }))) }, 'Reset label')));
    fsLab.append(h('div', { class: 'note' }, 'Drag a label to move it. Drag the small square at the anchor to move the anchor. Style: Labels tab.'));
    this.el.append(fsLab);
  }

  /** Update only the offset field (fast path during a drag). */
  syncOffset() {
    const { model, selection } = this.app;
    const f = /** @type {HTMLInputElement|null} */ (this.el.querySelector('input[data-role="offset"]'));
    if (!f || !model || !selection.primary) return;
    const p = model.partById.get(selection.primary);
    if (p) f.value = fmt(model.unitOf(p).offset, 4);
  }
}

// Part tab: properties of the selected part(s). Edits go through app.change / app.liveEdit (commands).
import { h, field, fmt } from './dom.js';
import { defaultLabel, HATCH_TYPES } from '../partModel.js';
import { distinctColors } from '../colors.js';
import { liveNum, nudgeInModelUnits } from './numField.js';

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
    const parts = /** @type {import('../partModel.js').Part[]} */ (ids.map((i) => model.partById.get(i)).filter(Boolean));
    const setParts = (label, key, fn) => app.change(label, parts.map((q) => ({ kind: 'part', id: q.id, key, value: fn(q) })));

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

    // ---- Label (first when the user clicked a label)
    const fsLab = h('fieldset', { id: 'labelBox' }, h('legend', {}, 'Label'));
    const shown = parts.every((q) => model.labelShown(q));
    const show = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: shown }));
    show.addEventListener('change', () => app.markLabels(ids, show.checked));
    fsLab.append(field('Show', h('label', { class: 'inline' }, show, 'Label in 3D view')));
    const txt = /** @type {HTMLTextAreaElement} */ (h('textarea', { rows: 3, disabled: multi, placeholder: p.name + ' (part name)' }));
    txt.value = p.label.text ?? '';
    txt.defaultValue = txt.value;
    // The label changes while you type; one undo step when you leave the box.
    const tle = app.liveEdit('Label text');
    const mkText = () => [{ kind: 'part', id: p.id, key: 'label', value: { ...p.label, text: txt.value.trim() ? txt.value : null, show: p.label.show ?? (model.labelShown(p) ? null : true) } }];
    txt.addEventListener('input', () => tle.preview(mkText()));
    txt.addEventListener('change', () => { txt.defaultValue = txt.value; tle.commit(mkText()); if (model.globals.labels.mode === 'off') app.markLabels([p.id], true); });
    txt.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { tle.cancel(); txt.blur(); } });
    fsLab.append(field('Text', txt));
    fsLab.append(h('div', { class: 'note' }, 'Empty = part name. Enter = new line. The label updates while you type.'));
    const size = liveNum(app, 'Label size', (v) => parts.map((q) => ({ kind: 'part', id: q.id, key: 'label', value: { ...q.label, size: v } })),
      { kind: 'px', value: p.label.size ?? null, min: 6, max: 96, step: 1, allowEmpty: true, placeholder: String(model.globals.labels.size) });
    fsLab.append(field('Size', size, h('span', { class: 'note' }, '(empty = default)')));
    fsLab.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Automatic label place', onclick: () => setParts('Reset label place', 'label', (q) => ({ ...q.label, dx: null, dy: null })) }, 'Auto place'),
      h('button', { title: 'Anchor at the part center', onclick: () => setParts('Reset label anchor', 'label', (q) => ({ ...q.label, anchor: null })) }, 'Center anchor'),
      h('button', { title: 'Default text, place and size', onclick: () => setParts('Reset label', 'label', (q) => ({ ...defaultLabel(), show: q.label.show })) }, 'Reset')));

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
    // Start values are fixed now: the model changes while a button repeats.
    const offStart = units.map((x) => x.offset);
    const u0 = u.offset;
    const off = liveNum(app, 'Set offset', (v) => units.map((x, i) => ({ ...uref(x), key: 'offset', value: x === u ? v : offStart[i] + (/** @type {number} */ (v) - u0) })), // same delta for all selected units
      { kind: 'length', value: u.offset });
    off.dataset.role = 'offset';
    fsMove.append(field('Offset', off));
    const tr = /** @type {HTMLSelectElement} */ (h('select', { title: 'Trace line from the start position' },
      ...[['', 'Default (' + (model.globals.traces.show ? 'on' : 'off') + ')'], ['1', 'Show'], ['0', 'Hide']]
        .map(([v, t]) => h('option', { value: v, selected: (p.trace === null || p.trace === undefined ? '' : p.trace ? '1' : '0') === v }, t))));
    tr.addEventListener('change', () => setParts('Trace line', 'trace', () => (tr.value === '' ? null : tr.value === '1')));
    fsMove.append(field('Trace line', tr));
    fsMove.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.resetSelected() }, 'Reset position'),
      h('button', { onclick: () => app.viewer.fit(ids) }, 'Zoom to'),
      h('button', { onclick: () => app.setVisible(ids, false) }, 'Hide'),
      h('button', { onclick: () => app.isolate() }, 'Isolate')));

    // ---- Explode (where the part goes at Explode 100 %)
    const fsEx = h('fieldset', {}, h('legend', {}, 'Explode'));
    const ex = /** @type {HTMLSelectElement} */ (h('select', { title: 'Where the part goes when you explode' },
      ...[['auto', 'Auto (away from center)'], ['+', 'Auto, + side'], ['-', 'Auto, − side'], ['dist', 'Distance (set below)'], ['none', 'Do not move']]
        .map(([v, t]) => h('option', { value: v, selected: u.explodeDir === v }, t))));
    ex.addEventListener('change', () => app.change('Explode mode', units.flatMap((x) => [
      { ...uref(x), key: 'explodeDir', value: ex.value },
      // Distance mode starts from the auto distance, so the part does not jump.
      ...(ex.value === 'dist' && (x.explodeDist === null || x.explodeDist === undefined) ? [{ ...uref(x), key: 'explodeDist', value: model.explodeTarget(x) }] : []),
    ])));
    fsEx.append(field('Mode', ex));
    const tgt = model.explodeTarget(u);
    const dist = liveNum(app, 'Explode distance', (v) => units.flatMap((x) => [{ ...uref(x), key: 'explodeDir', value: 'dist' }, { ...uref(x), key: 'explodeDist', value: v }]),
      { kind: 'length', value: tgt, title: 'Signed distance along the axis at Explode 100 %' });
    fsEx.append(field('Distance', dist));
    const stepIn = liveNum(app, 'Explode step', (v) => units.map((x) => ({ ...uref(x), key: 'explodeStep', value: Math.round(v ?? 0) })),
      { kind: 'int', value: u.explodeStep || 0, min: 0, max: 99, title: 'Order: step 0 moves first, then 1, ...' });
    fsEx.append(field('Step', stepIn, h('span', { class: 'note' }, `of ${model.explodeSteps()} (0 = first)`)));
    fsEx.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Drag the part where it should be when exploded, then click: that place becomes its exploded place', onclick: () => app.setExplodeFromCurrent(units) }, 'Set from current place'),
      h('button', { title: 'Back to the automatic distance', onclick: () => app.change('Explode auto', units.flatMap((x) => [{ ...uref(x), key: 'explodeDir', value: 'auto' }, { ...uref(x), key: 'explodeDist', value: null }])) }, 'Auto')));
    fsEx.append(h('div', { class: 'note' }, 'At Explode 100 % the part is at Offset + Distance. With steps, the slider moves step 0 first, then step 1, ...'));

    // ---- Look
    const fsLook = h('fieldset', {}, h('legend', {}, 'Look'));
    const opv = h('span', { class: 'val' }, Math.round(p.opacity * 100) + '%');
    const op = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, value: Math.round(p.opacity * 100) }));
    app.live(op, 'Opacity', () => {
      opv.textContent = op.value + '%';
      return ids.map((id) => ({ kind: 'part', id, key: 'opacity', value: Number(op.value) / 100 }));
    });
    fsLook.append(field('Opacity', op, opv));
    const autoColor = model.displayColor({ ...p, color: null });
    const allAuto = parts.every((q) => !q.color);
    fsLook.append(field('Color', app.colorEdit('Color', model.displayColor(p),
      (hex) => ids.map((id) => ({ kind: 'part', id, key: 'color', value: hex })),
      { label: 'Default (group or color mode)', color: autoColor, active: allAuto,
        pick: () => app.change('Default color', ids.map((id) => ({ kind: 'part', id, key: 'color', value: null }))) },
      // Auto: a color unlike the nearby parts (each selected part gets its own).
      { distinct: () => distinctColors(model, ids)[0], distinctPick: multi ? () => app.autoColor(ids) : undefined })));
    this.el.append(fsPart);

    // ---- Section (per part)
    const fsSec = h('fieldset', {}, h('legend', {}, 'Section'));
    const cut = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: parts.every((q) => q.cut) }));
    cut.indeterminate = !cut.checked && parts.some((q) => q.cut);
    cut.addEventListener('change', () => setParts(cut.checked ? 'Cut by section' : 'Not cut by section', 'cut', () => cut.checked));
    fsSec.append(field('Cut', h('label', { class: 'inline' }, cut, 'Cut by section planes')));
    const hs = model.hatchOf(p);
    const own = !!p.hatch;
    const hType = /** @type {HTMLSelectElement} */ (h('select', {},
      h('option', { value: '', selected: !own }, 'Default (Section tab)'),
      ...HATCH_TYPES.map(([v, t]) => h('option', { value: v, selected: own && p.hatch?.type === v }, t))));
    const mkHatch = (patch) => (q) => (patch === null ? null : { ...(q.hatch || { type: hs.type, angle: hs.angle, spacing: null, color: hs.color, width: hs.width }), ...patch });
    hType.addEventListener('change', () => setParts('Hatch', 'hatch', mkHatch(hType.value ? { type: hType.value } : null)));
    fsSec.append(field('Hatch', hType));
    if (own) {
      const hatchNum = (label, key, o) => liveNum(app, label, (v) => parts.map((q) => ({ kind: 'part', id: q.id, key: 'hatch', value: mkHatch({ [key]: v })(q) })), o);
      fsSec.append(field('Angle', hatchNum('Hatch angle', 'angle', { kind: 'angle', value: hs.angle })));
      fsSec.append(field('Spacing', hatchNum('Hatch spacing', 'spacing', { kind: 'length', value: p.hatch?.spacing ?? null, min: 1e-6, allowEmpty: true,
        placeholder: fmt(hs.spacing, 2), step: () => nudgeInModelUnits() / 10 })));
      fsSec.append(field('Line width', hatchNum('Hatch width', 'width', { kind: 'px', value: hs.width, min: 0.5, max: 6 })));
      fsSec.append(field('Line color', app.colorEdit('Hatch color', hs.color, (hex) => parts.map((q) => ({ kind: 'part', id: q.id, key: 'hatch', value: mkHatch({ color: hex })(q) })))));
    } else {
      fsSec.append(h('div', { class: 'note' }, `Uses the default: ${hs.on ? hs.type.toUpperCase() + ', ' + fmt(hs.angle, 0) + '°' : 'no hatch'}.`));
    }

    if (this.app._focusLabel) { this.el.append(fsLab, fsMove, fsEx, fsLook, fsSec); } else { this.el.append(fsMove, fsEx, fsLook, fsSec, fsLab); }
    const focus = this.app._focusLabel;
    this.app._focusLabel = null;
    if (focus && !multi) {
      fsLab.scrollIntoView({ block: 'nearest' });
      txt.focus();
      if (focus === 'select') txt.select(); else txt.setSelectionRange(txt.value.length, txt.value.length);
    }
  }

  /** Update only the offset field (fast path during a drag). */
  syncOffset() {
    const { model, selection } = this.app;
    const f = /** @type {any} */ (this.el.querySelector('[data-role="offset"]'));
    if (!f || !model || !selection.primary) return;
    const p = model.partById.get(selection.primary);
    if (p) f.setValue(model.unitOf(p).offset);
  }
}

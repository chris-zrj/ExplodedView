// Part tab: properties of the selected part(s). Edits go through app.change / app.liveEdit (commands).
import { h, field, fmt } from './dom.js';
import { HATCH_TYPES } from '../partModel.js';
import { calloutBox, partCallouts } from './calloutPanel.js';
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
    // Callout box first when a callout is selected.
    const co = model && this.app.callout ? model.calloutById(this.app.callout) : null;
    const focus = this.app._focusCallout;
    this.app._focusCallout = null;
    if (co) {
      const box = calloutBox(this.app, co);
      this.el.append(box.el);
      if (focus) {
        box.text.focus();
        if (focus === 'select') box.text.select(); else box.text.setSelectionRange(box.text.value.length, box.text.value.length);
      }
    }
    if (!model || !selection.ids.size) {
      if (!co) this.el.append(h('div', { class: 'empty' }, model ? 'Select a part in the 3D view or in the list.' : 'No model. Use File > Open.'));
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
    // Color: the button, then where the color comes from (part color, group color or scheme).
    const allAuto = parts.every((q) => !q.color);
    const srcs = [...new Set(parts.map((q) => model.colorSource(q).label))];
    fsLook.append(field('Color', app.colorEdit('Color', model.displayColor(p),
      (hex) => ids.map((id) => ({ kind: 'part', id, key: 'color', value: hex })),
      { label: 'Default (from group / scheme)', color: model.defaultColor(p), active: allAuto,
        pick: () => app.change('Default color', ids.map((id) => ({ kind: 'part', id, key: 'color', value: null }))) },
      // Auto: a color unlike the nearby parts (each selected part gets its own).
      { distinct: () => distinctColors(model, ids)[0], distinctPick: multi ? () => app.autoColor(ids) : undefined })));
    fsLook.append(field('', h('span', { class: 'note color-src', 'data-role': 'color-src' }, srcs.length === 1 ? srcs[0] : 'From: several sources')));
    fsLook.append(h('div', { class: 'btn-row' },
      h('button', { title: 'The selected parts use the group color or the scheme', disabled: allAuto, onclick: () => app.clearPartColors(ids) }, 'Clear part colors'),
      h('button', { title: 'All parts use the group color or the scheme', disabled: !model.parts.some((q) => q.color), onclick: () => app.clearPartColors() }, 'Clear all part colors')));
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

    this.el.append(fsMove, fsEx, fsLook, fsSec, partCallouts(app, p.id));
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

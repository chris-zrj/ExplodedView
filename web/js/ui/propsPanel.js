// Part tab: properties of the selected part(s). Edits go through app.change / app.liveEdit (commands).
import { h, field, fmt, common, mixedSelect, MIXED } from './dom.js';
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
    const fsPart = h('fieldset', {}, h('legend', {}, multi ? `Part (${ids.length} parts, changes apply to all)` : 'Part'));
    const name = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: multi ? '' : p.name, placeholder: multi ? '—' : '', disabled: multi }));
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (v) app.change('Rename', [{ kind: 'part', id: p.id, key: 'name', value: v }]);
    });
    fsPart.append(field('Name', name));
    const gs = mixedSelect([['', '(none)'], .../** @type {[string, string][]} */ ([...model.groups.values()].map((g) => [g.id, g.name]))], common(parts.map((q) => q.group || '')));
    gs.addEventListener('change', () => app.setGroup(ids, gs.value || null));
    fsPart.append(field('Group', gs));
    fsPart.append(h('div', { class: 'note' }, p.treePath));

    // ---- Move
    const fsMove = h('fieldset', {}, h('legend', {}, p.group ? `Move (group "${model.groups.get(p.group)?.name}")` : 'Move'));
    const axSel = mixedSelect([['auto', 'Auto (PCA)'], ['x', 'Global X'], ['y', 'Global Y'], ['z', 'Global Z'], ['custom', 'Custom']], common(units.map((x) => x.axis.mode)));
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
    if (units.length === 1) {
      fsMove.append(h('div', { class: 'note num' }, `dir (${ax.dir.map((v) => fmt(v, 3)).join(', ')})` +
        (u.axis.mode === 'auto' && 'autoSnapped' in u && u.autoSnapped ? ` snap ${String(u.autoSnapped).toUpperCase()}` : '')));
    }
    fsMove.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Click two points on the model', onclick: () => app.startPick('points') }, 'Axis by 2 points'),
      h('button', { title: 'Click a flat face (normal) or a round face (center axis)', onclick: () => app.startPick('face') }, 'Axis from face')));
    // One typed or nudged value sets the offset of all selected units. Different values show empty ("—").
    // Values at render time: the delta steps are relative to these (a live preview changes the model under us).
    const base0 = new Map(units.map((x) => [x.id, x.offset]));
    const offC = common(units.map((x) => x.offset));
    const off = liveNum(app, 'Set offset', (v) => units.map((x) => ({ ...uref(x), key: 'offset', value: v })),
      { kind: 'length', value: offC === MIXED ? null : offC, mixed: offC === MIXED },
      (d) => units.map((x) => ({ ...uref(x), key: 'offset', value: base0.get(x.id) + d })));
    off.dataset.role = 'offset';
    fsMove.append(field('Offset', off));
    const tr = mixedSelect([['', 'Default (' + (model.globals.traces.show ? 'on' : 'off') + ')'], ['1', 'Show'], ['0', 'Hide']],
      common(parts.map((q) => (q.trace === null || q.trace === undefined ? '' : q.trace ? '1' : '0'))), { title: 'Trace line from the start position' });
    tr.addEventListener('change', () => setParts('Trace line', 'trace', () => (tr.value === '' ? null : tr.value === '1')));
    fsMove.append(field('Trace line', tr));
    fsMove.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.resetSelected() }, 'Reset position'),
      h('button', { onclick: () => app.viewer.fit(ids) }, 'Zoom to'),
      h('button', { onclick: () => app.setVisible(ids, false) }, 'Hide'),
      h('button', { onclick: () => app.isolate() }, 'Isolate')));

    // ---- Explode (where the part goes at Explode 100 %)
    const fsEx = h('fieldset', {}, h('legend', {}, 'Explode'));
    const ex = mixedSelect([['auto', 'Auto (away from center)'], ['+', 'Auto, + side'], ['-', 'Auto, − side'], ['dist', 'Distance (set below)'], ['none', 'Do not move']],
      common(units.map((x) => x.explodeDir)), { title: 'Where the part goes when you explode' });
    ex.addEventListener('change', () => app.setExplodeMode(units, ex.value));
    fsEx.append(field('Mode', ex));
    const tgt = common(units.map((x) => model.explodeTarget(x)));
    const baseT = new Map(units.map((x) => [x.id, model.explodeTarget(x)]));
    const dist = liveNum(app, 'Explode distance', (v) => units.flatMap((x) => [{ ...uref(x), key: 'explodeDir', value: 'dist' }, { ...uref(x), key: 'explodeDist', value: v }]),
      { kind: 'length', value: tgt === MIXED ? null : tgt, mixed: tgt === MIXED, title: 'Signed distance along the axis at Explode 100 %' },
      (d) => units.flatMap((x) => [{ ...uref(x), key: 'explodeDir', value: 'dist' }, { ...uref(x), key: 'explodeDist', value: baseT.get(x.id) + d }]));
    fsEx.append(field('Distance', dist));
    // Shown from 1; stored from 0.
    const stepC = common(units.map((x) => x.explodeStep || 0));
    const baseS = new Map(units.map((x) => [x.id, x.explodeStep || 0]));
    const stepIn = liveNum(app, 'Explode step', (v) => units.map((x) => ({ ...uref(x), key: 'explodeStep', value: Math.max(0, Math.round(v ?? 1) - 1) })),
      { kind: 'int', value: stepC === MIXED ? null : stepC + 1, mixed: stepC === MIXED, min: 1, max: 100, title: 'Order: step 1 moves first, then step 2, ...' },
      (d) => units.map((x) => ({ ...uref(x), key: 'explodeStep', value: Math.min(99, Math.max(0, baseS.get(x.id) + Math.round(d))) })));
    fsEx.append(field('Step', stepIn, h('span', { class: 'note' }, `of ${model.explodeSteps()}`)));
    fsEx.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Drag the part where it should be when exploded, then click: that place becomes its exploded place', onclick: () => app.setExplodeFromCurrent(units) }, 'Set from current place'),
      h('button', { title: 'Back to the automatic distance', onclick: () => app.change('Explode auto', units.flatMap((x) => [{ ...uref(x), key: 'explodeDir', value: 'auto' }, { ...uref(x), key: 'explodeDist', value: null }])) }, 'Auto')));
    fsEx.append(h('div', { class: 'note' }, 'At Explode 100 % the part is at Offset + Distance. With steps, the slider moves step 0 first, then step 1, ...'));

    // ---- Look
    const fsLook = h('fieldset', {}, h('legend', {}, 'Look'));
    const opC = common(parts.map((q) => Math.round(q.opacity * 100)));
    const opv = h('span', { class: 'val' }, opC === MIXED ? '—' : opC + '%');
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
    const hType = mixedSelect([['', 'Default (Section tab)'], .../** @type {[string, string][]} */ (HATCH_TYPES)], common(parts.map((q) => (q.hatch ? q.hatch.type : ''))));
    const mkHatch = (patch) => (q) => (patch === null ? null : { ...(q.hatch || { type: hs.type, angle: hs.angle, spacing: null, color: hs.color, width: hs.width }), ...patch });
    hType.addEventListener('change', () => setParts('Hatch', 'hatch', mkHatch(hType.value ? { type: hType.value } : null)));
    fsSec.append(field('Hatch', hType));
    if (own) {
      const hatchNum = (label, key, o) => liveNum(app, label, (v) => parts.map((q) => ({ kind: 'part', id: q.id, key: 'hatch', value: mkHatch({ [key]: v })(q) })), o);
      fsSec.append(field('Angle', hatchNum('Hatch angle', 'angle', { kind: 'angle', value: hs.angle })));
      fsSec.append(field('Spacing', hatchNum('Hatch spacing', 'spacing', { kind: 'length', value: p.hatch?.spacing ?? null, min: 1e-6, allowEmpty: true, digits: 2,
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
    const c = common(this.app.selectedUnits().map((x) => x.offset));
    if (selection.primary) f.setValue(c === MIXED ? null : c);
  }
}

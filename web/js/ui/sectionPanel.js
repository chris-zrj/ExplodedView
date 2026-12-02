// Section tab: up to 3 planes (X, Y, Z), slice or cutaway, caps, hatch, and which parts are cut.
import { h, field } from './dom.js';
import { clone, HATCH_TYPES } from '../partModel.js';

/** @typedef {import('../main.js').App} App */

export class SectionPanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.el = el;
    this.app = app;
  }

  render() {
    const app = this.app;
    const m = app.model;
    this.el.replaceChildren();
    if (!m) { this.el.append(h('div', { class: 'empty' }, 'No model.')); return; }
    const s = m.globals.section;
    const set = (label, patch) => app.setGlobal(label, 'section', patch);
    const grid = m.grid;
    const dec = Math.max(0, Math.round(-Math.log10(grid)));
    const snap = (v) => Math.round(v / grid) * grid;
    const unit = m.units.split(' ')[0];

    const fsP = h('fieldset', {}, h('legend', {}, `Planes (${unit}, grid ${grid.toFixed(dec)})`));
    fsP.append(h('div', { class: 'note' }, 'A plane removes its + side. Flip: the − side.'));
    s.planes.forEach((pl, i) => {
      const k = { x: 0, y: 1, z: 2 }[pl.axis];
      const at = m.planeAt(k, pl);
      // Slider range: the model as it is now (moved parts included).
      const sb = app.viewer.sceneBox();
      const lo = snap(Math.min(sb.min.getComponent(k), at) - m.radius * 0.05), hi = snap(Math.max(sb.max.getComponent(k), at) + m.radius * 0.05);
      const planes = (patch) => { const ps = clone(m.globals.section.planes); Object.assign(ps[i], patch); delete ps[i].pos; return ps; };
      const on = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: pl.on }));
      on.addEventListener('change', () => set(`Section ${pl.axis.toUpperCase()} ${on.checked ? 'on' : 'off'}`, { planes: planes({ on: on.checked, at: snap(at) }) }));
      const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: lo, max: hi, step: grid, value: snap(at) }));
      const num = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step: grid, value: snap(at).toFixed(dec), title: 'Plane position' }));
      const le = app.liveEdit('Move section');
      const mk = (v) => [{ kind: 'global', id: '', key: 'section', value: { ...m.globals.section, planes: planes({ at: snap(v), on: true }) } }];
      slider.addEventListener('input', () => { num.value = snap(Number(slider.value)).toFixed(dec); le.preview(mk(Number(slider.value))); });
      slider.addEventListener('change', () => le.commit(mk(Number(slider.value))));
      num.addEventListener('change', () => { const v = Number(num.value); if (isFinite(v)) app.change('Move section', mk(v)); });
      num.addEventListener('keydown', (e) => e.stopPropagation());
      const flip = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: pl.flip }));
      flip.addEventListener('change', () => set('Flip section', { planes: planes({ flip: flip.checked, at: snap(at) }) }));
      fsP.append(h('div', { class: 'plane-row' },
        h('label', { class: 'inline' }, on, pl.axis.toUpperCase()), slider, num,
        h('label', { class: 'inline', title: 'Remove the other side' }, flip, 'Flip')));
      fsP.append(h('div', { class: 'plane-btns' },
        h('button', { class: 'small', title: 'Plane through the origin (0)', onclick: () => app.change('Section at origin', mk(0)) }, 'Origin'),
        h('button', { class: 'small', title: 'Plane through the model center', onclick: () => app.change('Section at center', mk(m.center[k])) }, 'Center'),
        h('button', { class: 'small', title: 'Look straight at this plane', onclick: () => app.viewer.lookAlong([k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0]) }, 'Look at')));
    });
    const showPl = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: app.viewer.options.showPlanes }));
    showPl.addEventListener('change', () => app.setViewOption({ showPlanes: showPl.checked }));
    fsP.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline', title: 'Outline of the active planes (not in screenshots unless set in Output)' }, showPl, 'Show planes in the view'),
      h('button', { class: 'small', onclick: () => set('Section off', { planes: m.globals.section.planes.map((p) => ({ ...p, on: false })) }) }, 'All off')));
    this.el.append(fsP);

    const fsM = h('fieldset', {}, h('legend', {}, 'Mode and caps'));
    const mode = (val, text, title) => {
      const r = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'secmode', checked: s.mode === val }));
      r.addEventListener('change', () => set('Section mode', { mode: val }));
      return h('label', { class: 'inline', title }, r, text);
    };
    fsM.append(h('div', { class: 'btn-row' },
      mode('slice', 'Slice', 'Each plane cuts away its side'),
      mode('cutaway', 'Cutaway (corner)', 'Only the region that all planes cut is removed')));
    const caps = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: s.caps }));
    caps.addEventListener('change', () => set('Section caps', { caps: caps.checked }));
    fsM.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline', title: 'Fill the cut faces so parts look solid' }, caps, 'Solid caps')));
    fsM.append(field('Cap color', app.colorEdit('Cap color', s.capColor || '#c03030',
      (x) => [{ kind: 'global', id: '', key: 'section', value: { ...m.globals.section, capColor: x } }],
      { label: 'Automatic (part color)', color: '#a0a0a0', active: !s.capColor, pick: () => set('Cap color', { capColor: '' }) })));
    this.el.append(fsM);

    // Default hatch (parts can have their own hatch in the Part tab).
    const hd = s.hatch;
    const setH = (label, patch) => set(label, { hatch: { ...m.globals.section.hatch, ...patch } });
    const fsH = h('fieldset', {}, h('legend', {}, 'Hatch (default for all parts)'));
    const hon = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: hd.on }));
    hon.addEventListener('change', () => setH('Hatch', { on: hon.checked }));
    fsH.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline' }, hon, 'Hatch the caps')));
    const ht = /** @type {HTMLSelectElement} */ (h('select', {}, ...HATCH_TYPES.filter(([v]) => v !== 'none').map(([v, t]) => h('option', { value: v, selected: hd.type === v }, t))));
    ht.addEventListener('change', () => setH('Hatch type', { type: ht.value, on: true }));
    fsH.append(field('Pattern', ht));
    const ang = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step: 15, value: hd.angle }));
    ang.addEventListener('change', () => setH('Hatch angle', { angle: Number(ang.value) || 0 }));
    fsH.append(field('Angle', ang, h('span', {}, '°')));
    const sp = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step: 'any', min: 0, value: hd.spacing ?? '', placeholder: 'auto ' + (m.radius / 25).toFixed(1) }));
    sp.addEventListener('change', () => setH('Hatch spacing', { spacing: sp.value === '' ? null : Math.max(1e-6, Number(sp.value)) }));
    fsH.append(field('Spacing', sp, h('span', {}, unit)));
    const wd = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step: 0.5, min: 0.5, max: 6, value: hd.width }));
    wd.addEventListener('change', () => setH('Hatch width', { width: Math.max(0.5, Math.min(6, Number(wd.value) || 1)) }));
    fsH.append(field('Line width', wd, h('span', {}, 'px')));
    fsH.append(field('Line color', app.colorEdit('Hatch color', hd.color, (x) => [{ kind: 'global', id: '', key: 'section', value: { ...m.globals.section, hatch: { ...m.globals.section.hatch, color: x } } }])));
    const vary = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: hd.vary }));
    vary.addEventListener('change', () => setH('Hatch vary', { vary: vary.checked }));
    fsH.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline', title: 'Next parts get 90° turned and closer lines, as on a drawing' }, vary, 'Vary angle and spacing between parts')));
    this.el.append(fsH);

    const fsS = h('fieldset', {}, h('legend', {}, 'Parts to cut'));
    const nCut = m.parts.filter((p) => p.cut).length;
    fsS.append(h('div', { class: 'note' }, `${nCut} of ${m.parts.length} parts are cut. The others stay whole.`));
    const ids = [...app.selection.ids];
    fsS.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.setCut(m.parts.map((p) => p.id), true) }, 'Cut all'),
      h('button', { disabled: !ids.length, onclick: () => app.setCut(m.parts.map((p) => p.id), false, ids) }, 'Cut selected only'),
      h('button', { disabled: !ids.length, onclick: () => app.setCut(ids, false) }, 'Keep selected whole')));
    this.el.append(fsS);
  }
}

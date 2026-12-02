// Section tab: up to 3 planes (X, Y, Z), slice or cutaway, caps, and which parts are cut.
import { h, field, fmt } from './dom.js';
import { colorField } from './colorField.js';
import { sectionCoord } from '../scene.js';
import { clone } from '../partModel.js';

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

    const fsP = h('fieldset', {}, h('legend', {}, 'Planes'));
    fsP.append(h('div', { class: 'note' }, 'Each plane removes the part on its + side (Flip: the − side).'));
    s.planes.forEach((pl, i) => {
      const k = { x: 0, y: 1, z: 2 }[pl.axis];
      const on = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: pl.on }));
      const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 1000, value: Math.round(pl.pos * 1000) }));
      const num = /** @type {HTMLInputElement} */ (h('input', { type: 'number', step: 'any', value: fmt(sectionCoord(m, k, pl.pos), 3), title: 'Plane position (' + m.units.split(' ')[0] + ')' }));
      const flip = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: pl.flip }));
      const planes = (patch) => { const ps = clone(m.globals.section.planes); Object.assign(ps[i], patch); return ps; };
      on.addEventListener('change', () => set(`Section ${pl.axis.toUpperCase()} ${on.checked ? 'on' : 'off'}`, { planes: planes({ on: on.checked }) }));
      flip.addEventListener('change', () => set('Flip section', { planes: planes({ flip: flip.checked }) }));
      const le = app.liveEdit('Move section');
      const mk = (t) => [{ kind: 'global', id: '', key: 'section', value: { ...m.globals.section, planes: planes({ pos: t, on: true }) } }];
      slider.addEventListener('input', () => {
        const t = Number(slider.value) / 1000;
        num.value = fmt(sectionCoord(m, k, t), 3);
        le.preview(mk(t));
      });
      slider.addEventListener('change', () => le.commit(mk(Number(slider.value) / 1000)));
      num.addEventListener('change', () => {
        const val = Number(num.value);
        if (!isFinite(val)) return;
        const t = (val - (m.center[k] - m.radius)) / (2 * m.radius);
        app.change('Move section', mk(Math.max(-0.5, Math.min(1.5, t))));
      });
      fsP.append(h('div', { class: 'plane-row' }, h('label', { class: 'inline' }, on, pl.axis.toUpperCase()), slider, num,
        h('label', { class: 'inline', title: 'Remove the other side' }, flip, 'Flip')));
    });
    this.el.append(fsP);

    const fsM = h('fieldset', {}, h('legend', {}, 'Mode'));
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
    const capCustom = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!s.capColor }));
    const capCol = colorField(s.capColor || '#c03030', { commit: (x) => set('Cap color', { capColor: x }) });
    capCustom.addEventListener('change', () => set('Cap color', { capColor: capCustom.checked ? '#c03030' : '' }));
    fsM.append(field('Cap color', h('label', { class: 'inline' }, capCustom, 'One color'), capCustom.checked ? capCol : h('span', { class: 'note' }, '(part color)')));
    this.el.append(fsM);

    const fsS = h('fieldset', {}, h('legend', {}, 'Parts to cut'));
    const nCut = m.parts.filter((p) => p.cut).length;
    fsS.append(h('div', { class: 'note' }, `${nCut} of ${m.parts.length} parts are cut. Other parts stay whole.`));
    const ids = [...app.selection.ids];
    fsS.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.setCut(m.parts.map((p) => p.id), true) }, 'Cut all'),
      h('button', { disabled: !ids.length, onclick: () => app.setCut(m.parts.map((p) => p.id), false, ids) }, 'Cut selected only'),
      h('button', { disabled: !ids.length, onclick: () => app.setCut(ids, false) }, 'Do not cut selected')));
    fsS.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => set('Section off', { planes: m.globals.section.planes.map((p) => ({ ...p, on: false })) }) }, 'All planes off')));
    this.el.append(fsS);
  }
}

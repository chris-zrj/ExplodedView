// Labels tab: which labels show, text style, box and leader style.
import { h, field } from './dom.js';
import { colorField } from './colorField.js';

/** @typedef {import('../main.js').App} App */

const FONTS = ['Tahoma', 'Verdana', 'Arial', 'Segoe UI', 'Helvetica', 'Times New Roman', 'Georgia', 'Courier New', 'Consolas', 'Lucida Console'];

export class LabelPanel {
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
    const st = m.globals.labels;
    const set = (label, patch) => app.setGlobal(label, 'labels', patch);
    const color = (label, key) => {
      const le = app.liveEdit(label);
      const mk = (x) => [{ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, [key]: x } }];
      return colorField(st[key], { preview: (x) => le.preview(mk(x)), commit: (x) => le.commit(mk(x)), cancel: le.cancel });
    };
    const select = (key, opts, label) => {
      const s = /** @type {HTMLSelectElement} */ (h('select', {}, ...opts.map(([v, t]) => h('option', { value: v, selected: st[key] === v }, t))));
      s.addEventListener('change', () => set(label, { [key]: s.value }));
      return s;
    };

    const fsW = h('fieldset', {}, h('legend', {}, 'Show'));
    fsW.append(field('Labels', select('mode', [['off', 'Off'], ['all', 'All visible parts'], ['marked', 'Marked parts only']], 'Label mode')));
    const ids = [...app.selection.ids];
    fsW.append(h('div', { class: 'btn-row' },
      h('button', { disabled: !ids.length, onclick: () => app.markLabels(ids, true) }, 'Mark selected'),
      h('button', { disabled: !ids.length, onclick: () => app.markLabels(ids, false) }, 'Unmark selected')));
    fsW.append(h('div', { class: 'btn-row' },
      h('button', { onclick: () => app.change('Auto place labels', (ids.length ? ids : m.parts.map((p) => p.id)).map((id) => {
        const p = /** @type {any} */ (m.partById.get(id));
        return { kind: 'part', id, key: 'label', value: { ...p.label, dx: null, dy: null } };
      })) }, ids.length ? 'Auto place selected' : 'Auto place all')));
    this.el.append(fsW);

    const fsT = h('fieldset', {}, h('legend', {}, 'Text'));
    const font = /** @type {HTMLSelectElement} */ (h('select', {}, ...FONTS.map((f) => h('option', { value: f, selected: st.font === f, style: { fontFamily: f } }, f))));
    if (!FONTS.includes(st.font)) font.append(h('option', { value: st.font, selected: true }, st.font));
    font.addEventListener('change', () => set('Label font', { font: font.value }));
    fsT.append(field('Font', font));
    const size = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: 6, max: 96, step: 1, value: st.size }));
    size.addEventListener('change', () => set('Label size', { size: Math.max(6, Math.min(96, Number(size.value) || 12)) }));
    const bold = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: st.bold }));
    bold.addEventListener('change', () => set('Label bold', { bold: bold.checked }));
    fsT.append(field('Size', size, h('span', {}, 'px'), h('label', { class: 'inline' }, bold, 'Bold')));
    fsT.append(field('Color', color('Label text color', 'text')));
    this.el.append(fsT);

    const fsB = h('fieldset', {}, h('legend', {}, 'Box'));
    fsB.append(field('Style', select('box', [['box', 'Box'], ['underline', 'Underline'], ['none', 'Text only']], 'Label box')));
    const bgOn = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: st.bgOn }));
    bgOn.addEventListener('change', () => set('Label fill', { bgOn: bgOn.checked }));
    fsB.append(field('Fill', h('label', { class: 'inline' }, bgOn, 'On'), color('Label fill', 'bg')));
    fsB.append(field('Border', color('Label border', 'border')));
    const bw = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: 0, max: 8, step: 0.5, value: st.borderWidth ?? 1 }));
    bw.addEventListener('change', () => set('Label border width', { borderWidth: Math.max(0, Math.min(8, Number(bw.value) || 0)) }));
    bw.addEventListener('keydown', (e) => e.stopPropagation());
    fsB.append(field('Line weight', bw, h('span', {}, 'px (0 = none)')));
    this.el.append(fsB);

    const fsL = h('fieldset', {}, h('legend', {}, 'Leader line'));
    fsL.append(field('Color', color('Leader color', 'leader')));
    const lw = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: 0.5, max: 8, step: 0.5, value: st.leaderWidth }));
    lw.addEventListener('change', () => set('Leader width', { leaderWidth: Math.max(0.5, Math.min(8, Number(lw.value) || 1)) }));
    fsL.append(field('Width', lw, h('span', {}, 'px')));
    fsL.append(field('End', select('end', [['dot', 'Dot'], ['arrow', 'Arrow'], ['none', 'None']], 'Leader end')));
    this.el.append(fsL);
    this.el.append(h('div', { class: 'note' }, 'Click a label to edit its text in the Part tab. Drag a label to move it. Select its part and drag the small square to move the anchor.'));
  }
}

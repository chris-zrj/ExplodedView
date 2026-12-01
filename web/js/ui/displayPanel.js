// Right panel: display options, section plane and camera bookmarks.
import { h, field } from './dom.js';

/** @typedef {import('../main.js').App} App */

export class DisplayPanel {
  /** @param {HTMLElement} displayEl @param {HTMLElement} sectionEl @param {App} app */
  constructor(displayEl, sectionEl, app) {
    this.app = app;
    this.displayEl = displayEl;
    this.sectionEl = sectionEl;
    /** @type {{name: string, camera: any}[]} */ this.bookmarks = [];
    this._buildDisplay();
    this._buildSection();
  }

  _buildDisplay() {
    const app = this.app;
    const el = this.displayEl;
    // Color mode
    this.mode = /** @type {HTMLSelectElement} */ (h('select', {},
      ...[['step', 'From STEP'], ['part', 'By part'], ['group', 'By group'], ['axis', 'By axis'], ['single', 'Single color']]
        .map(([v, t]) => h('option', { value: v }, t))));
    this.mode.addEventListener('change', () => app.change('Color mode', [{ kind: 'global', id: '', key: 'colorMode', value: this.mode.value }]));
    this.single = /** @type {HTMLInputElement} */ (h('input', { type: 'color', value: '#8fa3bf', title: 'Single color' }));
    // Picking a single color also turns on the "Single color" mode.
    app.live(this.single, 'Single color', () => [
      { kind: 'global', id: '', key: 'singleColor', value: this.single.value },
      { kind: 'global', id: '', key: 'colorMode', value: 'single' },
    ]);
    el.append(field('Color mode', this.mode, this.single));
    el.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Remove all per-part colors and use "From STEP"', onclick: () => app.resetColors() }, 'Reset colors')));

    // Global opacity
    this.gopv = h('span', { class: 'val' }, '100%');
    this.gop = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, value: 100 }));
    app.live(this.gop, 'Global opacity', () => {
      this.gopv.textContent = this.gop.value + '%';
      return [{ kind: 'global', id: '', key: 'globalOpacity', value: Number(this.gop.value) / 100 }];
    });
    el.append(field('All opacity', this.gop, this.gopv));

    // View toggles (not undoable: they do not change the model)
    const tog = (label, key, title) => {
      const b = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!app.viewer.options[key], title }));
      b.addEventListener('change', () => app.viewer.setOptions({ [key]: b.checked }));
      return h('label', { class: 'inline', title }, b, label);
    };
    el.append(h('div', { class: 'btn-row' },
      tog('Edges', 'edges', 'Show part edges'),
      tog('Labels', 'labels', 'Part names in 3D'),
      tog('Leaders', 'leaders', 'Lines from the start position'),
      tog('Axes', 'helpers', 'Axis arrows of selected parts')));
  }

  _buildSection() {
    const app = this.app;
    const el = this.sectionEl;
    const on = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const axis = /** @type {HTMLSelectElement} */ (h('select', {}, ...['x', 'y', 'z'].map((a) => h('option', { value: a, selected: a === 'z' }, a.toUpperCase()))));
    const pos = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 1000, value: 500 }));
    const flip = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const upd = () => app.viewer.setSection({ enabled: on.checked, axis: axis.value, pos: Number(pos.value) / 1000, flip: flip.checked });
    for (const c of [on, axis, flip]) c.addEventListener('change', upd);
    pos.addEventListener('input', upd);
    el.append(field('Section', h('label', { class: 'inline' }, on, 'On'), axis, h('label', { class: 'inline' }, flip, 'Flip')));
    el.append(field('Position', pos));

    // Camera bookmarks
    const nameIn = /** @type {HTMLInputElement} */ (h('input', { type: 'text', placeholder: 'View name' }));
    this.bmList = h('div');
    el.append(h('div', { class: 'sub-title', style: { marginTop: '10px' } }, 'Camera bookmarks'));
    el.append(h('div', { class: 'field' }, nameIn, h('div', { class: 'ctl' },
      h('button', { onclick: () => {
        this.bookmarks.push({ name: nameIn.value.trim() || 'View ' + (this.bookmarks.length + 1), camera: app.viewer.getCameraState() });
        nameIn.value = '';
        this.renderBookmarks();
      } }, 'Save view'))));
    el.append(this.bmList);
    el.append(h('div', { class: 'btn-row' }, ...['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'].map((v) =>
      h('button', { class: 'small', onclick: () => app.viewer.setView(/** @type {any} */ (v)) }, v[0].toUpperCase() + v.slice(1)))));
  }

  renderBookmarks() {
    this.bmList.replaceChildren(...this.bookmarks.map((b, i) => h('div', { class: 'grow-item' },
      h('span', { class: 'name', title: 'Go to this view', onclick: () => this.app.viewer.setCameraState(b.camera) }, b.name),
      h('button', { class: 'small', onclick: () => this.app.viewer.setCameraState(b.camera) }, 'Go'),
      h('button', { class: 'small', title: 'Delete', onclick: () => { this.bookmarks.splice(i, 1); this.renderBookmarks(); } }, '×'))));
    if (!this.bookmarks.length) this.bmList.append(h('div', { class: 'note' }, 'No saved views.'));
  }

  /** Show the model values in the controls. */
  sync() {
    const m = this.app.model;
    if (!m) return;
    this.mode.value = m.globals.colorMode;
    this.single.value = m.globals.singleColor;
    this.gop.value = String(Math.round(m.globals.globalOpacity * 100));
    this.gopv.textContent = this.gop.value + '%';
  }
}

// View tab: colors, opacity, edges, traces, render quality, theme and camera.
import { h, field } from './dom.js';
import { colorField } from './colorField.js';

/** @typedef {import('../main.js').App} App */

export class DisplayPanel {
  /** @param {HTMLElement} el @param {HTMLElement} camEl @param {App} app */
  constructor(el, camEl, app) {
    this.app = app;
    this.el = el;
    this.camEl = camEl;
    /** @type {{name: string, camera: any}[]} */ this.bookmarks = [];
    this.render();
    this._buildCamera();
  }

  render() {
    const app = this.app;
    const m = app.model;
    const v = app.viewer;
    const o = v.options;
    const el = this.el;
    el.replaceChildren();

    // ---- Color
    const fsCol = h('fieldset', {}, h('legend', {}, 'Color'));
    const mode = /** @type {HTMLSelectElement} */ (h('select', { disabled: !m },
      ...[['step', 'From STEP'], ['part', 'By part'], ['group', 'By group'], ['axis', 'By axis'], ['single', 'Single color']]
        .map(([val, t]) => h('option', { value: val, selected: m && m.globals.colorMode === val }, t))));
    mode.addEventListener('change', () => app.change('Color mode', [{ kind: 'global', id: '', key: 'colorMode', value: mode.value }]));
    fsCol.append(field('Mode', mode));
    const le = app.liveEdit('Single color');
    const mk = (hex) => [{ kind: 'global', id: '', key: 'singleColor', value: hex }, { kind: 'global', id: '', key: 'colorMode', value: 'single' }];
    fsCol.append(field('Single', colorField(m ? m.globals.singleColor : '#8fa3bf', { preview: (x) => le.preview(mk(x)), commit: (x) => le.commit(mk(x)) })));
    fsCol.append(h('div', { class: 'note' }, 'Part color > painted group color > mode. Parts not in a group keep the STEP color in "By group".'));
    fsCol.append(h('div', { class: 'btn-row' }, h('button', { onclick: () => app.resetColors(), disabled: !m }, 'Reset all colors')));
    const gopv = h('span', { class: 'val' }, Math.round((m ? m.globals.globalOpacity : 1) * 100) + '%');
    const gop = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, value: Math.round((m ? m.globals.globalOpacity : 1) * 100) }));
    app.live(gop, 'Global opacity', () => {
      gopv.textContent = gop.value + '%';
      return [{ kind: 'global', id: '', key: 'globalOpacity', value: Number(gop.value) / 100 }];
    });
    fsCol.append(field('All opacity', gop, gopv));
    el.append(fsCol);

    // ---- Edges (view option, not undoable)
    const fsE = h('fieldset', {}, h('legend', {}, 'Edges'));
    const chk = (label, key, title) => {
      const b = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!o[key] }));
      b.addEventListener('change', () => app.setViewOption({ [key]: b.checked }));
      return h('label', { class: 'inline', title }, b, label);
    };
    fsE.append(h('div', { class: 'btn-row' }, chk('Show edges', 'edges', 'B-rep edges'), chk('Tangent edges', 'tangentEdges', 'Edges where faces meet smoothly (fillet borders)')));
    const ew = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: 0.5, max: 6, step: 0.1, value: o.edgeWidth }));
    ew.addEventListener('change', () => app.setViewOption({ edgeWidth: Math.max(0.5, Math.min(6, Number(ew.value) || 1)) }));
    fsE.append(field('Width', ew, h('span', {}, 'px')));
    fsE.append(field('Color', colorField(o.edgeColor, { preview: (x) => v.setOptions({ edgeColor: x }), commit: (x) => app.setViewOption({ edgeColor: x }) })));
    el.append(fsE);

    // ---- Traces (model setting, undoable)
    const fsT = h('fieldset', {}, h('legend', {}, 'Trace lines (start to current position)'));
    if (m) {
      const t = m.globals.traces;
      const tShow = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: t.show }));
      tShow.addEventListener('change', () => app.setGlobal('Traces', 'traces', { show: tShow.checked }));
      const tDash = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: t.dashed }));
      tDash.addEventListener('change', () => app.setGlobal('Trace style', 'traces', { dashed: tDash.checked }));
      fsT.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline' }, tShow, 'Show'), h('label', { class: 'inline' }, tDash, 'Dashed')));
      const tw = /** @type {HTMLInputElement} */ (h('input', { type: 'number', min: 0.5, max: 8, step: 0.5, value: t.width }));
      tw.addEventListener('change', () => app.setGlobal('Trace width', 'traces', { width: Math.max(0.5, Math.min(8, Number(tw.value) || 1)) }));
      fsT.append(field('Width', tw, h('span', {}, 'px')));
      const tle = app.liveEdit('Trace color');
      const tmk = (x) => [{ kind: 'global', id: '', key: 'traces', value: { ...m.globals.traces, color: x } }];
      fsT.append(field('Color', colorField(t.color, { preview: (x) => tle.preview(tmk(x)), commit: (x) => tle.commit(tmk(x)) })));
    } else fsT.append(h('div', { class: 'note' }, 'No model.'));
    el.append(fsT);

    // ---- Quality and look
    const fsQ = h('fieldset', {}, h('legend', {}, 'Quality and look'));
    fsQ.append(h('div', { class: 'btn-row' }, chk('Supersample (smoother, slower)', 'supersample', 'Render at 2x the screen resolution')));
    fsQ.append(h('div', { class: 'btn-row' }, chk('Axis arrows of selected parts', 'helpers', 'Axis line and arrow')));
    const q = /** @type {HTMLSelectElement} */ (h('select', {},
      ...[['draft', 'Draft (fast)'], ['normal', 'Normal'], ['fine', 'Fine (smooth fillets)']]
        .map(([val, t]) => h('option', { value: val, selected: app.meshQuality === val }, t))));
    q.addEventListener('change', () => app.setMeshQuality(/** @type {any} */ (q.value)));
    fsQ.append(field('Mesh', q, h('button', { onclick: () => app.reload(), disabled: !app.canReload(), title: 'Read the file again with this mesh quality. Your edits stay.' }, 'Reload')));
    fsQ.append(field('Background', colorField(app.viewBg || '#' + v.background.getHexString(), { preview: (x) => v.setBackground(x), commit: (x) => app.setViewBackground(x) }),
      h('button', { class: 'small', title: 'Theme default', onclick: () => app.setViewBackground('') }, 'Def.')));
    const th = /** @type {HTMLSelectElement} */ (h('select', {}, h('option', { value: 'classic' }, 'Classic (light)'), h('option', { value: 'dark' }, 'Classic (dark)')));
    th.value = document.documentElement.dataset.theme || 'classic';
    th.addEventListener('change', () => app.applyTheme(th.value));
    fsQ.append(field('Theme', th));
    el.append(fsQ);
  }

  _buildCamera() {
    const app = this.app;
    const el = this.camEl;
    const fs = h('fieldset', {}, h('legend', {}, 'Camera'));
    fs.append(h('div', { class: 'btn-row' }, ...['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'].map((v) =>
      h('button', { class: 'small', onclick: () => app.viewer.setView(/** @type {any} */ (v)) }, v[0].toUpperCase() + v.slice(1)))));
    const nameIn = /** @type {HTMLInputElement} */ (h('input', { type: 'text', placeholder: 'View name' }));
    nameIn.addEventListener('keydown', (e) => e.stopPropagation());
    fs.append(h('div', { class: 'field' }, nameIn, h('div', { class: 'ctl' },
      h('button', { onclick: () => {
        this.bookmarks.push({ name: nameIn.value.trim() || 'View ' + (this.bookmarks.length + 1), camera: app.viewer.getCameraState() });
        nameIn.value = '';
        this.renderBookmarks();
      } }, 'Save view'))));
    this.bmList = h('div');
    fs.append(this.bmList);
    el.append(fs);
  }

  renderBookmarks() {
    this.bmList.replaceChildren(...this.bookmarks.map((b, i) => h('div', { class: 'grow-item' },
      h('span', { class: 'name' }, b.name),
      h('button', { class: 'small', onclick: () => this.app.viewer.setCameraState(b.camera) }, 'Go'),
      h('button', { class: 'small', title: 'Delete', onclick: () => { this.bookmarks.splice(i, 1); this.renderBookmarks(); } }, 'Del'))));
    if (!this.bookmarks.length) this.bmList.append(h('div', { class: 'note' }, 'No saved views.'));
  }
}

// Display tab (colors, edges, traces, quality, theme) and Camera tab (projection, views, model frame, scale, saved views).
import { h, field, fmt } from './dom.js';
import { colorField } from './colorField.js';
import { numField } from './numField.js';
import { LINE_TYPES } from '../partModel.js';
import { THEMES } from '../themes.js';
import { BUTTON_ACTIONS, DEFAULT_SPEED, MAX_SPEED, MIN_SPEED } from '../spacemouse.js';

/** @typedef {import('../main.js').App} App */

const UPS = [['+Z', [0, 0, 1], [0, -1, 0]], ['+Y', [0, 1, 0], [0, 0, 1]], ['+X', [1, 0, 0], [0, -1, 0]],
  ['−Z', [0, 0, -1], [0, 1, 0]], ['−Y', [0, -1, 0], [0, 0, -1]], ['−X', [-1, 0, 0], [0, 1, 0]]];

export class DisplayPanel {
  /** @param {HTMLElement} el @param {HTMLElement} camEl @param {App} app */
  constructor(el, camEl, app) {
    this.app = app;
    this.el = el;
    this.camEl = camEl;
    /** @type {{name: string, camera: any}[]} */ this.bookmarks = [];
    this.bmList = h('div');
    this.render();
  }

  render() {
    const app = this.app;
    const m = app.model;
    const v = app.viewer;
    const o = v.options;
    const el = this.el;
    el.replaceChildren();
    const chk = (label, key, title) => {
      const b = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!o[key] }));
      b.addEventListener('change', () => app.setViewOption({ [key]: b.checked }));
      return h('label', { class: 'inline', title }, b, label);
    };
    const num = (value, o, onChange) => numField({ value, ...o, onCommit: (v) => onChange(/** @type {number} */ (v)) });

    // ---- Color
    const fsCol = h('fieldset', {}, h('legend', {}, 'Color'));
    const scheme = m ? m.globals.colorScheme : 'step';
    const mode = /** @type {HTMLSelectElement} */ (h('select', { disabled: !m, 'data-role': 'color-scheme', title: 'Color of the parts that have no part color and no group color' },
      ...[['step', 'From STEP'], ['distinct', 'Distinct (by part)'], ['axis', 'By axis'], ['single', 'Single color']]
        .map(([val, t]) => h('option', { value: val, selected: scheme === val }, t))));
    mode.addEventListener('change', () => app.change('Color scheme', [{ kind: 'global', id: '', key: 'colorScheme', value: mode.value }]));
    fsCol.append(field('Scheme', mode));
    const sameName = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!(m && m.globals.colorSameName), disabled: !m || scheme !== 'distinct' }));
    sameName.addEventListener('change', () => app.change('Same name color', [{ kind: 'global', id: '', key: 'colorSameName', value: sameName.checked }]));
    fsCol.append(h('div', { class: 'field' }, h('span', {}), h('label', { class: 'inline', title: 'In the Distinct scheme: parts with the same name get the same color' }, sameName, 'Same name, same color')));
    fsCol.append(field('Single', app.colorEdit('Single color', m ? m.globals.singleColor : '#8fa3bf',
      (x) => [{ kind: 'global', id: '', key: 'singleColor', value: x }, { kind: 'global', id: '', key: 'colorScheme', value: 'single' }])));
    fsCol.append(h('div', { class: 'note' }, 'Order: part color, then group color, then the scheme. Set a part color in the Part tab, a group color in the Groups list.'));
    fsCol.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Another arrangement of the automatic colors (Distinct scheme, Auto distinct)',
        onclick: () => app.change('Shuffle colors', [{ kind: 'global', id: '', key: 'colorSeed', value: 1 + Math.floor(Math.random() * 1e9) }]), disabled: !m }, 'Shuffle colors'),
      h('button', { title: 'All parts use the group color or the scheme', onclick: () => app.clearPartColors(), disabled: !m }, 'Clear all part colors'),
      h('button', { title: 'Clear part and group colors; scheme From STEP', onclick: () => app.resetColors(), disabled: !m }, 'Reset all colors')));
    const gopv = h('span', { class: 'val' }, Math.round((m ? m.globals.globalOpacity : 1) * 100) + '%');
    const gop = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, value: Math.round((m ? m.globals.globalOpacity : 1) * 100) }));
    app.live(gop, 'Global opacity', () => {
      gopv.textContent = gop.value + '%';
      return [{ kind: 'global', id: '', key: 'globalOpacity', value: Number(gop.value) / 100 }];
    });
    fsCol.append(field('All opacity', gop, gopv));
    el.append(fsCol);

    // ---- Edges (view option)
    const fsE = h('fieldset', {}, h('legend', {}, 'Edges'));
    fsE.append(h('div', { class: 'btn-row' }, chk('Show edges', 'edges', 'B-rep edges'), chk('Tangent edges', 'tangentEdges', 'Edges where faces meet smoothly (fillet borders)')));
    fsE.append(field('Width', num(o.edgeWidth, { kind: 'px', min: 0.5, max: 6, step: 0.1 }, (x) => app.setViewOption({ edgeWidth: Math.max(0.5, Math.min(6, x || 1)) }))));
    const oldEdge = o.edgeColor;
    fsE.append(field('Color', colorField(o.edgeColor, { preview: (x) => v.setOptions({ edgeColor: x }), commit: (x) => app.setViewOption({ edgeColor: x }), cancel: () => v.setOptions({ edgeColor: oldEdge }) })));
    el.append(fsE);

    // ---- Trace lines (model setting, undoable)
    const fsT = h('fieldset', {}, h('legend', {}, 'Trace lines (ASME Y14.2)'));
    if (m) {
      const t = m.globals.traces;
      const setT = (label, patch) => app.setGlobal(label, 'traces', patch);
      const tShow = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: t.show }));
      tShow.addEventListener('change', () => setT('Traces', { show: tShow.checked }));
      fsT.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline', title: 'Default for parts; each part can override it (Part tab)' }, tShow, 'Show for all parts (default)')));
      const type = /** @type {HTMLSelectElement} */ (h('select', {}, ...Object.entries(LINE_TYPES).map(([k, d]) => h('option', { value: k, selected: t.type === k }, d.name))));
      type.addEventListener('change', () => setT('Trace type', { type: type.value }));
      fsT.append(field('Line type', type));
      const weight = /** @type {HTMLSelectElement} */ (h('select', {},
        h('option', { value: '1.3', selected: Math.abs(t.width - 1.3) < 0.01 }, 'Thin 0.35 mm'),
        h('option', { value: '2.6', selected: Math.abs(t.width - 2.6) < 0.01 }, 'Thick 0.7 mm'),
        h('option', { value: '', selected: ![1.3, 2.6].some((w) => Math.abs(t.width - w) < 0.01) }, 'Custom')));
      const tw = num(t.width, { kind: 'px', min: 0.5, max: 8, step: 0.1 }, (x) => setT('Trace width', { width: Math.max(0.5, Math.min(8, x || 1)) }));
      tw.classList.add('compact');
      weight.addEventListener('change', () => { if (weight.value) setT('Trace width', { width: Number(weight.value) }); });
      fsT.append(field('Weight', weight, tw));
      fsT.append(field('Dash size', num(t.scale, { kind: 'ratio', min: 0.1, max: 10, unit: '' }, (x) => setT('Trace dash size', { scale: Math.max(0.1, Math.min(10, x || 1)) })),
        h('span', { class: 'note' }, 'x (1 = 96 dpi)')));
      const behind = /** @type {HTMLSelectElement} */ (h('select', {},
        ...[['hide', 'Hide'], ['hidden', 'Show as hidden line'], ['show', 'Show (no hiding)']].map(([val, n]) => h('option', { value: val, selected: t.behind === val }, n))));
      behind.addEventListener('change', () => setT('Trace behind parts', { behind: behind.value }));
      fsT.append(field('Behind parts', behind));
      fsT.append(field('Color', app.colorEdit('Trace color', t.color, (x) => [{ kind: 'global', id: '', key: 'traces', value: { ...m.globals.traces, color: x } }])));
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
    const oldBg = '#' + v.background.getHexString();
    fsQ.append(field('Background', colorField(app.viewBg || oldBg, { preview: (x) => v.setBackground(x), commit: (x) => app.setViewBackground(x), cancel: () => v.setBackground(oldBg),
      auto: { label: 'Theme default', color: oldBg, active: !app.viewBg, pick: () => app.setViewBackground('') } })));
    const th = /** @type {HTMLSelectElement} */ (h('select', {}, ...THEMES.map((t) => h('option', { value: t.id }, t.name))));
    th.value = document.documentElement.dataset.theme || 'classic';
    th.addEventListener('change', () => app.applyTheme(th.value));
    fsQ.append(field('Theme', th));
    el.append(fsQ);
  }

  renderCamera() {
    const app = this.app;
    const m = app.model;
    const v = app.viewer;
    const o = v.options;
    const el = this.camEl;
    el.replaceChildren();
    const chk = (label, key, title) => {
      const b = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!o[key] }));
      b.addEventListener('change', () => app.setViewOption({ [key]: b.checked }));
      return h('label', { class: 'inline', title }, b, label);
    };
    const num = (value, o, onChange) => numField({ value, ...o, onCommit: (v) => onChange(/** @type {number} */ (v)) });

    // ---- Camera
    const fsC = h('fieldset', {}, h('legend', {}, 'Camera'));
    const proj = /** @type {HTMLSelectElement} */ (h('select', { disabled: o.fixedScale },
      h('option', { value: 'persp', selected: o.projection === 'persp' && !o.fixedScale }, 'Perspective'),
      h('option', { value: 'ortho', selected: o.projection === 'ortho' || o.fixedScale }, 'Orthographic')));
    proj.addEventListener('change', () => app.setViewOption({ projection: proj.value }));
    fsC.append(field('Projection', proj));
    fsC.append(h('div', { class: 'btn-row' },
      h('button', { disabled: !m, title: 'Space: large view selector', onclick: () => app.viewCube.toggle() }, 'View cube…'),
      h('button', { disabled: !m, onclick: () => app.startPick('normal') }, 'Normal to face…')));
    fsC.append(h('div', { class: 'btn-row' }, ...['front', 'back', 'left', 'right', 'top', 'bottom', 'iso'].map((x) =>
      h('button', { class: 'small', disabled: !m, onclick: () => v.setView(x) }, x[0].toUpperCase() + x.slice(1)))));
    const cube = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!app.viewCube.visible }));
    cube.addEventListener('change', () => app.setCubeVisible(cube.checked));
    const tri = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: app.annotations.showTriad }));
    tri.addEventListener('change', () => app.setTriad(tri.checked));
    fsC.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline' }, cube, 'Small view cube'),
      h('label', { class: 'inline', title: 'Bottom-left corner, never in screenshots' }, tri, 'Axis indicator')));
    el.append(fsC);
    el.append(this._spaceBox());

    // ---- Model frame (per model, saved in the session)
    const fsF = h('fieldset', {}, h('legend', {}, 'Model orientation'));
    if (m) {
      const f = m.globals.viewFrame;
      const cur = UPS.findIndex(([, u]) => u.every((x, i) => x === f.up[i]));
      const up = /** @type {HTMLSelectElement} */ (h('select', {}, ...UPS.map(([n], i) => h('option', { value: i, selected: i === cur }, n + ' up')),
        ...(cur < 0 ? [h('option', { selected: true, value: -1 }, 'Custom')] : [])));
      up.addEventListener('change', () => { const u = UPS[Number(up.value)]; if (u) app.setFrame(u[1], u[2]); });
      fsF.append(field('Up axis', up));
      fsF.append(h('div', { class: 'note num' }, `front (${f.front.map((x) => fmt(x, 3)).join(', ')})`));
      fsF.append(h('div', { class: 'btn-row' },
        h('button', { title: 'The direction you look from now becomes Front', onclick: () => app.frameFrontFromView() }, 'Front = this view'),
        h('button', { onclick: () => app.setFrame([0, 0, 1], [0, -1, 0]) }, 'Reset')));
      fsF.append(h('div', { class: 'note' }, 'Standard views and the view cube use these axes. Use it for models made in another axis system.'));
    } else fsF.append(h('div', { class: 'note' }, 'No model.'));
    el.append(fsF);

    // ---- Image scale (view preference, the same for all models)
    const fsS = h('fieldset', {}, h('legend', {}, 'Image scale'));
    const lock = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: o.fixedScale }));
    lock.addEventListener('change', () => app.setViewOption({ fixedScale: lock.checked, projection: 'ortho' }));
    fsS.append(h('div', { class: 'btn-row' }, h('label', { class: 'inline', title: 'Orthographic view, zoom locked: the same scale for every model' }, lock, 'Fixed scale (orthographic, zoom locked)')));
    const a = num(o.scaleA, { kind: 'ratio', min: 0.001 }, (x) => app.setViewOption({ scaleA: Math.max(0.001, x || 1) }));
    const b = num(o.scaleB, { kind: 'ratio', min: 0.001 }, (x) => app.setViewOption({ scaleB: Math.max(0.001, x || 1) }));
    a.classList.add('compact'); b.classList.add('compact');
    fsS.append(field('Scale', a, h('span', {}, ':'), b));
    const dpi = num(o.dpi, { kind: 'dpi', min: 10, max: 2400 }, (x) => app.setViewOption({ dpi: Math.max(10, Math.min(2400, x || 96)) }));
    fsS.append(field('Print dpi', dpi));
    const ppu = v.fixedPxPerUnit();
    const unit = m ? m.units.split(' ')[0] : 'mm';
    fsS.append(h('div', { class: 'note num' }, `= ${fmt(ppu, 3)} px per ${unit} in the image at 1x`));
    fsS.append(h('div', { class: 'btn-row' }, h('button', { disabled: !m, title: 'Take the scale of the current view', onclick: () => {
      const cur = (1 / v.worldPerPx()) * v.basePixelRatio();
      const mm = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }[unit] || 1;
      app.setViewOption({ fixedScale: true, projection: 'ortho', scaleA: Number((cur * 25.4 / (o.dpi * mm)).toPrecision(4)), scaleB: 1 });
    } }, 'From current view')));
    fsS.append(h('div', { class: 'note' }, 'Screenshot scale 2x gives twice the pixels per unit. Print at the dpi above to get the drawing scale.'));
    el.append(fsS);

    // ---- Bookmarks
    const fsB = h('fieldset', {}, h('legend', {}, 'Saved views'));
    const nameIn = /** @type {HTMLInputElement} */ (h('input', { type: 'text', placeholder: 'View name' }));
    nameIn.addEventListener('keydown', (e) => e.stopPropagation());
    fsB.append(h('div', { class: 'field' }, nameIn, h('div', { class: 'ctl' },
      h('button', { onclick: () => {
        this.bookmarks.push({ name: nameIn.value.trim() || 'View ' + (this.bookmarks.length + 1), camera: v.getCameraState() });
        nameIn.value = '';
        this.renderBookmarks();
      } }, 'Save view'))));
    fsB.append(this.bmList);
    el.append(fsB);
    this.renderBookmarks();
  }

  /** SpaceMouse box of the Camera tab. */
  _spaceBox() {
    const sm = this.app.spacemouse;
    const st = sm.settings;
    const fs = h('fieldset', {}, h('legend', {}, 'SpaceMouse'));
    const status = h('div', { class: 'note', 'data-role': 'sm-status' });
    const btn = /** @type {HTMLButtonElement} */ (h('button', { 'data-role': 'sm-connect', disabled: !sm.supported }));
    btn.addEventListener('click', () => (sm.connected ? sm.disconnect() : sm.connect()));
    const raw = h('div', { class: 'note num', 'data-role': 'sm-rawtext' });
    const showRaw = () => {
      raw.hidden = !st.raw;
      if (st.raw) raw.textContent = 'Move ' + sm.axes.slice(0, 3).join(' ') + ' | Turn ' + sm.axes.slice(3).join(' ') + ' | Buttons ' + sm.buttons.toString(2);
    };
    const sync = () => {
      status.textContent = sm.statusText();
      btn.textContent = sm.connected ? 'Disconnect' : 'Connect';
      showRaw();
    };
    sync();
    // The panel is rebuilt on each tab show: drop the old listeners.
    if (this._smAbort) this._smAbort.abort();
    this._smAbort = new AbortController();
    sm.addEventListener('state', sync, { signal: this._smAbort.signal });
    sm.addEventListener('raw', showRaw, { signal: this._smAbort.signal });
    fs.append(h('div', { class: 'btn-row' }, btn), status);
    fs.append(h('div', { class: 'note' }, 'First time: click Connect and choose the device. The browser remembers it.'));
    const speed = numField({ value: st.speed, kind: 'ratio', min: MIN_SPEED, max: MAX_SPEED, step: 1, onCommit: (x) => sm.set({ speed: Math.max(MIN_SPEED, Math.min(MAX_SPEED, /** @type {number} */ (x) || DEFAULT_SPEED)) }) });
    speed.input.setAttribute('data-role', 'sm-speed');
    fs.append(field('Speed', speed));
    const chk = (label, key, title) => {
      const b = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!st[key], 'data-role': 'sm-' + key }));
      b.addEventListener('change', () => sm.set({ [key]: b.checked }));
      return h('label', { class: 'inline', title }, b, label);
    };
    fs.append(h('div', { class: 'btn-row' }, chk('Rotation', 'rotate', 'Turn the model with the cap'), chk('Pan / zoom', 'panzoom', 'Move and zoom with the cap'),
      chk('One axis at a time', 'dominant', 'Only the strongest axis moves')));
    fs.append(h('div', { class: 'btn-row' }, chk('Ignore mouse wheel while the SpaceMouse moves', 'ignoreWheel', '3DxWare sends wheel events to the browser. They would add jumps to the zoom')));
    const inv = (label, off) => h('div', { class: 'btn-row' }, h('span', { class: 'note' }, label),
      ...['X', 'Y', 'Z'].map((n, i) => {
        const b = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: !!st.invert[off + i], 'data-role': `sm-inv${off + i}` }));
        b.addEventListener('change', () => { const a = [...sm.settings.invert]; a[off + i] = b.checked; sm.set({ invert: a }); });
        return h('label', { class: 'inline', title: 'Invert ' + label + ' ' + n }, b, n);
      }));
    fs.append(h('div', { class: 'note' }, 'Invert:'), inv('Move', 0), inv('Turn', 3));
    const sel = (label, key) => {
      const s = /** @type {HTMLSelectElement} */ (h('select', { 'data-role': 'sm-' + key }, ...BUTTON_ACTIONS.map(([v, t]) => h('option', { value: v, selected: st[key] === v }, t))));
      s.addEventListener('change', () => sm.set({ [key]: s.value }));
      return field(label, s);
    };
    fs.append(sel('Button 1', 'button1'), sel('Button 2', 'button2'));
    fs.append(h('div', { class: 'btn-row' }, chk('Show raw values', 'raw', 'Live values of the 6 axes and the buttons, to test a device')), raw);
    fs.append(h('div', { class: 'note' }, 'Push the cap: the model moves that way. Twist or tilt it: the model turns. The pivot is the selected parts, or the model center.'));
    fs.append(h('div', { class: 'note' }, '3DxWare also sends mouse wheel events to the browser. While the cap moves, the app ignores the wheel, so the zoom stays smooth. The normal mouse wheel works when the cap is at rest. If the page still scrolls, set the Chrome or Edge profile in 3DxWare to "Disabled".'));
    return fs;
  }

  renderBookmarks() {
    this.bmList.replaceChildren(...this.bookmarks.map((b, i) => h('div', { class: 'grow-item' },
      h('span', { class: 'name' }, b.name),
      h('button', { class: 'small', onclick: () => this.app.viewer.setCameraState(b.camera) }, 'Go'),
      h('button', { class: 'small', title: 'Delete', onclick: () => { this.bookmarks.splice(i, 1); this.renderBookmarks(); } }, 'Del'))));
    if (!this.bookmarks.length) this.bmList.append(h('div', { class: 'note' }, 'No saved views.'));
  }
}

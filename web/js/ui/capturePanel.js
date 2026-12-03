// Screenshot options, the thumbnail strip, ZIP download and WebM recording.
import { h, field, $ } from './dom.js';
import { colorField } from './colorField.js';
import { captureCanvas, downloadBlob, copyPng, zipShots, shotFileName, recordWebM } from '../screenshot.js';

/** @typedef {import('../main.js').App} App */
/** @typedef {import('../screenshot.js').Shot} Shot */

export class CapturePanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.app = app;
    /** @type {Shot[]} */ this.shots = [];
    this.scale = /** @type {HTMLSelectElement} */ (h('select', {}, ...[1, 2, 4].map((s) => h('option', { value: s }, s + 'x'))));
    this.transparent = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    this.bgValue = '#ffffff';
    this.helpers = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: true }));
    this.labels = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: true }));
    const fs = h('fieldset', {}, h('legend', {}, 'Screenshot'));
    fs.append(field('Scale', this.scale));
    fs.append(field('Transparent', h('label', { class: 'inline' }, this.transparent, 'No background')));
    fs.append(field('Background', colorField(this.bgValue, { commit: (x) => { this.bgValue = x; } })));
    fs.append(field('Overlays', h('label', { class: 'inline', title: 'Axis arrows and trace lines' }, this.helpers, 'Arrows, traces')));
    this.planes = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    this.selHl = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    fs.append(field('', h('label', { class: 'inline', title: 'Callout labels (when labels are on)' }, this.labels, 'Labels'),
      h('label', { class: 'inline', title: 'Outlines of the section planes' }, this.planes, 'Section planes')));
    fs.append(field('', h('label', { class: 'inline', title: 'Blue highlight and glow of the selected parts' }, this.selHl, 'Selection highlight')));
    fs.append(h('div', { class: 'note' }, 'The view cube and the axis indicator are never in screenshots.'));
    fs.append(h('div', { class: 'btn-row' },
      h('button', { class: 'primary', onclick: () => this.capture() }, 'Capture (P)'),
      h('button', { onclick: () => this.capture('download') }, 'Download PNG'),
      h('button', { onclick: () => this.capture('copy') }, 'Copy')));
    el.append(fs);
    // Video
    this.secs = /** @type {HTMLSelectElement} */ (h('select', {}, ...[4, 6, 10].map((s) => h('option', { value: s }, s + ' s'))));
    this.recBtn = /** @type {HTMLButtonElement} */ (h('button', { onclick: () => this.record() }, 'Record explode (WebM)'));
    const fv = h('fieldset', {}, h('legend', {}, 'Video'));
    this.vmode = /** @type {HTMLSelectElement} */ (h('select', {}, h('option', { value: 'both' }, 'Explode, then assemble'), h('option', { value: 'out' }, 'Explode only'), h('option', { value: 'in' }, 'Assemble only')));
    fv.append(field('Motion', this.vmode));
    fv.append(field('Length', this.secs));
    fv.append(h('div', { class: 'btn-row' }, this.recBtn));
    fv.append(h('div', { class: 'note' }, 'The video uses the explode distances and steps (Explode tab).'));
    /** The Video box. The Explode tab shows it. */
    this.videoEl = fv;

    $('btnZip').addEventListener('click', () => this.downloadZip());
    $('btnClearShots').addEventListener('click', () => { this.shots.forEach((s) => URL.revokeObjectURL(s.url)); this.shots = []; this.renderStrip(); });
  }

  /** @param {'download'|'copy'} [then] */
  async capture(then) {
    const app = this.app;
    if (!app.model) { app.status('Open a model first.'); return; }
    try {
      const res = await captureCanvas(app.viewer, {
        scale: Number(this.scale.value), transparent: this.transparent.checked,
        background: this.bgValue, helpers: this.helpers.checked, labels: this.labels.checked, planes: this.planes.checked, selection: this.selHl.checked,
      }, app.annotations);
      const time = new Date();
      /** @type {Shot} */
      const shot = { ...res, name: shotFileName(app.model.fileName, time), url: URL.createObjectURL(res.blob), camera: app.viewer.getCameraState(), time };
      this.shots.push(shot);
      this.renderStrip();
      let msg = `Captured ${shot.width} × ${shot.height}${res.clamped ? ' (size limited by the GPU)' : ''}`;
      if (then === 'download') downloadBlob(shot.blob, shot.name);
      if (then === 'copy') { await copyPng(shot.blob); msg += ', copied'; }
      app.status(msg + '.');
    } catch (e) {
      app.status('Capture failed: ' + (/** @type {any} */ (e).message || e));
    }
  }

  renderStrip() {
    const list = $('thumbList');
    // The strip is always there, so the 3D view keeps its size (same framing for every shot).
    $('shotCount').textContent = this.shots.length ? `(${this.shots.length})` : '';
    list.replaceChildren(...this.shots.map((s, i) => h('div', { class: 'thumb', title: s.name },
      h('img', { src: s.url, alt: s.name }),
      h('span', { class: 'dim' }, `${s.width}x${s.height}`),
      h('div', { class: 'tb' },
        h('button', { title: 'Download PNG', onclick: () => downloadBlob(s.blob, s.name) }, 'Save'),
        h('button', { title: 'Copy to clipboard', onclick: () => copyPng(s.blob).then(() => this.app.status('Copied.'), (e) => this.app.status(e.message)) }, 'Copy'),
        h('button', { title: 'Restore this camera view', onclick: () => this.app.viewer.setCameraState(s.camera) }, 'View'),
        h('button', { title: 'Delete', onclick: () => { URL.revokeObjectURL(s.url); this.shots.splice(i, 1); this.renderStrip(); } }, 'X')))));
    if (!this.shots.length) list.append(h('div', { class: 'note shots-empty' }, 'No screenshots yet. Capture (P) puts them here. Hover a picture: Save, Copy, View (camera), X (delete).'));
    $('btnZip').disabled = $('btnClearShots').disabled = !this.shots.length;
    list.scrollLeft = list.scrollWidth;
  }

  async downloadZip() {
    if (!this.shots.length) return;
    try {
      const blob = await zipShots(this.shots);
      const name = shotFileName(this.app.model ? this.app.model.fileName : 'screenshots', new Date(), 'zip');
      downloadBlob(blob, name);
    } catch (e) {
      this.app.status('ZIP failed: ' + /** @type {any} */ (e).message);
    }
  }

  /** Record explode (0 -> max) then assemble (max -> 0). */
  async record() {
    const app = this.app;
    if (!app.model) return;
    app._stopPlay('commit'); // Play would move the explode value during the video
    const model = app.model;
    const start = model.globals.explode;
    const peak = start > 0.05 ? start : 1;
    this.recBtn.disabled = true;
    app.status('Recording…');
    try {
      const blob = await recordWebM(app.viewer.renderer.domElement, (t) => {
        // 0..0.1 hold, 0.1..0.5 explode, 0.5..0.6 hold, 0.6..1 assemble
        const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
        const mode = this.vmode.value;
        // both: hold, explode, hold, assemble. out / in: hold, move, hold.
        const e = mode === 'out' ? ease((t - 0.08) / 0.8) : mode === 'in' ? 1 - ease((t - 0.08) / 0.8)
          : t < 0.5 ? ease((t - 0.1) / 0.4) : 1 - ease((t - 0.6) / 0.4);
        model.globals.explode = peak * e;
        app.viewer.updateAll();
      }, Number(this.secs.value), (on) => { app.viewer.continuous = on; });
      model.globals.explode = start;
      app.viewer.updateAll();
      downloadBlob(blob, shotFileName(model.fileName, new Date(), 'webm'));
      app.status('Video saved.');
    } catch (e) {
      model.globals.explode = start;
      app.viewer.updateAll();
      app.status('Recording failed: ' + /** @type {any} */ (e).message);
    } finally {
      this.recBtn.disabled = false;
    }
  }
}

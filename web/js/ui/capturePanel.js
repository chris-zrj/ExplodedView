// Screenshot options, the thumbnail strip, ZIP download and WebM recording.
import { h, field, $ } from './dom.js';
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
    this.bg = /** @type {HTMLInputElement} */ (h('input', { type: 'color', value: '#ffffff' }));
    this.helpers = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: true }));
    el.append(field('Scale', this.scale));
    el.append(field('Background', h('label', { class: 'inline' }, this.transparent, 'Transparent'), this.bg));
    el.append(field('Overlays', h('label', { class: 'inline', title: 'Axis arrows and leader lines' }, this.helpers, 'Arrows + leaders')));
    el.append(h('div', { class: 'note' }, 'Labels are in the image when "Labels" is on.'));
    el.append(h('div', { class: 'btn-row' },
      h('button', { class: 'primary', onclick: () => this.capture() }, 'Capture (P)'),
      h('button', { onclick: () => this.capture('download') }, 'Download PNG'),
      h('button', { onclick: () => this.capture('copy') }, 'Copy')));
    // Video
    this.secs = /** @type {HTMLSelectElement} */ (h('select', {}, ...[4, 6, 10].map((s) => h('option', { value: s }, s + ' s'))));
    this.recBtn = /** @type {HTMLButtonElement} */ (h('button', { onclick: () => this.record() }, 'Record explode WebM'));
    el.append(h('div', { class: 'sub-title', style: { marginTop: '10px' } }, 'Video'));
    el.append(field('Length', this.secs, this.recBtn));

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
        background: this.bg.value, helpers: this.helpers.checked,
      });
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
    $('thumbs').hidden = this.shots.length === 0;
    list.replaceChildren(...this.shots.map((s, i) => h('div', { class: 'thumb', title: s.name },
      h('img', { src: s.url, alt: s.name }),
      h('span', { class: 'dim' }, `${s.width}×${s.height}`),
      h('div', { class: 'tb' },
        h('button', { title: 'Download', onclick: () => downloadBlob(s.blob, s.name) }, '⬇'),
        h('button', { title: 'Copy', onclick: () => copyPng(s.blob).then(() => this.app.status('Copied.'), (e) => this.app.status(e.message)) }, '⧉'),
        h('button', { title: 'Restore this camera view', onclick: () => this.app.viewer.setCameraState(s.camera) }, '👁'),
        h('button', { title: 'Delete', onclick: () => { URL.revokeObjectURL(s.url); this.shots.splice(i, 1); this.renderStrip(); } }, '✕')))));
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
    const model = app.model;
    const start = model.globals.explode;
    const peak = start > 0.05 ? start : 1;
    this.recBtn.disabled = true;
    app.status('Recording…');
    try {
      const blob = await recordWebM(app.viewer.renderer.domElement, (t) => {
        // 0..0.1 hold, 0.1..0.5 explode, 0.5..0.6 hold, 0.6..1 assemble
        const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
        const e = t < 0.5 ? ease((t - 0.1) / 0.4) : 1 - ease((t - 0.6) / 0.4);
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

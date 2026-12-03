// Screenshot options, the thumbnail strip, ZIP download and WebM recording.
import { h, field, $ } from './dom.js';
import { colorField } from './colorField.js';
import { timingView } from './timing.js';
import { estimateVideoBytes, formatBytes } from '../videoSize.js';
import { videoSegments, videoLength, videoValueAt } from '../videoPlan.js';
import { captureCanvas, downloadBlob, copyPng, zipShots, shotFileName, recordVideo, CanceledError, LIMITS } from '../screenshot.js';

/** @typedef {import('../main.js').App} App */
/** @typedef {import('../screenshot.js').Shot} Shot */

/** Video scale choices (1x = size of the 3D view). */
export const VIDEO_SCALES = [0.25, 0.5, 0.75, 1, 1.5, 2];
const WEBM_FPS = [10, 15, 20, 25, 30, 60, 120];
const GIF_FPS = [10, 15, 20, 25, 30, 50];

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
    // Time = Play Speed, and the pause: the same settings as in the Explode box (see ./timing.js).
    this.timing = timingView(app, { speedLabel: 'Time', onChange: () => this.showLength() });
    this.secs = this.timing.speed;
    this.secs.dataset.role = 'video-secs';
    this.lenNote = h('div', { class: 'note', 'data-role': 'video-length' });
    this.memNote = h('div', { class: 'note', 'data-role': 'video-big' });
    /** @type {AbortController|null} */ this.abort = null;
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.abort) { e.preventDefault(); e.stopPropagation(); this.cancel(); } }, true);
    this.recBtn = /** @type {HTMLButtonElement} */ (h('button', { onclick: () => this.record() }, 'Record WebM'));
    const fv = h('fieldset', {}, h('legend', {}, 'Video'));
    this.vmode = /** @type {HTMLSelectElement} */ (h('select', {}, h('option', { value: 'both' }, 'Explode, then assemble'), h('option', { value: 'out' }, 'Explode only'), h('option', { value: 'in' }, 'Assemble only')));
    this.vmode.addEventListener('change', () => this.showLength());
    fv.append(field('Motion', this.vmode));
    fv.append(...this.timing.fields);
    const sel = (opts, def) => /** @type {HTMLSelectElement} */ (h('select', {}, ...opts.map(([v, t]) => h('option', { value: v, selected: v === def }, t))));
    this.vformat = sel([['webm', 'WebM'], ['gif', 'GIF']], 'webm');
    this.vfps = sel(WEBM_FPS.map((f) => [String(f), String(f)]), '30');
    this.vscale = sel(VIDEO_SCALES.map((x) => [String(x), x + 'x']), '1');
    this.vtransparent = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    this.fpsNote = h('div', { class: 'note' });
    this.loadVideoPrefs();
    this.vformat.addEventListener('change', () => this.formatChanged());
    for (const el of [this.vfps, this.vscale, this.vtransparent]) el.addEventListener('change', () => { this.saveVideoPrefs(); this.showLength(); });
    window.addEventListener('resize', () => this.showLength());
    fv.append(field('Format', this.vformat));
    fv.append(field('FPS', this.vfps));
    fv.append(this.fpsNote);
    fv.append(field('Scale', this.vscale));
    fv.append(field('Transparent', h('label', { class: 'inline' }, this.vtransparent, 'No background')));
    this.formatChanged(true);
    fv.append(this.lenNote, this.memNote);
    fv.append(h('div', { class: 'btn-row' }, this.recBtn));
    fv.append(h('div', { class: 'note' }, 'The video uses the explode distances and steps (Explode tab). Time is the Speed of Play: seconds for one motion.'));
    fv.append(h('div', { class: 'note', 'data-role': 'video-overlay-note' }, 'The video uses the overlay options of the Screenshot box (Output tab): callouts, arrows and traces, section planes, selection highlight.'));
    fv.append(h('div', { class: 'note' }, 'Scale 1x is the size of the 3D view. Big scales make big files and use more memory.'));
    fv.append(h('div', { class: 'note' }, 'GIF has 256 colors and on/off transparency, so edges on a transparent background are hard. Transparent WebM plays in Chrome, Edge and Firefox. Many players and editors show black.'));
    /** The Video box. The Explode tab shows it. */
    this.videoEl = fv;
    this.showLength();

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

  /** Video length in seconds: one motion (Time = Play Speed), or two for "Explode, then assemble", plus the pauses when they are on. */
  videoSeconds() { return videoLength(this.segments()); }

  segments() { return videoSegments(/** @type {'out'|'in'|'both'} */ (this.vmode.value), this.app.playSeconds, this.app.pauseSeconds()); }

  /** Size of the 3D view in pixels (scale 1x). */
  viewSize() {
    const c = this.app.viewer.renderer.domElement, k = this.app.viewer.basePixelRatio();
    return { width: Math.round(c.clientWidth * k), height: Math.round(c.clientHeight * k) };
  }

  /** Estimated size and memory use of the video that the settings make. */
  videoInfo() {
    const segs = this.segments(), seconds = videoLength(segs);
    const holds = segs.filter((g) => g.from === g.to);
    const fps = Number(this.vfps.value), scale = Number(this.vscale.value), format = /** @type {'webm'|'gif'} */ (this.vformat.value);
    const { width, height } = this.viewSize();
    const holdSeconds = holds.reduce((a, g) => a + g.dur, 0);
    const bytes = estimateVideoBytes({ format, fps, scale, width, height, seconds, transparent: this.vtransparent.checked, holdSeconds, holds: holds.length });
    const pictures = Math.max(2, Math.round((seconds - holdSeconds) * fps) + 1) + holds.length;
    const raw = width * height * scale * scale * 4 * pictures;
    return { seconds, bytes, big: raw > (format === 'gif' ? LIMITS.gifKeepBytes : LIMITS.webmKeepBytes), format };
  }

  showLength() {
    const i = this.videoInfo();
    this.lenNote.textContent = `Video length: ${+i.seconds.toFixed(2)} s, about ${formatBytes(i.bytes)} (estimate).`;
    this.memNote.textContent = !i.big ? '' : i.format === 'gif'
      ? 'This GIF is big. It takes about 2 times as long to make.'
      : 'This video is big. It is recorded live, so the timing can be uneven. Use a smaller scale or fewer FPS.';
  }

  loadVideoPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem('ev.video') || '{}');
      if (p.format === 'gif' || p.format === 'webm') this.vformat.value = p.format;
      this.fillFps();
      if ([...this.vfps.options].some((o) => o.value === String(p.fps))) this.vfps.value = String(p.fps);
      if (VIDEO_SCALES.includes(p.scale)) this.vscale.value = String(p.scale);
      this.vtransparent.checked = !!p.transparent;
    } catch { /* no storage: keep defaults */ }
  }

  saveVideoPrefs() {
    try {
      localStorage.setItem('ev.video', JSON.stringify({ format: this.vformat.value, fps: Number(this.vfps.value),
        scale: Number(this.vscale.value), transparent: this.vtransparent.checked }));
    } catch { /* ignore */ }
  }

  /** Fill the FPS list for the format. GIF has 50 fps as maximum. */
  fillFps() {
    const list = this.vformat.value === 'gif' ? GIF_FPS : WEBM_FPS;
    const cur = this.vfps.value;
    this.vfps.replaceChildren(...list.map((f) => h('option', { value: String(f) }, String(f))));
    this.vfps.value = list.includes(Number(cur)) ? cur : (Number(cur) > 50 ? '50' : '30');
  }

  /** @param {boolean} [init] */
  formatChanged(init) {
    const gif = this.vformat.value === 'gif';
    const was = Number(this.vfps.value);
    this.fillFps();
    this.fpsNote.textContent = gif && was > 50 ? 'GIF: 50 fps max.' : '';
    if (!this.abort) this.recBtn.textContent = gif ? 'Record GIF' : 'Record WebM';
    if (!init) { this.saveVideoPrefs(); this.showLength(); }
  }

  /** True while a video is recorded. */
  get recording() { return !!this.abort; }

  /** Stop a running recording (Cancel button or Esc). Nothing is saved. */
  cancel() { this.abort?.abort(); }

  /** Record a video: frame by frame, so the result does not depend on the speed of the computer. */
  async record() {
    const app = this.app;
    if (!app.model) return;
    if (this.abort) { this.cancel(); return; } // the button is "Cancel" while recording
    app._stopPlay('commit'); // Play would move the explode value during the video
    const model = app.model;
    const start = model.globals.explode;
    const peak = start > 0.05 ? start : 1;
    const format = /** @type {'webm'|'gif'} */ (this.vformat.value);
    const fps = Number(this.vfps.value);
    const segs = this.segments(), len = videoLength(segs);
    const ctl = new AbortController();
    this.abort = ctl;
    this.recBtn.textContent = 'Cancel';
    this.recBtn.title = 'Stop the recording (Esc). Nothing is saved.';
    app.status('Recording…');
    try {
      const { blob } = await recordVideo(app.viewer, {
        scale: Number(this.vscale.value), transparent: this.vtransparent.checked, background: this.bgValue,
        helpers: this.helpers.checked, labels: this.labels.checked, planes: this.planes.checked, selection: this.selHl.checked,
      }, app.annotations, {
        format, fps, frames: Math.round(len * fps) + 1, signal: ctl.signal,
        progress: (m) => app.status(m),
        // t goes from 0 to 1 over the whole video. Pauses hold the value.
        setT: (t) => {
          model.globals.explode = peak * videoValueAt(segs, t * len);
          app.viewer.updateAll();
        },
        frameKey: (t) => videoValueAt(segs, t * len),
      });
      downloadBlob(blob, shotFileName(model.fileName, new Date(), format));
      app.status('Video saved.');
    } catch (e) {
      app.status(e instanceof CanceledError ? 'Recording canceled.' : 'Recording failed: ' + /** @type {any} */ (e).message);
    } finally {
      model.globals.explode = start;
      app.viewer.updateAll();
      this.abort = null;
      this.recBtn.textContent = this.vformat.value === 'gif' ? 'Record GIF' : 'Record WebM';
      this.recBtn.title = '';
    }
  }
}

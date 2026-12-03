// Screenshots of the 3D canvas only (no UI panels), plus WebM recording.

/**
 * @typedef {{scale: number, transparent: boolean, background: string, helpers: boolean}} CaptureOptions
 * @typedef {{blob: Blob, width: number, height: number, name: string, url: string, camera: any, time: Date}} Shot
 */

/** <model>_<YYYYMMDD-HHMMSS>.png  @param {string} model @param {Date} d @param {string} [ext] */
export function shotFileName(model, d, ext = 'png') {
  const p = (n) => String(n).padStart(2, '0');
  const base = (model || 'model').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
  return `${base}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

/**
 * Render the scene at scale x the canvas pixel size into a 2D canvas.
 * The 3D image is copied to the 2D canvas right after the render (same task), so
 * preserveDrawingBuffer is not necessary. Then the callout labels are drawn on top.
 * @param {import('./scene.js').Viewer} viewer
 * @param {CaptureOptions & {labels?: boolean, planes?: boolean, selection?: boolean}} opt
 * @param {import('./annotations.js').Annotations|null} [annotations]
 * @param {HTMLCanvasElement} [reuse] draw into this canvas (cleared first) instead of a new one
 * @returns {{canvas: HTMLCanvasElement, width: number, height: number, clamped: boolean}}
 */
export function renderFrame(viewer, opt, annotations = null, reuse) {
  const r = viewer.renderer;
  const canvas = r.domElement;
  const oldRatio = r.getPixelRatio();
  const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
  // Base size: CSS size x device ratio (without supersampling), so sizes do not change with it.
  const base = viewer.basePixelRatio();
  const baseW = Math.round(cssW * base), baseH = Math.round(cssH * base);
  const want = { w: Math.round(baseW * opt.scale), h: Math.round(baseH * opt.scale) };
  const oldBg = viewer.scene.background;
  const oldHelpers = viewer.helperRoot.visible;
  const oldClear = r.getClearAlpha();
  const gl = r.getContext();
  let clamped = false;
  try {
    // Bigger drawing buffer, same CSS size: the screen does not flash.
    const maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
    const biggest = Math.max(want.w, want.h);
    if (biggest > maxSize) {
      const k = maxSize / biggest;
      want.w = Math.floor(want.w * k); want.h = Math.floor(want.h * k);
      clamped = true;
    }
    // Exact pixel size: ratio 1 and the size in device pixels. The aspect stays the same.
    r.setPixelRatio(1);
    r.setSize(want.w, want.h, false);
    if (opt.transparent) {
      viewer.scene.background = null;
      r.setClearColor(0x000000, 0);
    } else {
      viewer.scene.background = viewer.background.clone().set(opt.background);
    }
    viewer.helperRoot.visible = opt.helpers !== false;
    viewer.planeRoot.visible = !!opt.planes;
    viewer.setSelectionHidden(!opt.selection);
    viewer.setHatchScale(want.w / Math.max(1, cssW));
    viewer.render();
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    if (width !== want.w || height !== want.h) clamped = true;
    const out = reuse || document.createElement('canvas');
    if (out.width !== width || out.height !== height) { out.width = width; out.height = height; }
    const ctx = /** @type {CanvasRenderingContext2D} */ (out.getContext('2d', { willReadFrequently: !!reuse && !out.dataset.stream }));
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(canvas, 0, 0);
    restore();
    if (annotations && opt.labels !== false) annotations.draw(ctx, width / Math.max(1, cssW));
    return { canvas: out, width, height, clamped };
  } catch (e) {
    restore();
    throw e;
  }
  function restore() {
    viewer.scene.background = oldBg;
    viewer.helperRoot.visible = oldHelpers;
    viewer.planeRoot.visible = true;
    viewer.setSelectionHidden(false);
    viewer.setHatchScale(null);
    r.setClearColor(0x000000, oldClear);
    r.setPixelRatio(oldRatio);
    r.setSize(cssW, cssH, false);
    viewer.requestRender();
  }
}

/**
 * Render the scene at scale x the canvas pixel size and return a PNG.
 * @param {import('./scene.js').Viewer} viewer
 * @param {CaptureOptions & {labels?: boolean}} opt
 * @param {import('./annotations.js').Annotations|null} [annotations]
 * @returns {Promise<{blob: Blob, width: number, height: number, clamped: boolean}>}
 */
export function captureCanvas(viewer, opt, annotations = null) {
  let f;
  try { f = renderFrame(viewer, opt, annotations); } catch (e) { return Promise.reject(e); }
  const { canvas, width, height, clamped } = f;
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve({ blob, width, height, clamped });
      else reject(new Error('The browser could not make the PNG.'));
    }, 'image/png');
  });
}

/** Download a blob. @param {Blob} blob @param {string} name */
export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Copy a PNG to the clipboard (Clipboard API). @param {Blob} blob */
export async function copyPng(blob) {
  if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('This browser has no image clipboard support.');
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

/** ZIP of all shots (JSZip from vendor, global). @param {Shot[]} shots */
export async function zipShots(shots) {
  const JSZip = /** @type {any} */ (window).JSZip;
  if (!JSZip) throw new Error('JSZip did not load.');
  const zip = new JSZip();
  const names = new Set();
  for (const s of shots) {
    let n = s.name, k = 2;
    while (names.has(n)) n = s.name.replace(/\.png$/, `_${k++}.png`);
    names.add(n);
    zip.file(n, s.blob);
  }
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

const nextTask = () => new Promise((r) => setTimeout(r, 0));

/** The error that a canceled recording throws. */
export class CanceledError extends Error {
  constructor() { super('Recording canceled.'); this.name = 'CanceledError'; }
}

/**
 * Memory limits for video. GIF: raw frames above gifKeepBytes are not kept; they are rendered twice (palette, then encode).
 * WebM: pictures above webmKeepBytes are not kept as bitmaps; they are rendered live while recording.
 */
export const LIMITS = { gifKeepBytes: 256e6, webmKeepBytes: 500e6 };

/**
 * Record a video frame by frame. Every frame is rendered like a screenshot (same size,
 * background and overlays), so the result does not depend on the speed of the computer
 * (GIF) or only in its timing (WebM).
 * Frames that look the same as the one before (pauses) are rendered once and shown longer.
 * @param {import('./scene.js').Viewer} viewer
 * @param {CaptureOptions & {labels?: boolean, planes?: boolean, selection?: boolean}} opt
 * @param {import('./annotations.js').Annotations|null} annotations
 * @param {{format: 'webm'|'gif', fps: number, frames: number, setT: (t: number) => void, progress?: (msg: string) => void,
 *   frameKey?: (t: number) => number|string, signal?: AbortSignal}} v
 *   setT is called with t from 0 to 1 before each frame. frameKey: same key = same picture. signal: abort = CanceledError.
 * @returns {Promise<{blob: Blob, width: number, height: number, frames: number}>}
 */
export async function recordVideo(viewer, opt, annotations, v) {
  const n = Math.max(2, v.frames), frameMs = 1000 / v.fps;
  const label = v.format === 'gif' ? 'GIF' : 'WebM';
  const check = () => { if (v.signal?.aborted) throw new CanceledError(); };
  const frame = (/** @type {number} */ i, /** @type {HTMLCanvasElement} */ reuse) => { v.setT(i / (n - 1)); return renderFrame(viewer, opt, annotations, reuse); };
  // Unique pictures: {i: the first frame with it, count: how many frames show it}
  /** @type {{i: number, count: number}[]} */ const uniq = [];
  let prev = null;
  for (let i = 0; i < n; i++) {
    const key = v.frameKey ? v.frameKey(i / (n - 1)) : i;
    if (i > 0 && key === prev) uniq[uniq.length - 1].count++; else uniq.push({ i, count: 1 });
    prev = key;
  }
  const U = uniq.length;
  if (v.format === 'gif') {
    const { encodeGif } = await import('./gif.js');
    const tmp = document.createElement('canvas');
    /** @param {HTMLCanvasElement} c */
    const pixels = (c) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    let width = 0, height = 0;
    /** @type {Uint8ClampedArray[]} */ const frames = [];
    /** @type {Uint8ClampedArray[]} */ const samples = [];
    let keep = true;
    for (let k = 0; k < U; k++) {
      check();
      v.progress?.(`${label}: rendering frame ${k + 1} of ${U}`);
      const f = frame(uniq[k].i, tmp);
      width = f.width; height = f.height;
      const data = pixels(tmp);
      if (k === 0) keep = width * height * 4 * U <= LIMITS.gifKeepBytes;
      if (keep) frames.push(data);
      else samples.push(sampleFrame(data, width, U));
      await nextTask();
    }
    const counts = uniq.map((u) => u.count);
    const opts = keep
      ? { width, height, frames, fps: v.fps, transparent: opt.transparent, counts }
      // Big video: only a sample of every frame is kept for the palette. Each frame is rendered again and encoded at once.
      : { width, height, count: U, samples, fps: v.fps, transparent: opt.transparent, counts,
          getFrame: async (/** @type {number} */ k) => { check(); const f = frame(uniq[k].i, tmp); await nextTask(); return pixels(f.canvas); } };
    const bytes = await encodeGif(opts, async (k, m) => {
      check();
      v.progress?.(`${label}: encoding frame ${k} of ${m}`);
      await nextTask();
    });
    check();
    return { blob: new Blob([bytes], { type: 'image/gif' }), width, height, frames: n };
  }
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video.');
  const out = document.createElement('canvas');
  out.dataset.stream = '1';
  const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  // Rendering can be slower than the frame time. So the pictures are rendered first and kept
  // as bitmaps, then played at the exact pace. Too many big frames use live rendering.
  /** @type {ImageBitmap[]} */ const bitmaps = [];
  let first;
  try {
    check();
    first = frame(0, out);
    const bytes = first.width * first.height * 4 * U;
    if (bytes <= LIMITS.webmKeepBytes) {
      for (let k = 0; k < U; k++) {
        check();
        v.progress?.(`${label}: rendering frame ${k + 1} of ${U}`);
        if (k > 0) frame(uniq[k].i, out);
        bitmaps.push(await createImageBitmap(out));
        if (k % 4 === 3) await nextTask();
      }
    }
    check();
    const idxOf = new Array(n); // frame -> unique picture
    uniq.forEach((u, k) => { for (let j = 0; j < u.count; j++) idxOf[u.i + j] = k; });
    const play = (/** @type {number} */ i) => {
      const k = idxOf[i];
      if (!bitmaps.length) { if (uniq[k].i === i && i > 0) frame(i, out); return; }
      const ctx = /** @type {CanvasRenderingContext2D} */ (out.getContext('2d'));
      ctx.clearRect(0, 0, out.width, out.height);
      ctx.drawImage(bitmaps[k], 0, 0);
    };
    const stream = out.captureStream(0);
    const track = /** @type {any} */ (stream.getVideoTracks()[0]);
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
    /** @type {Blob[]} */ const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise((resolve, reject) => {
      rec.onstop = () => resolve(null);
      rec.onerror = (e) => reject(/** @type {any} */ (e).error || new Error('Recording failed.'));
    });
    rec.start(250);
    const wait = (until) => new Promise((r) => setTimeout(r, Math.max(0, until - performance.now())));
    try {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        check();
        play(i);
        v.progress?.(`${label}: frame ${i + 1} of ${n}`);
        track.requestFrame();
        await wait(t0 + (i + 1) * frameMs); // the last frame stays for one frame time
      }
    } finally {
      if (rec.state !== 'inactive') rec.stop();
      await stopped.catch(() => {});
      stream.getTracks().forEach((t) => t.stop());
    }
    check();
    return { blob: new Blob(chunks, { type: 'video/webm' }), width: first.width, height: first.height, frames: n };
  } finally {
    bitmaps.forEach((b) => b.close());
  }
}

/** A sample of the pixels of one frame for the GIF palette (about 250000 pixels over all frames). @param {Uint8ClampedArray} data @param {number} w @param {number} count frames */
function sampleFrame(data, w, count) {
  const px = data.length >> 2;
  let step = Math.max(1, Math.floor(px * count / 250000));
  if (step > 1 && w % step === 0) step++; // do not hit the same column every time
  const out = new Uint8ClampedArray(Math.ceil(px / step) * 4);
  for (let p = 0, o = 0; p < px; p += step, o += 4) { out[o] = data[p * 4]; out[o + 1] = data[p * 4 + 1]; out[o + 2] = data[p * 4 + 2]; out[o + 3] = data[p * 4 + 3]; }
  return out;
}

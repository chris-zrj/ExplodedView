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
 * Render the scene at scale x the canvas pixel size and return a PNG.
 * The 3D image is copied to a 2D canvas right after the render (same task), so
 * preserveDrawingBuffer is not necessary. Then the callout labels are drawn on top.
 * @param {import('./scene.js').Viewer} viewer
 * @param {CaptureOptions & {labels?: boolean}} opt
 * @param {import('./annotations.js').Annotations|null} [annotations]
 * @returns {Promise<{blob: Blob, width: number, height: number, clamped: boolean}>}
 */
export function captureCanvas(viewer, opt, annotations = null) {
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
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = /** @type {CanvasRenderingContext2D} */ (out.getContext('2d'));
    ctx.drawImage(canvas, 0, 0);
    restore();
    if (annotations && opt.labels !== false) annotations.draw(ctx, width / Math.max(1, cssW));
    return new Promise((resolve, reject) => {
      out.toBlob((blob) => {
        if (blob) resolve({ blob, width, height, clamped });
        else reject(new Error('The browser could not make the PNG.'));
      }, 'image/png');
    });
  } catch (e) {
    restore();
    return Promise.reject(e);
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

/**
 * Record the canvas while a function animates the scene.
 * @param {HTMLCanvasElement} canvas
 * @param {(t: number) => void} step called each frame with t in 0..1
 * @param {number} seconds
 * @param {(on: boolean) => void} setContinuous
 * @returns {Promise<Blob>}
 */
export function recordWebM(canvas, step, seconds, setContinuous) {
  if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
    return Promise.reject(new Error('This browser cannot record video.'));
  }
  const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  return new Promise((resolve, reject) => {
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: 'video/webm' }));
    };
    rec.onerror = (e) => reject(/** @type {any} */ (e).error || new Error('Recording failed.'));
    setContinuous(true);
    rec.start(250);
    const t0 = performance.now();
    const tick = () => {
      const t = Math.min(1, (performance.now() - t0) / (seconds * 1000));
      step(t);
      if (t < 1) requestAnimationFrame(tick);
      else setTimeout(() => { setContinuous(false); rec.stop(); }, 150);
    };
    requestAnimationFrame(tick);
  });
}

// Small GIF89a encoder. Pure functions, no DOM.
// One global palette (median cut), LZW, loop forever, on/off transparency.

/**
 * Frame delays in 1/100 s. Rounding is accumulated, so the sum is round(n * 100 / fps).
 * @param {number} n frame count @param {number} fps
 * @returns {number[]}
 */
export function frameDelays(n, fps) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(Math.round((i + 1) * 100 / fps) - Math.round(i * 100 / fps));
  return out;
}

/**
 * Median-cut palette over sampled pixels of all frames (15-bit color bins).
 * @param {Uint8ClampedArray[]} frames RGBA data
 * @param {number} maxColors at most 256
 * @param {boolean} [skipTransparent] ignore pixels with alpha < 128
 * @returns {{palette: Uint8Array, bins: Uint32Array, avg: Uint8Array}} palette RGB triples; bins/avg: per-bin sample count and mean RGB
 */
export function quantize(frames, maxColors, skipTransparent = false) {
  const cnt = new Uint32Array(32768), sum = new Uint32Array(32768 * 3);
  let total = 0;
  for (const f of frames) total += f.length >> 2;
  const step = Math.max(1, Math.floor(total / 250000));
  for (const f of frames) {
    for (let p = 0; p < f.length; p += 4 * step) {
      if (skipTransparent && f[p + 3] < 128) continue;
      const k = ((f[p] >> 3) << 10) | ((f[p + 1] >> 3) << 5) | (f[p + 2] >> 3);
      cnt[k]++; sum[k * 3] += f[p]; sum[k * 3 + 1] += f[p + 1]; sum[k * 3 + 2] += f[p + 2];
    }
  }
  const avg = new Uint8Array(32768 * 3);
  /** @type {number[]} */ const used = [];
  for (let k = 0; k < 32768; k++) {
    if (!cnt[k]) continue;
    used.push(k);
    for (let c = 0; c < 3; c++) avg[k * 3 + c] = Math.round(sum[k * 3 + c] / cnt[k]);
  }
  /** @type {number[][]} */ let boxes = used.length ? [used] : [];
  /** @param {number[]} b */
  const range = (b) => {
    const lo = [255, 255, 255], hi = [0, 0, 0];
    for (const k of b) for (let c = 0; c < 3; c++) { const v = avg[k * 3 + c]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; }
    const r = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    return { r, axis: r[1] >= r[0] && r[1] >= r[2] ? 1 : r[0] >= r[2] ? 0 : 2 };
  };
  while (boxes.length < maxColors) {
    let bi = -1, best = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      let pop = 0; for (const k of b) pop += cnt[k];
      const s = pop * (Math.max(...range(b).r) + 1);
      if (s > best) { best = s; bi = i; }
    });
    if (bi < 0) break;
    const b = boxes[bi], ax = range(b).axis;
    b.sort((x, y) => avg[x * 3 + ax] - avg[y * 3 + ax]);
    let pop = 0; for (const k of b) pop += cnt[k];
    let acc = 0, cut = 1;
    for (let i = 0; i < b.length - 1; i++) { acc += cnt[b[i]]; cut = i + 1; if (acc * 2 >= pop) break; }
    boxes.splice(bi, 1, b.slice(0, cut), b.slice(cut));
  }
  const palette = new Uint8Array(Math.max(1, boxes.length) * 3);
  boxes.forEach((b, i) => {
    let pop = 0, r = 0, g = 0, bl = 0;
    for (const k of b) { pop += cnt[k]; r += sum[k * 3]; g += sum[k * 3 + 1]; bl += sum[k * 3 + 2]; }
    palette[i * 3] = Math.round(r / pop); palette[i * 3 + 1] = Math.round(g / pop); palette[i * 3 + 2] = Math.round(bl / pop);
  });
  return { palette, bins: cnt, avg };
}

/** Map RGBA data to palette indexes (15-bit cache). Transparent pixels get index `tIndex` (or -1: none). */
function mapFrame(data, palette, bins, avg, cache, tIndex) {
  const n = palette.length / 3, out = new Uint8Array(data.length >> 2);
  for (let p = 0, o = 0; p < data.length; p += 4, o++) {
    if (tIndex >= 0 && data[p + 3] < 128) { out[o] = tIndex; continue; }
    const k = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3);
    let v = cache[k];
    if (v < 0) {
      const r = bins[k] ? avg[k * 3] : (data[p] & 0xf8) | 4, g = bins[k] ? avg[k * 3 + 1] : (data[p + 1] & 0xf8) | 4, b = bins[k] ? avg[k * 3 + 2] : (data[p + 2] & 0xf8) | 4;
      let bd = 1e9;
      for (let i = 0; i < n; i++) {
        const dr = palette[i * 3] - r, dg = palette[i * 3 + 1] - g, db = palette[i * 3 + 2] - b, d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (d < bd) { bd = d; v = i; }
      }
      cache[k] = v;
    }
    out[o] = v;
  }
  return out;
}

/** LZW with 8-bit symbols; returns the image data as GIF sub-blocks. @param {Uint8Array} idx */
function lzwBlocks(idx) {
  const out = [8]; // minimum code size
  let block = [], bits = 0, nbits = 0;
  const putByte = (b) => { block.push(b); if (block.length === 255) { out.push(255, ...block); block = []; } };
  const put = (code, size) => {
    bits |= code << nbits; nbits += size;
    while (nbits >= 8) { putByte(bits & 255); bits >>>= 8; nbits -= 8; }
  };
  const CLEAR = 256, END = 257;
  let size = 9, next = 258, dict = new Map();
  put(CLEAR, size);
  let prefix = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const c = idx[i], key = (prefix << 8) | c, hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    put(prefix, size);
    if (next < 4096) {
      dict.set(key, next++);
      if (next > (1 << size) && size < 12) size++;
    } else {
      put(CLEAR, size); dict = new Map(); size = 9; next = 258;
    }
    prefix = c;
  }
  put(prefix, size);
  put(END, size);
  if (nbits > 0) putByte(bits & 255);
  if (block.length) out.push(block.length, ...block);
  out.push(0);
  return out;
}

/**
 * Encode frames as an endless looping GIF.
 * Frames come as `frames` (RGBA arrays), or one by one from `getFrame(k)` for `count` frames (then `samples` gives the palette).
 * `counts[k]` = how many video frames picture k stays (default 1).
 * @param {{width: number, height: number, frames?: Uint8ClampedArray[], fps: number, transparent?: boolean,
 *   counts?: number[], count?: number, samples?: Uint8ClampedArray[], getFrame?: (k: number) => (Uint8ClampedArray|Promise<Uint8ClampedArray>)}} o RGBA frames (getImageData data)
 * @param {(i: number, n: number) => (void|Promise<void>)} [onFrame] called after each frame; await it to keep the UI alive
 * @returns {Promise<Uint8Array>}
 */
export async function encodeGif(o, onFrame) {
  const { width, height, fps } = o, tr = !!o.transparent;
  const count = o.count ?? (o.frames ? o.frames.length : 0);
  const get = o.getFrame || ((/** @type {number} */ k) => /** @type {Uint8ClampedArray[]} */ (o.frames)[k]);
  const q = quantize(o.samples || o.frames || [], tr ? 255 : 256, tr);
  const pal = new Uint8Array(768);
  pal.set(q.palette.subarray(0, 768));
  const tIndex = tr ? 255 : -1;
  /** @type {Uint8Array[]} */ const parts = [];
  /** @type {number[]} */ let out = [];
  const flush = () => { parts.push(Uint8Array.from(out)); out = []; };
  const w16 = (v) => out.push(v & 255, (v >> 8) & 255);
  out.push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  w16(width); w16(height);
  out.push(0xf7, 0, 0); // global palette, 256 colors; background index 0; aspect 0
  for (let i = 0; i < 768; i++) out.push(pal[i]);
  out.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0); // loop forever
  // Delay of picture k: its frames' share of the accumulated, rounded time (the sum stays exact).
  const counts = o.counts || new Array(count).fill(1);
  const delays = [];
  for (let k = 0, acc = 0; k < count; k++) { const a = acc; acc += counts[k]; delays.push(Math.round(acc * 100 / fps) - Math.round(a * 100 / fps)); }
  const cache = new Int16Array(32768).fill(-1);
  for (let f = 0; f < count; f++) {
    out.push(0x21, 0xf9, 4, (tr ? 8 : 4) | (tr ? 1 : 0), delays[f] & 255, delays[f] >> 8, tr ? tIndex : 0, 0);
    out.push(0x2c); w16(0); w16(0); w16(width); w16(height); out.push(0);
    const idx = mapFrame(await get(f), q.palette, q.bins, q.avg, cache, tIndex);
    for (const b of lzwBlocks(idx)) out.push(b);
    flush();
    if (onFrame) await onFrame(f + 1, count);
  }
  out.push(0x3b);
  flush();
  const total = parts.reduce((a, b) => a + b.length, 0);
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const b of parts) { bytes.set(b, at); at += b.length; }
  return bytes;
}

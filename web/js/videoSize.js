// Estimated size of a recorded video. Pure function, no DOM.
// Calibrated with real recordings of samples/sample_assembly.step (Chrome, view 743 x 518 px).
// It is a rough guide (the real size depends on the model and on the browser), good to about +-30 %.

/**
 * @param {{format: 'webm'|'gif', fps: number, scale: number, width: number, height: number,
 *   seconds: number, transparent?: boolean, holdSeconds?: number, holds?: number}} o
 *   width and height: size of the 3D view in pixels (scale 1x). seconds: video length.
 *   holdSeconds: part of the length that is a pause (the picture does not change); holds: number of pauses.
 * @returns {number} bytes
 */
export function estimateVideoBytes(o) {
  const px = Math.max(1, o.width * o.height * o.scale * o.scale);
  const frames = Math.max(2, Math.round(o.seconds * o.fps) + 1);
  const holdFrames = Math.min(frames - 1, Math.max(0, Math.round((o.holdSeconds || 0) * o.fps)));
  const moving = frames - holdFrames;
  const tr = !!o.transparent;
  if (o.format === 'gif') {
    // Every picture is stored once (pauses are one picture with a long delay). Bytes per picture grow with px^0.63.
    const pictures = moving + (o.holds || 0);
    return 800 + pictures * (20 + 3.97 * px ** 0.63) * (tr ? 0.97 : 1);
  }
  // WebM: bytes per moving frame, 6 kB at 385000 px; steep below that, flat above. Pause frames cost 0.3 of a moving frame.
  const REF = 385000;
  const bpf = 6000 * (px / REF) ** (px < REF ? 0.55 : 0.33) * (tr ? 1.45 : 1);
  return 1500 + (moving + 0.3 * holdFrames) * bpf;
}

/** Text for a size in bytes: "0.4 MB", "120 kB". @param {number} b */
export function formatBytes(b) {
  if (b >= 1e6) return `${+(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} kB`;
}

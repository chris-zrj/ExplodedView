// Feature edges from the B-rep face data. Pure function, no three.js.
// A line is drawn only where two B-rep faces meet (or at an open border), so the
// triangles inside a fillet or a chamfer give no lines.

/**
 * @param {{position: Float32Array, triangles: Uint32Array, brepFaces: {first: number, last: number}[],
 *   bboxMin: number[], bboxMax: number[]}} g geometry data (local coordinates)
 * @param {{tangent?: boolean, sharpDeg?: number, fallbackDeg?: number}} [opt]
 *   tangent: also draw edges between faces that meet smoothly (fillet borders). Default true.
 *   sharpDeg: below this angle a face border counts as tangent. Default 12.
 *   fallbackDeg: angle for meshes without B-rep face data. Default 35.
 * @returns {Float32Array} xyz pairs (line segments)
 */
export function featureEdges(g, opt = {}) {
  const tangent = opt.tangent !== false;
  const cosSharp = Math.cos(((opt.sharpDeg ?? 12) * Math.PI) / 180);
  const cosFallback = Math.cos(((opt.fallbackDeg ?? 35) * Math.PI) / 180);
  const pos = g.position, tri = g.triangles;
  const nTri = tri.length / 3;

  // Face id of each triangle (-1 = no B-rep data).
  const face = new Int32Array(nTri).fill(-1);
  const hasFaces = g.brepFaces && g.brepFaces.length > 0;
  if (hasFaces) g.brepFaces.forEach((f, i) => { for (let t = f.first; t <= f.last && t < nTri; t++) face[t] = i; });

  // Weld vertices by position: OpenCascade gives each face its own vertices.
  const size = Math.hypot(g.bboxMax[0] - g.bboxMin[0], g.bboxMax[1] - g.bboxMin[1], g.bboxMax[2] - g.bboxMin[2]) || 1;
  const q = 1 / (size * 1e-6);
  const weld = new Map();
  const vid = new Int32Array(pos.length / 3);
  for (let i = 0; i < vid.length; i++) {
    const k = Math.round(pos[3 * i] * q) + ',' + Math.round(pos[3 * i + 1] * q) + ',' + Math.round(pos[3 * i + 2] * q);
    let id = weld.get(k);
    if (id === undefined) { id = weld.size; weld.set(k, id); }
    vid[i] = id;
  }

  // Triangle normals.
  const nrm = new Float32Array(nTri * 3);
  for (let t = 0; t < nTri; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
    const vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nrm[3 * t] = nx / l; nrm[3 * t + 1] = ny / l; nrm[3 * t + 2] = nz / l;
  }

  // Edge -> first triangle; second triangle decides.
  /** @type {Map<number, {t: number, a: number, b: number, done: boolean}>} */
  const edges = new Map();
  const nV = weld.size + 1;
  const out = [];
  const emit = (a, b) => out.push(pos[3 * a], pos[3 * a + 1], pos[3 * a + 2], pos[3 * b], pos[3 * b + 1], pos[3 * b + 2]);
  for (let t = 0; t < nTri; t++) {
    for (let e = 0; e < 3; e++) {
      const a = tri[3 * t + e], b = tri[3 * t + ((e + 1) % 3)];
      const ia = vid[a], ib = vid[b];
      if (ia === ib) continue;
      const key = ia < ib ? ia * nV + ib : ib * nV + ia;
      const prev = edges.get(key);
      if (!prev) { edges.set(key, { t, a, b, done: false }); continue; }
      if (prev.done) continue;
      prev.done = true;
      const dot = nrm[3 * t] * nrm[3 * prev.t] + nrm[3 * t + 1] * nrm[3 * prev.t + 1] + nrm[3 * t + 2] * nrm[3 * prev.t + 2];
      let draw;
      if (hasFaces && face[t] >= 0 && face[prev.t] >= 0) {
        draw = face[t] !== face[prev.t] && (tangent || dot < cosSharp);
      } else {
        draw = dot < cosFallback;
      }
      if (draw) emit(prev.a, prev.b);
    }
  }
  // Open borders (only one triangle).
  for (const e of edges.values()) if (!e.done) emit(e.a, e.b);
  return new Float32Array(out);
}

/**
 * Smooth normals: one normal per position (averaged over all faces that meet there).
 * Used to push the selection outline out evenly, also at sharp corners.
 * @param {{position: Float32Array, triangles: Uint32Array, bboxMin: number[], bboxMax: number[]}} g
 * @returns {Float32Array}
 */
export function weldedNormals(g) {
  const pos = g.position, tri = g.triangles;
  const size = Math.hypot(g.bboxMax[0] - g.bboxMin[0], g.bboxMax[1] - g.bboxMin[1], g.bboxMax[2] - g.bboxMin[2]) || 1;
  const q = 1 / (size * 1e-6);
  const weld = new Map();
  const vid = new Int32Array(pos.length / 3);
  for (let i = 0; i < vid.length; i++) {
    const k = Math.round(pos[3 * i] * q) + ',' + Math.round(pos[3 * i + 1] * q) + ',' + Math.round(pos[3 * i + 2] * q);
    let id = weld.get(k);
    if (id === undefined) { id = weld.size; weld.set(k, id); }
    vid[i] = id;
  }
  const acc = new Float64Array(weld.size * 3);
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    const ux = pos[3 * b] - pos[3 * a], uy = pos[3 * b + 1] - pos[3 * a + 1], uz = pos[3 * b + 2] - pos[3 * a + 2];
    const vx = pos[3 * c] - pos[3 * a], vy = pos[3 * c + 1] - pos[3 * a + 1], vz = pos[3 * c + 2] - pos[3 * a + 2];
    // Unit face normal: each face counts the same (a big flat face does not win at a corner).
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 0)) continue;
    nx /= l; ny /= l; nz /= l;
    for (const v of [a, b, c]) { const w = vid[v] * 3; acc[w] += nx; acc[w + 1] += ny; acc[w + 2] += nz; }
  }
  const out = new Float32Array(pos.length);
  for (let i = 0; i < vid.length; i++) {
    const w = vid[i] * 3;
    const l = Math.hypot(acc[w], acc[w + 1], acc[w + 2]) || 1;
    out[3 * i] = acc[w] / l; out[3 * i + 1] = acc[w + 1] / l; out[3 * i + 2] = acc[w + 2] / l;
  }
  return out;
}

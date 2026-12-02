// Distinct colors for parts: a palette of colors that are easy to tell apart, and a choice
// that avoids the colors of nearby parts. Pure functions, no DOM, no three.js.
import { quatToMat3, mat3MulVec } from './geomMath.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Change} Change */

// Kelly's colors of maximum contrast (no white, black, gray), in an order for shaded 3D parts:
// the first colors differ the most. Then a few more.
export const DISTINCT = [
  '#0067a5', '#f38400', '#008856', '#be0032', '#875692', '#f3c300', '#a1caf1', '#e68fac', '#8db600', '#604e97',
  '#f99379', '#882d17', '#dcd300', '#b3446c', '#c2b280', '#e25822', '#00a0a0', '#f6a600', '#2b3d26', '#654522',
];

/**
 * The palette in a fixed order for a shuffle seed. Seed 0 (or none) keeps the DISTINCT order.
 * @param {number} [seed] @returns {string[]}
 */
export function paletteFor(seed = 0) {
  if (!seed) return DISTINCT;
  let s = seed >>> 0;
  const rnd = () => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = [...DISTINCT];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** sRGB hex to CIE Lab (D65). @param {string} hex @returns {number[]} */
export function hexToLab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const X = (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047;
  const Y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  const Z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

/** Color difference (CIE76). @param {string} a @param {string} b */
export function deltaE(a, b) {
  const p = hexToLab(a), q = hexToLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** World boxes of all parts at their current places. @param {AssemblyModel} model @returns {number[][]} [minx,miny,minz,maxx,maxy,maxz] */
export function partBoxes(model) {
  return model.parts.map((p) => {
    const g = model.geometries[p.geometry];
    const R = quatToMat3(p.quat);
    const d = model.displacement(p);
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const x of [g.bboxMin[0], g.bboxMax[0]]) for (const y of [g.bboxMin[1], g.bboxMax[1]]) for (const z of [g.bboxMin[2], g.bboxMax[2]]) {
      const w = mat3MulVec(R, [x, y, z]);
      for (let k = 0; k < 3; k++) {
        const v = w[k] + p.pos[k] + d[k];
        b[k] = Math.min(b[k], v);
        b[k + 3] = Math.max(b[k + 3], v);
      }
    }
    return b;
  });
}

/** Gap between two boxes (0 if they touch or overlap). */
function gap(a, b) {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const d = Math.max(0, a[k] - b[k + 3], b[k] - a[k + 3]);
    s += d * d;
  }
  return Math.sqrt(s);
}

/**
 * Nearby parts of a set of parts, with weights (close = heavy).
 * @param {AssemblyModel} model @param {number[][]} boxes @param {Set<number>} idx part indexes of the set
 * @returns {{i: number, w: number}[]}
 */
export function neighbors(model, boxes, idx) {
  const R = model.radius;
  const out = [];
  for (let j = 0; j < boxes.length; j++) {
    if (idx.has(j) || !model.parts[j].visible) continue;
    let gmin = Infinity;
    for (const i of idx) gmin = Math.min(gmin, gap(boxes[i], boxes[j]));
    if (gmin < 0.5 * R) out.push({ i: j, w: 1 / (1 + gmin / (0.05 * R)) });
  }
  return out.sort((a, b) => b.w - a.w).slice(0, 14);
}

// Cost of using a color that is already used once more. Bigger than the cost of a near-match
// with a neighbor, so unused colors come first and a color repeats only when the palette is full.
const REUSE_COST = 40;

/**
 * Best palette color: far from the colors of the neighbors (weighted), early palette colors first.
 * With usage (color -> count so far), a color used before costs more, so colors spread out.
 * @param {{color: string, w: number}[]} near @param {string|null} avoid a color to change away from
 * @param {string[]} [palette] @param {Map<string, number>} [usage]
 */
export function bestColor(near, avoid = null, palette = DISTINCT, usage = null) {
  let best = palette[0], bestCost = Infinity;
  palette.forEach((c, k) => {
    if (avoid && deltaE(c, avoid) < 12) return;
    let cost = 0.6 * k + REUSE_COST * (usage?.get(c) || 0);
    for (const n of near) cost += n.w * Math.max(0, 55 - deltaE(c, n.color));
    if (cost < bestCost) { bestCost = cost; best = c; }
  });
  return best;
}

/**
 * Changes that give each part (or the set, as one) a color unlike the parts near it.
 * @param {AssemblyModel} model @param {string[]} ids @param {boolean} asOne one color for all (a group)
 * @returns {string[]} colors, one per id (or one if asOne)
 */
export function distinctColors(model, ids, asOne = false) {
  const boxes = partBoxes(model);
  const index = new Map(model.parts.map((p, i) => [p.id, i]));
  const shown = new Map(model.parts.map((p) => [p.id, model.displayColor(p)]));
  const sets = asOne ? [ids] : ids.map((id) => [id]);
  const out = [];
  for (const set of sets) {
    const idx = new Set(set.map((id) => /** @type {number} */ (index.get(id))));
    const near = neighbors(model, boxes, idx).map((n) => ({ color: /** @type {string} */ (shown.get(model.parts[n.i].id)), w: n.w }));
    const c = bestColor(near, shown.get(set[0]) || null, paletteFor(model.globals.colorSeed));
    out.push(c);
    for (const id of set) shown.set(id, c); // the next part sees this color
  }
  return out;
}

/**
 * Colors for "By part" mode: neighbors differ. Greedy, most-connected first.
 * With sameName, all parts that have the same name (source name, "(2)" ignored) are one node: one color.
 * @param {AssemblyModel} model @param {boolean} [sameName] @param {number} [seed] shuffle seed (0 = the usual order)
 * @returns {Map<string, string>}
 */
export function partModeColors(model, sameName = false, seed = 0) {
  const boxes = partBoxes(model);
  const keyOf = (/** @type {any} */ p) => (sameName ? p.srcName : p.id);
  const keys = [...new Set(model.parts.map(keyOf))];
  const kIdx = new Map(keys.map((k, i) => [k, i]));
  // adj[a]: neighbor node -> weight (the strongest contact of any part of node a)
  const adj = keys.map(() => /** @type {Map<number, number>} */ (new Map()));
  model.parts.forEach((p, i) => {
    const a = /** @type {number} */ (kIdx.get(keyOf(p)));
    for (const n of neighbors(model, boxes, new Set([i]))) {
      const b = /** @type {number} */ (kIdx.get(keyOf(model.parts[n.i])));
      if (b !== a) adj[a].set(b, Math.max(adj[a].get(b) || 0, n.w));
    }
  });
  const palette = paletteFor(seed);
  const order = keys.map((_, i) => i).sort((a, b) => adj[b].size - adj[a].size || a - b);
  /** @type {(string|undefined)[]} */
  const col = keys.map(() => undefined);
  const usage = new Map(); // how often each color is used so far: spread the palette over all nodes
  for (const a of order) {
    const near = [...adj[a]].filter(([b]) => col[b]).map(([b, w]) => ({ color: /** @type {string} */ (col[b]), w }));
    col[a] = bestColor(near, null, palette, usage);
    usage.set(/** @type {string} */ (col[a]), (usage.get(/** @type {string} */ (col[a])) || 0) + 1);
  }
  return new Map(model.parts.map((p) => [p.id, /** @type {string} */ (col[/** @type {number} */ (kIdx.get(keyOf(p)))])]));
}

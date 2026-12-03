// Callouts: part labels and notes in one system. Pure functions (no DOM, no three.js).
// A callout is a text box (or a balloon) with leader lines to anchor points on its target parts.

/** @typedef {import('./geomMath.js').Vec3} Vec3 */

/**
 * One target of a callout. anchor: part-local point (null = part center).
 * @typedef {{part: string, anchor: Vec3|null}} CalloutTarget
 */

/**
 * A callout. Stored in globals.callouts (sorted by id number).
 * text: template with {name} {qty} {item} {desc} (null = default text).
 * off: screen offset (CSS px) of the box center from the centroid of the target anchors (null = automatic place).
 * free: box center as a fraction of the view [fx, fy]. Used for callouts without targets, and for old notes.
 * over: own style keys (see the global style in globals.labels).
 * @typedef {{id: string, text: string|null, targets: CalloutTarget[], off: number[]|null, free: number[]|null,
 *   style: 'box'|'underline'|'text'|'balloon', leader: 'each'|'branch', show: boolean, size: number|null,
 *   over: Record<string, any>}} Callout
 */

export const CALLOUT_STYLES = [['box', 'Box'], ['underline', 'Underline'], ['text', 'Text only'], ['balloon', 'Balloon (item no.)']];
export const LEADER_MODES = [['each', 'One line to each part'], ['branch', 'Branch (one trunk)']];
/** Style keys a callout can own (callout.over). */
export const OWN_STYLE_KEYS = ['font', 'bold', 'text', 'bg', 'bgOn', 'border', 'borderWidth', 'leader', 'leaderWidth', 'end'];

/** Number part of a callout id ('c12' -> 12). @param {string} id */
export const calloutNum = (id) => Number(String(id).replace(/^\D+/, '')) || 0;

/**
 * Make a callout.
 * @param {string} id @param {string[]} partIds @param {Partial<Callout>} [o]
 * @returns {Callout}
 */
export function newCallout(id, partIds, o = {}) {
  return {
    id, text: null, targets: partIds.map((part) => ({ part, anchor: null })), off: null, free: null,
    style: 'box', leader: 'each', show: true, size: null, over: {}, ...o,
  };
}

/** Old label box name to the callout style. @param {string} [box] @returns {Callout['style']} */
export const styleFromBox = (box) => (box === 'underline' ? 'underline' : box === 'none' || box === 'text' ? 'text' : box === 'balloon' ? 'balloon' : 'box');

/**
 * Default text template.
 * @param {string} style @param {number} n number of targets @param {boolean} oneSource all targets have one source name
 */
export function defaultTemplate(style, n, oneSource) {
  if (style === 'balloon') return '{item}';
  if (n === 0) return '';
  if (n === 1) return '{name}';
  return oneSource ? '{qty}X {name}' : '{name}';
}

/**
 * Fill the placeholders. Unknown placeholders stay as they are.
 * @param {string} tpl @param {Record<string, string|number>} info
 */
export function fillTemplate(tpl, info) {
  return String(tpl).replace(/\{(name|qty|item|desc)\}/g, (m, k) => (info[k] === undefined ? m : String(info[k])));
}

/**
 * Snap a box corner while dragging: to the left/top edges of other callouts (within tol px), else to the grid.
 * @param {number} x @param {number} y box left/top
 * @param {{xs: number[], ys: number[]}} edges other callouts' left and top edges
 * @param {number} grid px (0 = no grid)
 * @param {number} [tol]
 */
export function snapBox(x, y, edges, grid, tol = 6) {
  const one = (v, list) => {
    let best = null;
    for (const e of list) if (Math.abs(e - v) <= tol && (best === null || Math.abs(e - v) < Math.abs(best - v))) best = e;
    if (best !== null) return best;
    return grid > 0 ? Math.round(v / grid) * grid : v;
  };
  return { x: one(x, edges.xs), y: one(y, edges.ys) };
}

/**
 * New box places to align boxes on one side.
 * @param {{x: number, y: number, w: number, h: number}[]} boxes
 * @param {'left'|'right'|'top'|'bottom'} side
 * @returns {{x: number, y: number}[]}
 */
export function alignBoxes(boxes, side) {
  if (side === 'left') { const v = Math.min(...boxes.map((b) => b.x)); return boxes.map((b) => ({ x: v, y: b.y })); }
  if (side === 'right') { const v = Math.max(...boxes.map((b) => b.x + b.w)); return boxes.map((b) => ({ x: v - b.w, y: b.y })); }
  if (side === 'top') { const v = Math.min(...boxes.map((b) => b.y)); return boxes.map((b) => ({ x: b.x, y: v })); }
  const v = Math.max(...boxes.map((b) => b.y + b.h));
  return boxes.map((b) => ({ x: b.x, y: v - b.h }));
}

/**
 * Equal gaps between boxes (the first and the last stay). For 3 or more boxes.
 * @param {{x: number, y: number, w: number, h: number}[]} boxes
 * @param {'h'|'v'} axis
 * @returns {{x: number, y: number}[]}
 */
export function distributeBoxes(boxes, axis) {
  const out = boxes.map((b) => ({ x: b.x, y: b.y }));
  if (boxes.length < 3) return out;
  const pos = axis === 'h' ? 'x' : 'y', len = axis === 'h' ? 'w' : 'h';
  const order = boxes.map((b, i) => i).sort((a, b) => boxes[a][pos] - boxes[b][pos] || a - b);
  const first = boxes[order[0]], last = boxes[order[order.length - 1]];
  const total = order.reduce((s, i) => s + boxes[i][len], 0);
  const gap = (last[pos] + last[len] - first[pos] - total) / (order.length - 1);
  let at = first[pos];
  for (const i of order) { out[i][pos] = at; at += boxes[i][len] + gap; }
  return out;
}

/**
 * Move boxes apart so they do not overlap. Deterministic iterative push.
 * Only boxes with movable = true move. Pairs are taken in list order; of two overlapping boxes the later one moves.
 * @param {{x: number, y: number, w: number, h: number, movable: boolean}[]} boxes
 * @param {{margin?: number, iterations?: number}} [o]
 * @returns {{x: number, y: number}[]}
 */
export function arrangeBoxes(boxes, o = {}) {
  const margin = o.margin ?? 4, iters = o.iterations ?? 50;
  const b = boxes.map((x) => ({ ...x }));
  for (let it = 0; it < iters; it++) {
    let moved = false;
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      const A = b[i], B = b[j];
      if (!A.movable && !B.movable) continue;
      const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x) + margin;
      const oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y) + margin;
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      // Push on the axis with the smaller overlap. Direction from the centers (ties: A goes up/left).
      const useX = ox < oy;
      const d = useX ? (B.x + B.w / 2) - (A.x + A.w / 2) : (B.y + B.h / 2) - (A.y + A.h / 2);
      const s = d >= 0 ? 1 : -1;
      const amount = (useX ? ox : oy) + 1;
      const shareA = B.movable ? 0 : 1; // the later box moves (faster than half each)
      const k = useX ? 'x' : 'y';
      A[k] -= s * amount * shareA;
      B[k] += s * amount * (1 - shareA);
    }
    if (!moved) break;
  }
  return b.map((x) => ({ x: x.x, y: x.y }));
}

/** True if two boxes overlap. @param {{x: number, y: number, w: number, h: number}} a @param {{x: number, y: number, w: number, h: number}} b */
export const boxesOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

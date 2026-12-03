// Assembly data model. CAD logic only: no DOM, no three.js.
import {
  add, sub, scale, dot, length, normalize, principalDirection, snapToGlobalAxis, rigidMatch,
  quatToMat3, mat3MulVec,
} from './geomMath.js';
import { partModeColors } from './colors.js';
import { calloutNum, defaultTemplate, fillTemplate } from './callouts.js';
import { bomItems, defaultBom } from './bom.js';

/** @typedef {import('./geomMath.js').Vec3} Vec3 */

/**
 * Locked axis of a part or group.
 * mode: 'auto' (PCA), 'x' | 'y' | 'z' (global), 'custom' (dir + origin).
 * @typedef {{mode: 'auto'|'x'|'y'|'z'|'custom', dir: Vec3, origin: Vec3|null, flip: boolean}} AxisSpec
 */

/**
 * Shared mesh data (one per unique shape). Positions are local (centered).
 * @typedef {{
 *   index: number, position: Float32Array, normal: Float32Array|null, triangles: Uint32Array,
 *   brepFaces: {first: number, last: number}[], bboxMin: Vec3, bboxMax: Vec3, autoDirLocal: Vec3, users: number
 * }} GeometryData
 */

/**
 * One body.
 * @typedef {{
 *   id: string, index: number, name: string, srcName: string, treePath: string, nodeId: string,
 *   geometry: number, stepColor: string|null, color: string|null, opacity: number,
 *   axis: AxisSpec, offset: number, group: string|null, visible: boolean,
 *   explodeDir: 'auto'|'+'|'-'|'none'|'dist', explodeDist?: number|null, explodeStep?: number,
 *   cut: boolean, initialName: string,
 *   trace: boolean|null, hatch: HatchSpec|null,
 *   quat: number[], pos: Vec3, center: Vec3, autoDir: Vec3, autoSnapped: string|null, size: number
 * }} Part
 */

/**
 * User group. All members move as one unit on the group axis.
 * color: the group color override for its members (null = none: the members use the scheme).
 * @typedef {{id: string, name: string, color: string|null, axis: AxisSpec, offset: number,
 *   explodeDir: 'auto'|'+'|'-'|'none'|'dist', explodeDist?: number|null, explodeStep?: number}} Group
 */

/**
 * Old (session version 1 and 2) label of a part. Only for reading and writing old session fields.
 * @typedef {{text: string|null, show: boolean|null, dx: number|null, dy: number|null,
 *   anchor: Vec3|null, size: number|null}} LabelSpec
 */
/** @typedef {import('./callouts.js').Callout} Callout */

/** @typedef {{id: string, name: string, path: string, children: TreeNode[], partIds: string[]}} TreeNode */

/**
 * A property change. kind 'groupObj' creates (value = Group) or deletes (value = null) a group.
 * kind 'calloutObj' creates (value = Callout) or deletes (value = null) a callout.
 * kind 'callout' sets one key of one callout.
 * @typedef {{kind: 'part'|'group'|'global'|'groupObj'|'calloutObj'|'callout', id: string, key: string, value: any}} Change
 */

export const AXIS_COLORS = { x: '#e5484d', y: '#30a46c', z: '#3e63dd', custom: '#8e4ec6' };
export const DEFAULT_PART_COLOR = '#a7adb5';
/** Color schemes and their short names (UI and color source text). */
export const COLOR_SCHEMES = { step: 'STEP', distinct: 'Distinct', axis: 'Axis', single: 'Single' };

/** Deep copy for plain data. @template T @param {T} v @returns {T} */
export const clone = (v) => (v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)));

/** Linear RGB (0..1) to sRGB hex. @param {number[]} rgb */
export function linearToHex(rgb) {
  const enc = (c) => {
    c = Math.min(1, Math.max(0, c));
    const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(s * 255).toString(16).padStart(2, '0');
  };
  return '#' + rgb.map(enc).join('');
}

/** Distinct palette color by index (golden angle hue). @param {number} i */
export function paletteColor(i) {
  const h = (i * 137.508) % 360;
  return hslToHex(h, 0.62, 0.55);
}

/** @param {number} h @param {number} s @param {number} l */
function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}

/** @returns {AxisSpec} */
export const defaultAxis = () => ({ mode: 'auto', dir: [0, 0, 1], origin: null, flip: false });

/**
 * Section cap hatch. type: 'none' | 'ansi31' (iron, general) | 'ansi32' (steel) | 'ansi33' (bronze, brass)
 * | 'ansi37' (lead, rubber, crosshatch) | 'ansi38' (aluminum). angle in degrees.
 * spacing in model units (null = automatic). width in px.
 * @typedef {{type: string, angle: number, spacing: number|null, color: string, width: number}} HatchSpec
 */
export const HATCH_TYPES = [
  ['none', 'None (solid)'], ['ansi31', 'ANSI31 iron / general'], ['ansi32', 'ANSI32 steel'],
  ['ansi33', 'ANSI33 bronze, brass'], ['ansi37', 'ANSI37 lead, rubber (cross)'], ['ansi38', 'ANSI38 aluminum'],
];

/** Trace line types after ASME Y14.2 (dash lengths in mm on paper). */
export const LINE_TYPES = {
  continuous: { name: 'Continuous', pattern: [] },
  hidden: { name: 'Hidden (dashed)', pattern: [3, 1] },
  center: { name: 'Center (long-short)', pattern: [20, 1.5, 3, 1.5] },
  phantom: { name: 'Phantom (long-short-short)', pattern: [20, 1.5, 3, 1.5, 3, 1.5] },
};

/** @returns {LabelSpec} */
export const defaultLabel = () => ({ text: null, show: null, dx: null, dy: null, anchor: null, size: null });

/** Model-wide settings. All are undoable and saved in the session. */
export const defaultGlobals = () => ({
  explode: 0,
  // Auto explode: extra distance as a part of the model radius (0.25 = a quarter).
  explodeGap: 0.25,
  globalOpacity: 1,
  // Color scheme: 'step' | 'distinct' | 'axis' | 'single'. Overrides (highest first): part color, group color, scheme.
  colorScheme: 'step',
  // In the Distinct scheme: parts with the same name get the same color.
  colorSameName: true,
  // Callouts (part labels and notes), sorted by id number. See callouts.js.
  callouts: [],
  // BOM (parts list): overrides, table in the view. See bom.js.
  bom: defaultBom(),
  // Shuffle seed for the automatic colors (0 = the usual order). Changed by "Shuffle colors".
  colorSeed: 0,
  singleColor: '#8fa3bf',
  // Global callout style. show: all callouts on/off (toolbar Labels). box: style for new callouts.
  // snap: snap to a grid of `grid` px and to other callouts while you drag. balloonQty: "4X" next to balloons.
  labels: {
    show: true, font: 'Tahoma', size: 12, bold: false, text: '#000000',
    box: 'box', bg: '#ffffff', bgOn: true, border: '#000000', borderWidth: 1,
    leader: '#000000', leaderWidth: 1, end: 'dot', snap: true, grid: 8, balloonQty: true,
  },
  // Trace lines from the start position to the current position (ASME Y14.2 line types).
  // behind: 'hide' | 'hidden' (hidden-line style) | 'show' for parts of the line behind solid parts.
  traces: { show: true, color: '#202020', width: 1.3, type: 'phantom', scale: 1, behind: 'hide' },
  // Section planes. mode 'slice': each plane removes its side. 'cutaway': only the region
  // that all planes remove is cut (corner cut). at: plane position in model units (null = model center).
  section: {
    mode: 'slice', caps: true, capColor: '',
    hatch: { on: false, type: 'ansi31', angle: 45, spacing: null, color: '#000000', width: 1, vary: true },
    planes: [
      { axis: 'x', on: false, at: null, flip: false },
      { axis: 'y', on: false, at: null, flip: false },
      { axis: 'z', on: false, at: null, flip: false },
    ],
  },
  // Model orientation for standard views and the view cube: up and front (toward the viewer) directions.
  viewFrame: { up: [0, 0, 1], front: [0, -1, 0] },
});

/**
 * Make the model from the worker result.
 * @param {{meshes: any[], root: any}} data
 * @param {{fileName: string, units: string}} info
 */
export function buildModel(data, info) {
  const model = new AssemblyModel();
  model.fileName = info.fileName;
  model.units = info.units;
  const baseName = info.fileName.replace(/\.[^.]+$/, '') || 'model';

  // 1. Unique geometry: find meshes that are a rigid copy of an earlier mesh.
  /** @type {Map<string, number[]>} */
  const buckets = new Map();
  const meshXf = data.meshes.map((m, mi) => {
    const pos = m.position;
    const vcount = pos.length / 3;
    const key = vcount + ':' + m.index.length + ':' + hashIndex(m.index);
    const list = buckets.get(key) || [];
    let bboxDiag = 0;
    {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]);
      }
      bboxDiag = length(sub(/** @type {Vec3} */ (mx), /** @type {Vec3} */ (mn)));
    }
    const tol = 1e-4 * bboxDiag + 1e-6;
    for (const gi of list) {
      const g = model.geometries[gi];
      if (!sameIndex(g.triangles, m.index)) continue;
      const hit = rigidMatch(g.position, pos, tol);
      if (hit) { g.users++; return { geometry: gi, quat: hit.q, pos: hit.t }; }
    }
    // New unique geometry, centered at its vertex centroid.
    const c = [0, 0, 0];
    for (let i = 0; i < vcount; i++) for (let k = 0; k < 3; k++) c[k] += pos[3 * i + k] / vcount;
    const local = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) local[i + k] = pos[i + k] - c[k];
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < local.length; i += 3) for (let k = 0; k < 3; k++) {
      mn[k] = Math.min(mn[k], local[i + k]); mx[k] = Math.max(mx[k], local[i + k]);
    }
    const gi = model.geometries.length;
    model.geometries.push({
      index: gi, position: local, normal: m.normal || null, triangles: m.index,
      brepFaces: m.brepFaces || [], bboxMin: /** @type {Vec3} */ (mn), bboxMax: /** @type {Vec3} */ (mx),
      autoDirLocal: principalDirection(local, m.index), users: 1,
    });
    list.push(gi);
    buckets.set(key, list);
    void mi;
    return { geometry: gi, quat: [1, 0, 0, 0], pos: /** @type {Vec3} */ (c) };
  });

  // 2. Walk the tree. Make parts in tree order.
  let nodeCounter = 0;
  /** @param {any} n @param {string} parentPath @param {string} nameWithIdx @returns {TreeNode} */
  const walk = (n, parentPath, nameWithIdx) => {
    const path = parentPath ? parentPath + '/' + nameWithIdx : nameWithIdx;
    /** @type {TreeNode} */
    const node = { id: 'n' + nodeCounter++, name: nameWithIdx.replace(/#\d+$/, ''), path, children: [], partIds: [] };
    const seen = new Map();
    for (const mi of n.meshes || []) {
      const m = data.meshes[mi];
      const srcName = (m.name || '').trim() || 'Part';
      const k = (seen.get(srcName) || 0) + 1;
      seen.set(srcName, k);
      const xf = meshXf[mi];
      const part = model._makePart(srcName, path + '/' + srcName + '#' + k, node.id, xf, m.color);
      node.partIds.push(part.id);
    }
    const seenC = new Map();
    for (const c of n.children || []) {
      const nm = (c.name || '').trim() || 'Assembly';
      const k = (seenC.get(nm) || 0) + 1;
      seenC.set(nm, k);
      node.children.push(walk(c, path, nm + '#' + k));
    }
    return node;
  };
  model.tree = walk(data.root, '', baseName + '#1');
  model.tree.name = info.fileName;

  // 3. Unique display names: "bolt", "bolt (2)", ...
  const count = new Map();
  for (const p of model.parts) count.set(p.srcName, (count.get(p.srcName) || 0) + 1);
  const used = new Map();
  for (const p of model.parts) {
    if (count.get(p.srcName) > 1) {
      const k = (used.get(p.srcName) || 0) + 1;
      used.set(p.srcName, k);
      p.name = k === 1 ? p.srcName : `${p.srcName} (${k})`;
      p.initialName = p.name;
    }
  }

  // 4. Model bounds.
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const p of model.parts) {
    const g = model.geometries[p.geometry];
    const R = quatToMat3(p.quat);
    for (const cx of [g.bboxMin[0], g.bboxMax[0]]) for (const cy of [g.bboxMin[1], g.bboxMax[1]]) for (const cz of [g.bboxMin[2], g.bboxMax[2]]) {
      const w = add(mat3MulVec(R, [cx, cy, cz]), p.pos);
      for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], w[k]); mx[k] = Math.max(mx[k], w[k]); }
    }
  }
  if (!model.parts.length) { mn.fill(0); mx.fill(1); }
  model.center = /** @type {Vec3} */ (mn.map((v, k) => (v + mx[k]) / 2));
  model.bboxMin = /** @type {Vec3} */ (mn);
  model.bboxMax = /** @type {Vec3} */ (mx);
  model.radius = Math.max(1e-6, length(sub(/** @type {Vec3} */ (mx), /** @type {Vec3} */ (mn))) / 2);
  return model;
}

/** Cheap hash of an index array (samples). @param {Uint32Array|number[]} idx */
function hashIndex(idx) {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(idx.length / 64));
  for (let i = 0; i < idx.length; i += step) { h ^= idx[i]; h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b */
function sameIndex(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Stored explode step (from 0) for a shown step (from 1). 0, negative and empty make step 1 (stored 0). @param {number|null|undefined} v */
export const storedStep = (v) => Math.max(0, Math.round(Number.isFinite(v) ? /** @type {number} */ (v) : 1) - 1);

export class AssemblyModel extends EventTarget {
  constructor() {
    super();
    this.fileName = '';
    this.units = 'mm';
    /** @type {GeometryData[]} */ this.geometries = [];
    /** @type {Part[]} */ this.parts = [];
    /** @type {Map<string, Part>} */ this.partById = new Map();
    /** @type {Map<string, Group>} */ this.groups = new Map();
    /** @type {TreeNode|null} */ this.tree = null;
    /** @type {Vec3} */ this.center = [0, 0, 0];
    /** @type {Vec3} */ this.bboxMin = [-1, -1, -1];
    /** @type {Vec3} */ this.bboxMax = [1, 1, 1];
    this.radius = 1;
    this.globals = defaultGlobals();
    this._groupCounter = 0;
  }

  /** @returns {Part} */
  _makePart(srcName, treePath, nodeId, xf, rgb) {
    const g = this.geometries[xf.geometry];
    const R = quatToMat3(xf.quat);
    const cLocal = /** @type {Vec3} */ (g.bboxMin.map((v, k) => (v + g.bboxMax[k]) / 2));
    const snap = snapToGlobalAxis(normalize(mat3MulVec(R, g.autoDirLocal)), 5);
    /** @type {Part} */
    const p = {
      id: 'p' + this.parts.length, index: this.parts.length, name: srcName, srcName, treePath, nodeId,
      geometry: xf.geometry, stepColor: rgb ? linearToHex(rgb) : null, color: null, opacity: 1,
      axis: defaultAxis(), offset: 0, group: null, visible: true, explodeDir: 'auto', explodeDist: null, explodeStep: 0,
      cut: true, initialName: srcName, trace: null, hatch: null,
      quat: xf.quat, pos: xf.pos, center: add(mat3MulVec(R, cLocal), xf.pos),
      autoDir: snap.dir, autoSnapped: snap.snapped,
      size: length(sub(g.bboxMax, g.bboxMin)),
    };
    this.parts.push(p);
    this.partById.set(p.id, p);
    return p;
  }

  /** The unit that moves: the group if the part has one, else the part. @param {Part} p */
  unitOf(p) {
    return (p.group && this.groups.get(p.group)) || p;
  }

  /** @param {string} gid */
  membersOf(gid) {
    return this.parts.filter((p) => p.group === gid);
  }

  /** Rest center of a part or group. @param {Part|Group} u @returns {Vec3} */
  restCenter(u) {
    if ('center' in u) return u.center;
    const m = this.membersOf(u.id);
    if (!m.length) return this.center;
    return scale(m.reduce((s, p) => add(s, p.center), /** @type {Vec3} */ ([0, 0, 0])), 1 / m.length);
  }

  /** Auto (PCA) direction of a part or group. @param {Part|Group} u @returns {Vec3} */
  autoDir(u) {
    if ('autoDir' in u) return u.autoDir;
    const m = this.membersOf(u.id);
    return m.length ? m[0].autoDir : [0, 0, 1];
  }

  /**
   * Resolved axis line (world) of a part or group, at the rest position.
   * @param {Part|Group} u @returns {{origin: Vec3, dir: Vec3}}
   */
  axisOf(u) {
    const a = u.axis;
    /** @type {Vec3} */
    let d;
    if (a.mode === 'x') d = [1, 0, 0];
    else if (a.mode === 'y') d = [0, 1, 0];
    else if (a.mode === 'z') d = [0, 0, 1];
    else if (a.mode === 'custom') d = normalize(a.dir);
    else d = this.autoDir(u);
    if (a.flip) d = scale(d, -1);
    return { origin: a.origin || this.restCenter(u), dir: d };
  }

  /** Explode offset (model units) of a unit for the global explode value. @param {Part|Group} u */
  explodeOffset(u) {
    if (!this.globals.explode) return 0;
    return this.explodeTarget(u) * this.explodeT(u);
  }

  /**
   * Exploded distance of a unit at Explode 100% (signed, along its axis).
   * 'dist': the distance you set. 'auto', '+', '-': away from the model center, plus a gap.
   * @param {Part|Group} u
   */
  explodeTarget(u) {
    if (u.explodeDir === 'none') return 0;
    if (u.explodeDir === 'dist') return u.explodeDist ?? 0;
    const { dir } = this.axisOf(u);
    const proj = dot(sub(this.restCenter(u), this.center), dir);
    let sign = 0;
    if (u.explodeDir === '+') sign = 1;
    else if (u.explodeDir === '-') sign = -1;
    else if (Math.abs(proj) > 1e-6 * this.radius) sign = Math.sign(proj);
    return sign * (Math.abs(proj) + (this.globals.explodeGap ?? 0.25) * this.radius);
  }

  /** Number of explode steps (largest step + 1). Units move one step after the other. */
  explodeSteps() {
    if (this._steps === undefined) {
      let mx = 0;
      for (const p of this.parts) mx = Math.max(mx, this.unitOf(p).explodeStep || 0);
      this._steps = mx + 1;
    }
    return this._steps;
  }

  /**
   * How far a unit is along its explode move (0..1, more above 100 %).
   * With steps: on the slider 0..100 %, step k moves in the k-th part of the range.
   * @param {Part|Group} u
   */
  explodeT(u) {
    const e = this.globals.explode;
    const S = this.explodeSteps();
    const base = Math.min(e, 1);
    const t = S > 1 ? Math.max(0, Math.min(1, base * S - (u.explodeStep || 0))) : base;
    return t + Math.max(0, e - 1);
  }

  /** Total move of a part from its rest position. @param {Part} p @returns {Vec3} */
  displacement(p) {
    const u = this.unitOf(p);
    const { dir } = this.axisOf(u);
    return scale(dir, u.offset + this.explodeOffset(u));
  }

  /** Displayed color (sRGB hex): part color, else group color, else the scheme. @param {Part} p */
  displayColor(p) {
    return p.color || this.defaultColor(p);
  }

  /** The color a part gets without its own color: group color, else the scheme. @param {Part} p */
  defaultColor(p) {
    const g = p.group ? this.groups.get(p.group) : null;
    return (g && g.color) || this.schemeColor(p);
  }

  /** Color of a part from the color scheme only. @param {Part} p */
  schemeColor(p) {
    const scheme = this.globals.colorScheme;
    if (scheme === 'distinct') {
      // Distinct colors; parts that touch get different ones. Made once (stable while you move parts).
      const same = !!this.globals.colorSameName, seed = this.globals.colorSeed || 0;
      const key = `${same}:${seed}`;
      if (!this._partColors || this._partColorsKey !== key) {
        this._partColors = partModeColors(this, same, seed);
        this._partColorsKey = key;
      }
      return this._partColors.get(p.id) || paletteColor(p.index);
    }
    if (scheme === 'single') return this.globals.singleColor;
    if (scheme === 'axis') {
      const u = this.unitOf(p);
      const d = this.axisOf(u).dir.map(Math.abs);
      if (d[0] > 0.99999) return AXIS_COLORS.x;
      if (d[1] > 0.99999) return AXIS_COLORS.y;
      if (d[2] > 0.99999) return AXIS_COLORS.z;
      return AXIS_COLORS.custom;
    }
    return p.stepColor || DEFAULT_PART_COLOR;
  }

  /**
   * Where the color of a part comes from (highest first: part color, group color, scheme).
   * @param {string|Part} part part id or part
   * @returns {{kind: 'part'|'group'|'scheme', name: string, label: string}}
   */
  colorSource(part) {
    const p = typeof part === 'string' ? this.partById.get(part) : part;
    if (p && p.color) return { kind: 'part', name: '', label: 'From: part color' };
    const g = p && p.group ? this.groups.get(p.group) : null;
    if (g && g.color) return { kind: 'group', name: g.name, label: `From: group '${g.name}'` };
    const name = COLOR_SCHEMES[this.globals.colorScheme] || COLOR_SCHEMES.step;
    return { kind: 'scheme', name, label: `From: scheme (${name})` };
  }

  /** Effective opacity of a part (part x global). @param {Part} p */
  displayOpacity(p) {
    return Math.max(0, Math.min(1, p.opacity * this.globals.globalOpacity));
  }

  /** Read a value for a change. @param {Change} c */
  read(c) {
    if (c.kind === 'global') return clone(this.globals[c.key]);
    if (c.kind === 'groupObj') return clone(this.groups.get(c.id) || null);
    if (c.kind === 'calloutObj') return clone(this.calloutById(c.id));
    if (c.kind === 'callout') { const o = this.calloutById(c.id); return o ? clone(o[c.key]) : undefined; }
    const obj = c.kind === 'part' ? this.partById.get(c.id) : this.groups.get(c.id);
    return obj ? clone(obj[c.key]) : undefined;
  }

  /**
   * Apply changes and send one 'change' event.
   * @param {Change[]} changes
   */
  apply(changes) {
    this._steps = undefined; // explode steps can change
    for (const c of changes) {
      const v = clone(c.value);
      if (c.kind === 'part' && c.key === 'visible') this._bomCache = null;
      if (c.kind === 'global') this.globals[c.key] = v;
      else if (c.kind === 'groupObj') {
        if (v) this.groups.set(c.id, v); else this.groups.delete(c.id);
      } else if (c.kind === 'calloutObj') this._setCallout(c.id, v);
      else if (c.kind === 'callout') {
        const o = this.calloutById(c.id);
        if (o) { if (v === undefined) delete o[c.key]; else o[c.key] = v; }
      } else {
        const obj = c.kind === 'part' ? this.partById.get(c.id) : this.groups.get(c.id);
        if (obj) obj[c.key] = v;
      }
    }
    this.dispatchEvent(new CustomEvent('change', { detail: { changes } }));
  }

  /** Add, replace or (value null) remove a callout. The list stays sorted by id number. @param {string} id @param {Callout|null} v */
  _setCallout(id, v) {
    const list = this.globals.callouts || (this.globals.callouts = []);
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1);
    if (!v) return;
    let k = list.findIndex((x) => calloutNum(x.id) > calloutNum(id));
    if (k < 0) k = list.length;
    list.splice(k, 0, { ...v, id });
  }

  /** @param {string} id @returns {Callout|null} */
  calloutById(id) {
    return (this.globals.callouts || []).find((c) => c.id === id) || null;
  }

  /** New unique callout id ('c' + number). */
  newCalloutId() {
    let n = 0;
    for (const c of this.globals.callouts || []) n = Math.max(n, calloutNum(c.id));
    return 'c' + (n + 1);
  }

  /** Callouts that point to a part. @param {string} partId @returns {Callout[]} */
  calloutsOf(partId) {
    return (this.globals.callouts || []).filter((c) => c.targets.some((t) => t.part === partId));
  }

  /** BOM items in table order (overrides included). Cached until part visibility or the BOM settings change. @returns {import('./bom.js').BomItem[]} */
  bomItems() {
    const b = this.globals.bom;
    // apply() drops the cache when a part is shown or hidden (the quantity can count visible parts only).
    // No per-call scan of the parts: callouts ask for BOM values on every frame.
    const c = this._bomCache;
    if (c && c.b === b && c.n === this.parts.length) return c.items;
    const items = bomItems(this.parts, b);
    this._bomCache = { b, n: this.parts.length, items, by: new Map(items.map((it) => [it.src, it])) };
    return items;
  }

  /** BOM values of a source name (item number, description, ...). @param {string} srcName @returns {{item: number|string, desc: string, pn: string, qty: number|string}} */
  bomInfo(srcName) {
    this.bomItems();
    const it = this._bomCache.by.get(srcName);
    return it ? { item: it.no, desc: it.desc, pn: it.pn, qty: it.qty } : { item: '?', desc: '', pn: srcName, qty: 0 };
  }

  /** Text template of a callout (its own text, or the default for its style and targets). @param {Callout} c */
  calloutTemplate(c) {
    if (c.text !== null && c.text !== undefined) return c.text;
    const parts = c.targets.map((t) => this.partById.get(t.part)).filter(Boolean);
    const one = parts.length > 0 && parts.every((p) => p.srcName === parts[0].srcName);
    return defaultTemplate(c.style, parts.length, one);
  }

  /** Placeholder values of a callout: {name} {qty} {item} {desc}. @param {Callout} c */
  calloutInfo(c) {
    const parts = /** @type {Part[]} */ (c.targets.map((t) => this.partById.get(t.part)).filter(Boolean));
    const srcs = [...new Set(parts.map((p) => p.srcName))];
    const name = parts.length === 1 ? parts[0].name : srcs.length === 1 ? srcs[0] : parts.map((p) => p.name).join(', ');
    const infos = srcs.map((s) => this.bomInfo(s));
    return { name, qty: parts.length, item: infos.map((x) => x.item).join(', '), desc: infos.map((x) => x.desc).filter(Boolean).join(', ') };
  }

  /** Text of a callout with the placeholders filled. @param {Callout} c */
  calloutText(c) {
    return fillTemplate(this.calloutTemplate(c), this.calloutInfo(c));
  }

  /** World position of a callout anchor on a part (moves with the part). @param {Part} p @param {Vec3|null} anchor @returns {Vec3} */
  anchorWorld(p, anchor) {
    const d = this.displacement(p);
    const base = anchor ? add(mat3MulVec(quatToMat3(p.quat), anchor), p.pos) : p.center;
    return add(base, d);
  }

  /** World point to part-local anchor (rest position). @param {Part} p @param {number[]} w @returns {Vec3} */
  localAnchor(p, w) {
    const d = this.displacement(p);
    const v = [w[0] - p.pos[0] - d[0], w[1] - p.pos[1] - d[1], w[2] - p.pos[2] - d[2]];
    const R = quatToMat3(p.quat);
    return /** @type {Vec3} */ ([0, 1, 2].map((k) => R[0][k] * v[0] + R[1][k] * v[1] + R[2][k] * v[2]));
  }

  /** New unique group id. */
  newGroupId() {
    let id;
    do { id = 'g' + ++this._groupCounter; } while (this.groups.has(id));
    return id;
  }

  /** Part ids under a tree node (recursive). @param {TreeNode} node @returns {string[]} */
  partsUnder(node) {
    const out = [...node.partIds];
    for (const c of node.children) out.push(...this.partsUnder(c));
    return out;
  }

  /** Find a tree node by id. @param {string} id @returns {TreeNode|null} */
  findNode(id, node = this.tree) {
    if (!node) return null;
    if (node.id === id) return node;
    for (const c of node.children) {
      const r = this.findNode(id, c);
      if (r) return r;
    }
    return null;
  }

  // ---- change builders (used by commands) ----

  /** Changes that put parts (and their groups) back at rest. @param {string[]} ids @returns {Change[]} */
  resetChanges(ids) {
    /** @type {Change[]} */
    const out = [];
    const groups = new Set();
    for (const id of ids) {
      const p = this.partById.get(id);
      if (!p) continue;
      if (p.group) groups.add(p.group);
      else out.push({ kind: 'part', id, key: 'offset', value: 0 });
    }
    for (const g of groups) out.push({ kind: 'group', id: g, key: 'offset', value: 0 });
    return out;
  }

  /** True if the trace line of this part is drawn. @param {Part} p */
  traceShown(p) {
    if (!p.visible) return false;
    return p.trace === null || p.trace === undefined ? this.globals.traces.show : p.trace;
  }

  /** Hatch of a part's section cap (part setting or the default). @param {Part} p @returns {HatchSpec & {on: boolean}} */
  hatchOf(p) {
    const d = this.globals.section.hatch;
    if (p.hatch) return { ...d, ...p.hatch, on: p.hatch.type !== 'none', spacing: p.hatch.spacing ?? d.spacing ?? this.radius / 25 };
    // Default: neighbors get other angles and spacings, as on a drawing.
    const k = p.index % 4;
    return { ...d, on: d.on && d.type !== 'none', angle: d.vary ? d.angle + (k % 2) * 90 : d.angle,
      spacing: (d.spacing ?? this.radius / 25) * (d.vary && k >= 2 ? 0.65 : 1) };
  }

  /** Section plane position in model units. @param {number} k axis 0..2 @param {{at?: number|null, pos?: number}} pl */
  planeAt(k, pl) {
    if (pl.at !== null && pl.at !== undefined) return pl.at;
    if (pl.pos !== undefined) return this.center[k] - this.radius + 2 * this.radius * pl.pos; // older files
    return this.center[k];
  }

  /** Grid for section positions: 0.1 mm in the model unit. */
  get grid() {
    const u = this.units.split(' ')[0];
    return { mm: 0.1, cm: 0.01, m: 0.0001, in: 0.005, ft: 0.0005 }[u] || 0.1;
  }

  /** Changes back to the state just after loading (all edits, groups and settings). @returns {Change[]} */
  resetSessionChanges() {
    /** @type {Change[]} */
    const out = [];
    for (const p of this.parts) {
      const init = { name: p.initialName, axis: defaultAxis(), offset: 0, color: null, opacity: 1, visible: true,
        group: null, explodeDir: 'auto', explodeDist: null, explodeStep: 0, cut: true, trace: null, hatch: null };
      for (const [k, v] of Object.entries(init)) {
        if (JSON.stringify(p[k]) !== JSON.stringify(v)) out.push({ kind: 'part', id: p.id, key: k, value: v });
      }
    }
    for (const id of this.groups.keys()) out.push({ kind: 'groupObj', id, key: '*', value: null });
    const g = defaultGlobals();
    for (const k of Object.keys(g)) out.push({ kind: 'global', id: '', key: k, value: g[k] });
    return out;
  }

  /** Changes that reset every move and the explode value. @returns {Change[]} */
  resetAllChanges() {
    return [
      ...this.parts.map((p) => /** @type {Change} */ ({ kind: 'part', id: p.id, key: 'offset', value: 0 })),
      ...[...this.groups.keys()].map((g) => /** @type {Change} */ ({ kind: 'group', id: g, key: 'offset', value: 0 })),
      { kind: 'global', id: '', key: 'explode', value: 0 },
    ];
  }
}

// Callouts: text boxes or balloons with leader lines to anchor points on parts.
// Drawn on a 2D canvas over the 3D view, and into screenshots.
// Drag a callout to move it. Select it and drag a small square to put that anchor on another point of the part.

import { fontStack } from './fonts.js';
import { arrangeBoxes } from './callouts.js';
import { BOM_COLS, cellText } from './bom.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Part} Part */
/** @typedef {import('./callouts.js').Callout} Callout */

/**
 * One laid-out callout (CSS pixels, relative to the canvas).
 * anchors: visible targets (i = index in callout.targets). gx, gy: centroid of the anchors.
 * free: placed as a free text box (callout.free, or no parts). cx, cy: box center; dx, dy: box center minus centroid. st: global style with the callout's own style on top.
 * qty: "4X" next to a balloon; qw: its width (with the gap).
 * @typedef {{id: string, c: Callout, free: boolean, anchors: {i: number, partId: string, ax: number, ay: number}[],
 *   x: number, y: number, w: number, h: number, cx: number, cy: number, gx: number, gy: number, dx: number, dy: number,
 *   lines: string[], font: string, size: number, style: string, leader: string, st: any, qty: string, qw: number}} CalloutItem
 */

const PAD_X = 5, PAD_Y = 3;
/** Place of a free text box that has no place (fraction of the view). */
export const DEFAULT_FREE = [0.5, 0.12];

/** Junction of a branch leader: the anchor centroid (gx, gy) moved 40 % toward the box center (cx, cy). */
export const branchJunction = (gx, gy, cx, cy) => [gx + 0.4 * (cx - gx), gy + 0.4 * (cy - gy)];

export class Annotations {
  /**
   * @param {import('./scene.js').Viewer} viewer
   * @param {() => AssemblyModel|null} getModel
   * @param {() => Set<string>} getSelection
   * @param {() => {primary: string|null, ids: Set<string>}} [getCalloutSel]
   */
  constructor(viewer, getModel, getSelection, getCalloutSel = () => ({ primary: null, ids: new Set() })) {
    this.viewer = viewer;
    this.getModel = getModel;
    this.getSelection = getSelection;
    this.getCalloutSel = getCalloutSel;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'overlay-canvas';
    viewer.container.appendChild(this.canvas);
    this.ctx = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    /** @type {CalloutItem[]} */ this.items = [];
    /** BOM table box (CSS px) when shown. */ this.bomBox = /** @type {ReturnType<Annotations['bomLayout']>} */ (null);
    this.showTriad = true;
    this.measure = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
    viewer.addEventListener('render', () => this.draw());
    viewer.addEventListener('resize', () => this._resize());
    this._resize();
  }

  _resize() {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(c.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(c.clientHeight * dpr));
    this.draw();
  }

  /** Size of the view in CSS pixels. @returns {{w: number, h: number}} */
  size() {
    return { w: this.canvas.clientWidth, h: this.canvas.clientHeight };
  }

  /** Compute callout boxes. @returns {CalloutItem[]} */
  layout() {
    const model = this.getModel();
    /** @type {CalloutItem[]} */
    const out = [];
    if (!model || model.globals.labels.show === false) return out;
    const G = model.globals.labels;
    const v = this.viewer;
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    /** @type {{x0: number, y0: number, x1: number, y1: number}|null|undefined} */
    let rect;
    for (const c of model.globals.callouts || []) {
      if (c.show === false) continue;
      const st = { ...G, ...(c.over || {}) };
      /** @type {CalloutItem['anchors']} */
      const anchors = [];
      c.targets.forEach((t, i) => {
        const p = model.partById.get(t.part);
        if (!p || !p.visible) return;
        const mesh = v.meshes.get(p.id);
        if (!mesh || /** @type {any} */ (mesh.material).opacity < 0.05) return;
        let aw = model.anchorWorld(p, t.anchor);
        // Anchor cut away by the section: use the part center; hide only if that is cut away too.
        if (isClippedVec(v, aw, p)) {
          aw = model.anchorWorld(p, null);
          if (isClippedVec(v, aw, p)) return;
        }
        const a = v.project(aw);
        if (a.front) anchors.push({ i, partId: p.id, ax: a.x, ay: a.y });
      });
      // A callout without parts is a free text box (default place if it has none, for example after its parts were deleted).
      const free = c.free || (c.targets.length ? null : DEFAULT_FREE);
      if (c.targets.length && !anchors.length && !free) continue;
      const size = c.size || st.size;
      const font = `${st.bold ? 'bold ' : ''}${size}px ${fontStack(st.font)}`;
      this.measure.font = font;
      const lines = model.calloutText(c).split('\n');
      const tw = Math.max(free ? 36 : 0, ...lines.map((l) => this.measure.measureText(l).width));
      const th = lines.length * size * 1.2;
      let w = Math.ceil(tw) + 2 * PAD_X, h = Math.ceil(th) + 2 * PAD_Y;
      if (c.style === 'balloon') w = h = 2 * Math.ceil(Math.max(size * 0.95, Math.hypot(tw / 2, th / 2) + 2));
      let gx = NaN, gy = NaN;
      if (anchors.length) {
        gx = anchors.reduce((s, a) => s + a.ax, 0) / anchors.length;
        gy = anchors.reduce((s, a) => s + a.ay, 0) / anchors.length;
      }
      let cx, cy;
      if (free) { cx = free[0] * W; cy = free[1] * H; }
      else if (c.off) { cx = gx + c.off[0]; cy = gy + c.off[1]; }
      else {
        // Automatic place: outside the screen rectangle of the model, in the direction of the anchors.
        if (rect === undefined) rect = this._modelRect(model);
        [cx, cy] = autoPlace(rect, gx, gy, w, h, W, H);
      }
      if (!anchors.length) { gx = cx; gy = cy; }
      const qty = c.style === 'balloon' && G.balloonQty !== false && c.targets.length > 1 ? `${c.targets.length}X` : '';
      const qw = qty ? Math.ceil(this.measure.measureText(qty).width) + 4 : 0;
      out.push({ id: c.id, c, free: !!free, anchors, x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, gx, gy, dx: cx - gx, dy: cy - gy,
        lines, font, size, style: c.style, leader: c.leader, st, qty, qw });
    }
    // Automatic boxes: find a free place around the model rectangle (user places stay fixed).
    // If there is none (the view is tight), push them apart with the Arrange push instead.
    const auto = out.filter((it) => !it.c.off && !it.free);
    if (auto.length) {
      const fixed = out.filter((it) => it.c.off || it.free).map((it) => ({ x: it.x, y: it.y, w: it.w + it.qw, h: it.h }));
      const bt = this.bomLayout();
      if (bt) fixed.push({ x: bt.x, y: bt.y, w: bt.w, h: bt.h }); // the BOM table is in the way too
      const r = rect || null;
      const placed = placeAuto(r, auto.map((it) => ({ gx: it.gx, gy: it.gy, w: it.w + it.qw, h: it.h })), fixed, W, H);
      auto.forEach((it, i) => {
        it.x = placed.pos[i][0]; it.y = placed.pos[i][1];
        it.cx = it.x + it.w / 2; it.cy = it.y + it.h / 2;
        it.dx = it.cx - it.gx; it.dy = it.cy - it.gy;
      });
      if (placed.failed) {
        const boxes = out.map((it) => ({ x: it.x, y: it.y, w: it.w + it.qw, h: it.h, movable: !it.c.off && !it.free }));
        if (r) boxes.push({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0, movable: false });
        const pos = arrangeBoxes(boxes, { iterations: out.length > 60 ? 10 : 50 });
        out.forEach((it, i) => {
          if (!boxes[i].movable) return;
          const bw = it.w + it.qw;
          let x = pos[i].x, y = pos[i].y;
          if (W > bw + 8) x = Math.max(4, Math.min(W - bw - 4, x));
          if (H > it.h + 8) y = Math.max(4, Math.min(H - it.h - 4, y));
          it.x = x; it.y = y;
          it.cx = it.x + it.w / 2; it.cy = it.y + it.h / 2;
          it.dx = it.cx - it.gx; it.dy = it.cy - it.gy;
        });
      }
    }
    return out;
  }

  /** Screen rectangle of the visible parts (their boxes projected). null if nothing shows. @param {AssemblyModel} model */
  _modelRect(model) {
    const v = this.viewer;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of model.parts) {
      if (!p.visible) continue;
      const mesh = v.meshes.get(p.id);
      const bb = mesh && mesh.geometry.boundingBox;
      if (!mesh || !bb) continue;
      mesh.updateWorldMatrix(true, false);
      const e = mesh.matrixWorld.elements;
      for (let k = 0; k < 8; k++) {
        const X = k & 1 ? bb.max.x : bb.min.x, Y = k & 2 ? bb.max.y : bb.min.y, Z = k & 4 ? bb.max.z : bb.min.z;
        const a = v.project([e[0] * X + e[4] * Y + e[8] * Z + e[12], e[1] * X + e[5] * Y + e[9] * Z + e[13], e[2] * X + e[6] * Y + e[10] * Z + e[14]]);
        if (a.x < x0) x0 = a.x; if (a.x > x1) x1 = a.x;
        if (a.y < y0) y0 = a.y; if (a.y > y1) y1 = a.y;
      }
    }
    return x0 <= x1 ? { x0, y0, x1, y1 } : null;
  }

  /**
   * Layout of the BOM table (CSS pixels), or null when it is hidden.
   * @returns {{x: number, y: number, w: number, h: number, rowH: number, colW: number[], cols: string[], title: string,
   *   head: string[], rows: string[][], font: string, bold: string, size: number, st: any}|null}
   */
  bomLayout() {
    const model = this.getModel();
    const b = model && model.globals.bom;
    if (!model || !b || !b.show) return null;
    const st = model.globals.labels;
    const size = st.size;
    const font = `${size}px ${fontStack(st.font)}`, bold = `bold ${size}px ${fontStack(st.font)}`;
    const cols = BOM_COLS.filter((c) => b.cols.includes(c[0]));
    const items = model.bomItems();
    const head = cols.map((c) => c[1]);
    const rows = items.map((it) => cols.map((c) => cellText(it, c[0])));
    const m = this.measure;
    const colW = cols.map((c, i) => {
      let w = 0;
      m.font = bold; w = m.measureText(head[i]).width;
      m.font = font;
      for (const r of rows) w = Math.max(w, m.measureText(r[i]).width);
      return Math.ceil(w) + 2 * PAD_X + 2;
    });
    const rowH = Math.ceil(size * 1.2) + 2 * PAD_Y;
    let w = colW.reduce((a, c) => a + c, 0);
    const title = b.title || '';
    if (title) { m.font = bold; w = Math.max(w, Math.ceil(m.measureText(title).width) + 2 * PAD_X + 2); }
    const h = rowH * (rows.length + 1 + (title ? 1 : 0));
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    let x = b.pos ? b.pos[0] * W : W - w - 12, y = b.pos ? b.pos[1] * H : H - h - 12;
    if (!b.pos) { x = Math.max(4, x); y = Math.max(4, y); }
    return { x, y, w, h, rowH, colW, cols: cols.map((c) => c[0]), title, head, rows, font, bold, size, st };
  }

  /** Draw on the overlay (or on a given context, for screenshots). @param {CanvasRenderingContext2D} [ctx] @param {number} [scale] */
  draw(ctx, scale) {
    const own = !ctx;
    const model = this.getModel();
    if (own) {
      ctx = this.ctx;
      scale = this.canvas.width / Math.max(1, this.canvas.clientWidth);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
    const c = /** @type {CanvasRenderingContext2D} */ (ctx);
    // Axis indicator: on screen only (never in screenshots).
    if (own && this.showTriad) this._drawTriad(c, /** @type {number} */ (scale));
    if (!model) { this.items = []; this.bomBox = null; return; }
    const items = this.layout();
    if (own) this.items = items;
    const bom = this.bomLayout();
    if (own) this.bomBox = bom;
    if (!items.length && !bom) return;
    const sel = own ? this.getCalloutSel().ids : new Set();
    c.save();
    c.setTransform(/** @type {number} */ (scale), 0, 0, /** @type {number} */ (scale), 0, 0);
    if (bom) drawBom(c, bom);
    for (const it of items) {
      drawCallout(c, it);
      if (sel.has(it.id)) {
        // Selected: dotted focus rectangle and a square handle at each anchor (screen only).
        c.setLineDash([2, 2]);
        c.strokeStyle = '#000';
        c.lineWidth = 1;
        c.strokeRect(Math.round(it.x) - 1.5, Math.round(it.y) - 1.5, Math.round(it.w) + 4, Math.round(it.h) + 4);
        c.setLineDash([]);
        for (const a of it.anchors) {
          c.fillStyle = '#ffffff';
          c.fillRect(a.ax - 3, a.ay - 3, 6, 6);
          c.strokeRect(a.ax - 3.5, a.ay - 3.5, 7, 7);
        }
      }
    }
    c.restore();
  }

  /** X/Y/Z axis indicator in the bottom-left corner: six half-axes (+X -X +Y -Y +Z -Z). Screen only. */
  _drawTriad(c, scale) {
    const cam = this.viewer.camera;
    const q = cam.quaternion.clone().invert();
    const V = cam.position.constructor;
    const L = 26, NEG = 0.7, ox = 36, oy = this.canvas.clientHeight - 36;
    const base = [['X', [1, 0, 0], '#d02020'], ['Y', [0, 1, 0], '#109030'], ['Z', [0, 0, 1], '#2050e0']];
    const axes = [];
    for (const [n, a, col] of base) {
      const v = new V(...a).applyQuaternion(q);
      axes.push({ label: '+' + n, col, pos: true, v });
      axes.push({ label: '−' + n, col, pos: false, v: v.clone().negate() });
    }
    axes.sort((p, r) => p.v.z - r.v.z); // far axes first
    c.save();
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.lineCap = 'round';
    c.font = 'bold 10px Tahoma, Verdana, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const a of axes) {
      const len = a.pos ? L : L * NEG;
      const x = ox + a.v.x * len, y = oy - a.v.y * len;
      // Axes that point away from the viewer are dimmed.
      c.globalAlpha = a.v.z < -0.2 ? 0.45 : 1;
      c.strokeStyle = a.col;
      c.fillStyle = a.col;
      c.lineWidth = a.pos ? 2 : 1;
      c.setLineDash(a.pos ? [] : [2, 2]);
      c.beginPath(); c.moveTo(ox, oy); c.lineTo(x, y); c.stroke();
      const lr = len + 9;
      c.fillText(a.label, ox + a.v.x * lr, oy - a.v.y * lr);
    }
    c.setLineDash([]);
    c.globalAlpha = 1;
    c.fillStyle = '#404040';
    c.beginPath(); c.arc(ox, oy, 2.5, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  /**
   * What is under the pointer: a callout box or an anchor handle of a selected callout.
   * @param {number} clientX @param {number} clientY
   * @returns {{kind: 'label'|'anchor'|'bom', item: CalloutItem, anchor?: {i: number, partId: string, ax: number, ay: number}, box?: any}|null}
   */
  hit(clientX, clientY) {
    const r = this.viewer.renderer.domElement.getBoundingClientRect();
    const x = clientX - r.left, y = clientY - r.top;
    const sel = this.getCalloutSel().ids;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (!sel.has(it.id)) continue;
      for (const a of it.anchors) if (Math.abs(x - a.ax) <= 6 && Math.abs(y - a.ay) <= 6) return { kind: 'anchor', item: it, anchor: a };
    }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (x >= it.x - 2 && x <= it.x + it.w + 2 && y >= it.y - 2 && y <= it.y + it.h + 2) return { kind: 'label', item: it };
    }
    const bb = this.bomBox;
    if (bb && x >= bb.x && x <= bb.x + bb.w && y >= bb.y && y <= bb.y + bb.h) return { kind: 'bom', box: bb };
    return null;
  }
}

/**
 * Draw one callout: leaders, box (or balloon), text.
 * @param {CanvasRenderingContext2D} c @param {CalloutItem} it
 */
function drawCallout(c, it) {
  const st = it.st;
  const lw = Math.max(0.5, st.leaderWidth);
  const balloon = it.style === 'balloon';
  const r = it.w / 2;
  /** Leader start on the box for a target point. @param {number} tx @param {number} ty */
  const attach = (tx, ty) => {
    if (balloon) {
      const l = Math.hypot(tx - it.cx, ty - it.cy) || 1;
      return [it.cx + ((tx - it.cx) / l) * r, it.cy + ((ty - it.cy) / l) * r];
    }
    if (it.style === 'underline') return [tx < it.cx ? it.x : it.x + it.w, it.y + it.h];
    return [Math.max(it.x, Math.min(tx, it.x + it.w)), Math.max(it.y, Math.min(ty, it.y + it.h))];
  };
  /** @param {number} tx @param {number} ty */
  const inside = (tx, ty) => (balloon ? Math.hypot(tx - it.cx, ty - it.cy) <= r
    : tx >= it.x && tx <= it.x + it.w && ty >= it.y && ty <= it.y + it.h);
  /** @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 */
  const line = (x0, y0, x1, y1) => { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };
  c.strokeStyle = st.leader;
  c.fillStyle = st.leader;
  c.lineWidth = lw;
  c.lineCap = 'round';
  if (it.leader === 'branch' && it.anchors.length >= 2) {
    // One trunk from the box to a junction (anchor centroid moved 40 % toward the box), then a branch to each anchor.
    const [jx, jy] = branchJunction(it.gx, it.gy, it.cx, it.cy);
    if (!inside(jx, jy)) { const [lx, ly] = attach(jx, jy); line(lx, ly, jx, jy); }
    for (const L of it.anchors) {
      line(jx, jy, L.ax, L.ay);
      drawEnd(c, st.end, L.ax, L.ay, jx, jy, lw);
    }
  } else {
    for (const L of it.anchors) {
      if (inside(L.ax, L.ay)) continue;
      const [lx, ly] = attach(L.ax, L.ay);
      line(lx, ly, L.ax, L.ay);
      drawEnd(c, st.end, L.ax, L.ay, lx, ly, lw);
    }
  }
  // Box
  const bw = st.borderWidth ?? 1;
  if (balloon) {
    c.beginPath();
    c.arc(it.cx, it.cy, r, 0, Math.PI * 2);
    if (st.bgOn) { c.fillStyle = st.bg; c.fill(); }
    if (bw > 0) { c.strokeStyle = st.border; c.lineWidth = bw; c.stroke(); }
  } else if (it.style === 'box') {
    if (st.bgOn) { c.fillStyle = st.bg; c.fillRect(it.x, it.y, it.w, it.h); }
    if (bw > 0) {
      c.strokeStyle = st.border;
      c.lineWidth = bw;
      const o = bw % 2 ? 0.5 : 0;
      c.strokeRect(Math.round(it.x) + o, Math.round(it.y) + o, Math.round(it.w), Math.round(it.h));
    }
  } else if (it.style === 'underline') {
    if (st.bgOn) { c.fillStyle = st.bg; c.fillRect(it.x, it.y, it.w, it.h); }
    c.strokeStyle = st.leader;
    c.lineWidth = lw;
    line(it.x, it.y + it.h, it.x + it.w, it.y + it.h);
  } else if (st.bgOn) {
    c.fillStyle = st.bg; c.fillRect(it.x, it.y, it.w, it.h);
  }
  // Text
  c.font = it.font;
  c.fillStyle = st.text;
  const lh = it.size * 1.2;
  if (balloon) {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const y0 = it.cy - ((it.lines.length - 1) * lh) / 2;
    it.lines.forEach((l, i) => c.fillText(l, it.cx, y0 + i * lh + it.size * 0.05));
    if (it.qty) {
      c.textAlign = 'left';
      c.fillText(it.qty, it.x + it.w + 4, it.cy);
    }
    c.textAlign = 'left';
  } else {
    c.textBaseline = 'top';
    it.lines.forEach((l, i) => c.fillText(l, it.x + PAD_X, it.y + PAD_Y + i * lh + it.size * 0.05));
  }
}

/** Anchor test with a real vector. */
function isClippedVec(v, w, p) {
  const V = v.camera.position.constructor;
  return v.isClipped(new V(w[0], w[1], w[2]), p);
}

/** Leader end at the anchor. */
function drawEnd(c, kind, ax, ay, fx, fy, lw) {
  if (kind === 'dot') {
    c.beginPath();
    c.arc(ax, ay, Math.max(2, lw * 2), 0, Math.PI * 2);
    c.fill();
  } else if (kind === 'arrow') {
    const ang = Math.atan2(ay - fy, ax - fx);
    const L = 6 + lw * 3, W = 2.5 + lw * 1.2;
    c.beginPath();
    c.moveTo(ax, ay);
    c.lineTo(ax - L * Math.cos(ang) + W * Math.sin(ang), ay - L * Math.sin(ang) - W * Math.cos(ang));
    c.lineTo(ax - L * Math.cos(ang) - W * Math.sin(ang), ay - L * Math.sin(ang) + W * Math.cos(ang));
    c.closePath();
    c.fill();
  }
}

/**
 * Box center for an automatic callout: from the center of the model rectangle, through the anchor point,
 * out until the box is clear of the rectangle (plus a gap). Then kept inside the view if it fits.
 * @param {{x0: number, y0: number, x1: number, y1: number}|null} r @param {number} gx @param {number} gy anchor centroid
 * @param {number} w @param {number} h box size @param {number} W @param {number} H view size
 */
export function autoPlace(r, gx, gy, w, h, W, H) {
  const mx = r ? (r.x0 + r.x1) / 2 : W / 2, my = r ? (r.y0 + r.y1) / 2 : H / 2;
  const l = Math.hypot(gx - mx, gy - my);
  const ang = l < 1 ? -Math.PI / 4 : Math.atan2(gy - my, gx - mx);
  return ringPoint(r, mx, my, ang, 0, w, h, W, H);
}

/**
 * Box center on the ring around the model rectangle at angle ang (ring 0 = just clear of the rectangle,
 * each further ring is one box height farther out).
 */
function ringPoint(r, mx, my, ang, ring, w, h, W, H) {
  const GAP = 14;
  const hw = r ? (r.x1 - r.x0) / 2 : 0, hh = r ? (r.y1 - r.y0) / 2 : 0;
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const tx = Math.abs(ux) > 1e-6 ? (hw + w / 2 + GAP) / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? (hh + h / 2 + GAP) / Math.abs(uy) : Infinity;
  const t = Math.min(tx, ty) + ring * (h + 6);
  let cx = mx + ux * t, cy = my + uy * t;
  if (W > w + 8) cx = Math.max(w / 2 + 4, Math.min(W - w / 2 - 4, cx));
  if (H > h + 8) cy = Math.max(h / 2 + 4, Math.min(H - h / 2 - 4, cy));
  return [cx, cy];
}

/**
 * Free places for automatic callouts. For each box (taken in angle order around the model), try the ring
 * around the model rectangle at its own angle, then at angles farther and farther to each side, then on
 * rings farther out. The first place that is in the view and does not touch another box or the model wins.
 * Deterministic. failed = true if some box found no free place (it gets its first guess).
 * @param {{x0: number, y0: number, x1: number, y1: number}|null} r model rectangle
 * @param {{gx: number, gy: number, w: number, h: number}[]} items anchor centroid and box size
 * @param {{x: number, y: number, w: number, h: number}[]} fixed boxes that stay (user places)
 * @param {number} W @param {number} H view size
 * @returns {{pos: number[][], failed: boolean}} top-left corner for each item
 */
export function placeAuto(r, items, fixed, W, H) {
  const mx = r ? (r.x0 + r.x1) / 2 : W / 2, my = r ? (r.y0 + r.y1) / 2 : H / 2;
  const obst = fixed.slice();
  if (r) obst.push({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 });
  const free = (x, y, w, h) => {
    if (W > w + 8 && (x < 3 || x + w > W - 3)) return false;
    if (H > h + 8 && (y < 3 || y + h > H - 3)) return false;
    for (const o of obst) if (x - 3 < o.x + o.w && o.x < x + w + 3 && y - 3 < o.y + o.h && o.y < y + h + 3) return false;
    return true;
  };
  const ang = items.map((it) => (Math.hypot(it.gx - mx, it.gy - my) < 1 ? -Math.PI / 4 : Math.atan2(it.gy - my, it.gx - mx)));
  const order = items.map((it, i) => i).sort((a, b) => ang[a] - ang[b] || a - b);
  const steps = items.length > 80 ? 12 : 30, rings = items.length > 80 ? 2 : 4, dth = 0.12;
  const pos = items.map(() => [0, 0]);
  let failed = false;
  for (const i of order) {
    const it = items[i];
    let best = null;
    search: for (let ring = 0; ring < rings; ring++) {
      for (let j = 0; j <= 2 * steps; j++) {
        const off = (j % 2 ? 1 : -1) * Math.ceil(j / 2) * dth; // 0, +1, -1, +2, -2 ...
        const [cx, cy] = ringPoint(r, mx, my, ang[i] + (j === 0 ? 0 : off), ring, it.w, it.h, W, H);
        if (free(cx - it.w / 2, cy - it.h / 2, it.w, it.h)) { best = [cx - it.w / 2, cy - it.h / 2]; break search; }
      }
    }
    if (!best) {
      failed = true;
      const [cx, cy] = ringPoint(r, mx, my, ang[i], 0, it.w, it.h, W, H);
      best = [cx - it.w / 2, cy - it.h / 2];
    }
    pos[i] = best;
    obst.push({ x: best[0], y: best[1], w: it.w, h: it.h });
  }
  return { pos, failed };
}

/**
 * Draw the BOM table: grid, header row, one row per item.
 * @param {CanvasRenderingContext2D} c @param {NonNullable<ReturnType<Annotations['bomLayout']>>} t
 */
function drawBom(c, t) {
  const st = t.st;
  const bw = Math.max(1, st.borderWidth ?? 1);
  const { x, y, w, rowH } = t;
  const nRows = t.rows.length + 1 + (t.title ? 1 : 0);
  c.fillStyle = st.bg;
  c.fillRect(x, y, w, t.h);
  c.strokeStyle = st.border;
  c.lineWidth = 1;
  c.beginPath();
  for (let i = 1; i < nRows; i++) { c.moveTo(x, y + i * rowH + 0.5); c.lineTo(x + w, y + i * rowH + 0.5); }
  let cx = x;
  const top = y + (t.title ? rowH : 0);
  for (let i = 0; i < t.colW.length - 1; i++) { cx += t.colW[i]; c.moveTo(cx + 0.5, top); c.lineTo(cx + 0.5, y + t.h); }
  c.stroke();
  c.lineWidth = bw;
  c.strokeRect(x + bw / 2, y + bw / 2, w - bw, t.h - bw);
  c.fillStyle = st.text;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  let row = 0;
  if (t.title) { c.font = t.bold; c.fillText(t.title, x + PAD_X + 1, y + rowH / 2); row = 1; }
  const line = (/** @type {string[]} */ cells, /** @type {number} */ r, /** @type {string} */ font) => {
    c.font = font;
    let px = x;
    cells.forEach((txt, i) => {
      const centered = t.cols[i] === 'qty' || t.cols[i] === 'no';
      c.textAlign = centered ? 'center' : 'left';
      c.fillText(txt, centered ? px + t.colW[i] / 2 : px + PAD_X + 1, y + (r + 0.5) * rowH + t.size * 0.05);
      px += t.colW[i];
    });
  };
  line(t.head, row, t.bold);
  t.rows.forEach((cells, i) => line(cells, row + 1 + i, t.font));
  c.textAlign = 'left';
}

// Callouts: text boxes or balloons with leader lines to anchor points on parts.
// Drawn on a 2D canvas over the 3D view, and into screenshots.
// Drag a callout to move it. Select it and drag a small square to put that anchor on another point of the part.

import { fontStack } from './fonts.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Part} Part */
/** @typedef {import('./callouts.js').Callout} Callout */

/**
 * One laid-out callout (CSS pixels, relative to the canvas).
 * anchors: visible targets (i = index in callout.targets). gx, gy: centroid of the anchors.
 * cx, cy: box center; dx, dy: box center minus centroid. st: global style with the callout's own style on top.
 * qty: "4X" next to a balloon; qw: its width (with the gap).
 * @typedef {{id: string, c: Callout, anchors: {i: number, partId: string, ax: number, ay: number}[],
 *   x: number, y: number, w: number, h: number, cx: number, cy: number, gx: number, gy: number, dx: number, dy: number,
 *   lines: string[], font: string, size: number, style: string, leader: string, st: any, qty: string, qw: number}} CalloutItem
 */

const PAD_X = 5, PAD_Y = 3;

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
    const mid = v.project(model.center);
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
      if (c.targets.length && !anchors.length && !c.free) continue;
      const size = c.size || st.size;
      const font = `${st.bold ? 'bold ' : ''}${size}px ${fontStack(st.font)}`;
      this.measure.font = font;
      const lines = model.calloutText(c).split('\n');
      const tw = Math.max(c.free ? 36 : 0, ...lines.map((l) => this.measure.measureText(l).width));
      const th = lines.length * size * 1.2;
      let w = Math.ceil(tw) + 2 * PAD_X, h = Math.ceil(th) + 2 * PAD_Y;
      if (c.style === 'balloon') w = h = 2 * Math.ceil(Math.max(size * 0.95, Math.hypot(tw / 2, th / 2) + 2));
      let gx = NaN, gy = NaN;
      if (anchors.length) {
        gx = anchors.reduce((s, a) => s + a.ax, 0) / anchors.length;
        gy = anchors.reduce((s, a) => s + a.ay, 0) / anchors.length;
      }
      let cx, cy;
      if (c.free) { cx = c.free[0] * W; cy = c.free[1] * H; }
      else if (c.off) { cx = gx + c.off[0]; cy = gy + c.off[1]; }
      else {
        // Automatic place: away from the model center on the screen.
        let ux = gx - mid.x, uy = gy - mid.y;
        const l = Math.hypot(ux, uy);
        if (l < 1) { ux = 0.7; uy = -0.7; } else { ux /= l; uy /= l; }
        cx = gx + ux * 70 + (ux >= 0 ? w / 2 : -w / 2);
        cy = gy + uy * 50;
      }
      if (!anchors.length) { gx = cx; gy = cy; }
      const qty = c.style === 'balloon' && G.balloonQty !== false && c.targets.length > 1 ? `${c.targets.length}X` : '';
      const qw = qty ? Math.ceil(this.measure.measureText(qty).width) + 4 : 0;
      out.push({ id: c.id, c, anchors, x: cx - w / 2, y: cy - h / 2, w, h, cx, cy, gx, gy, dx: cx - gx, dy: cy - gy,
        lines, font, size, style: c.style, leader: c.leader, st, qty, qw });
    }
    return out;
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
    if (!model) { this.items = []; return; }
    const items = this.layout();
    if (own) this.items = items;
    if (!items.length) return;
    const sel = own ? this.getCalloutSel().ids : new Set();
    c.save();
    c.setTransform(/** @type {number} */ (scale), 0, 0, /** @type {number} */ (scale), 0, 0);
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

  /** X/Y/Z axis indicator in the bottom-left corner. */
  _drawTriad(c, scale) {
    const cam = this.viewer.camera;
    const q = cam.quaternion.clone().invert();
    const V = cam.position.constructor;
    const L = 26, ox = 36, oy = this.canvas.clientHeight - 36;
    const axes = [['X', [1, 0, 0], '#d02020'], ['Y', [0, 1, 0], '#109030'], ['Z', [0, 0, 1], '#2050e0']]
      .map(([n, a, col]) => ({ n, col, v: new V(...a).applyQuaternion(q) }))
      .sort((p, r) => p.v.z - r.v.z); // far axes first
    c.save();
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.lineWidth = 2;
    c.lineCap = 'round';
    c.font = 'bold 11px Tahoma, Verdana, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const a of axes) {
      const x = ox + a.v.x * L, y = oy - a.v.y * L;
      c.globalAlpha = a.v.z < -0.2 ? 0.55 : 1;
      c.strokeStyle = a.col;
      c.fillStyle = a.col;
      c.beginPath(); c.moveTo(ox, oy); c.lineTo(x, y); c.stroke();
      c.fillText(a.n, ox + a.v.x * (L + 9), oy - a.v.y * (L + 9));
    }
    c.globalAlpha = 1;
    c.fillStyle = '#404040';
    c.beginPath(); c.arc(ox, oy, 2.5, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  /**
   * What is under the pointer: a callout box or an anchor handle of a selected callout.
   * @param {number} clientX @param {number} clientY
   * @returns {{kind: 'label'|'anchor', item: CalloutItem, anchor?: {i: number, partId: string, ax: number, ay: number}}|null}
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
    const jx = it.gx + 0.4 * (it.cx - it.gx), jy = it.gy + 0.4 * (it.cy - it.gy);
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

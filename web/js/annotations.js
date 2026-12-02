// Callout labels: text boxes with leader lines to an anchor point on the part.
// Drawn on a 2D canvas over the 3D view, and into screenshots.
// Drag a label to move it. Drag its anchor dot to put the anchor on another point of the part.

import { fontStack } from './fonts.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Part} Part */

/**
 * One laid-out label box (CSS pixels, relative to the canvas).
 * kind 'part': the label of one part (partId, ax/ay = its anchor, dx/dy = offset).
 * kind 'note': a free note (noteId) with one leader per linked part (anchors).
 * @typedef {{kind: 'part'|'note', partId: string, noteId: string, ax: number, ay: number,
 *   anchors: {partId: string, ax: number, ay: number}[], x: number, y: number, w: number, h: number,
 *   dx: number, dy: number, lines: string[], font: string, size: number}} LabelItem
 */

const PAD_X = 5, PAD_Y = 3;

export class Annotations {
  /**
   * @param {import('./scene.js').Viewer} viewer
   * @param {() => AssemblyModel|null} getModel
   * @param {() => Set<string>} getSelection
   */
  constructor(viewer, getModel, getSelection) {
    this.viewer = viewer;
    this.getModel = getModel;
    this.getSelection = getSelection;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'overlay-canvas';
    viewer.container.appendChild(this.canvas);
    this.ctx = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    /** @type {LabelItem[]} */ this.items = [];
    /** Selected note (screen only). @type {string|null} */ this.noteSel = null;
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

  /** Compute label boxes. @returns {LabelItem[]} */
  layout() {
    const model = this.getModel();
    const out = [];
    if (!model || model.globals.labels.mode === 'off') return out;
    const st = model.globals.labels;
    const v = this.viewer;
    const mid = v.project(model.center);
    for (const p of model.parts) {
      if (!model.labelShown(p)) continue;
      const mesh = v.meshes.get(p.id);
      if (!mesh || /** @type {any} */ (mesh.material).opacity < 0.05) continue;
      let aw = model.labelAnchor(p);
      // Anchor cut away by the section: use the part center; hide only if that is cut away too.
      if (isClippedVec(v, aw, p)) {
        const d = model.displacement(p);
        aw = [p.center[0] + d[0], p.center[1] + d[1], p.center[2] + d[2]];
        if (isClippedVec(v, aw, p)) continue;
      }
      const a = v.project(aw);
      if (!a.front) continue;
      const size = p.label.size || st.size;
      const font = `${st.bold ? 'bold ' : ''}${size}px ${quoteFont(st.font)}`;
      this.measure.font = font;
      const lines = String(p.label.text ?? p.name).split('\n');
      const tw = Math.max(...lines.map((l) => this.measure.measureText(l).width));
      const w = Math.ceil(tw) + 2 * PAD_X, h = Math.ceil(lines.length * size * 1.2) + 2 * PAD_Y;
      let dx = p.label.dx, dy = p.label.dy;
      if (dx === null || dy === null) {
        // Automatic place: away from the model center on the screen.
        let ux = a.x - mid.x, uy = a.y - mid.y;
        const l = Math.hypot(ux, uy);
        if (l < 1) { ux = 0.7; uy = -0.7; } else { ux /= l; uy /= l; }
        dx = ux * 70 + (ux >= 0 ? w / 2 : -w / 2);
        dy = uy * 50;
      }
      out.push({ kind: 'part', partId: p.id, noteId: '', ax: a.x, ay: a.y, anchors: [], x: a.x + dx - w / 2, y: a.y + dy - h / 2, w, h, dx, dy, lines, font, size });
    }
    // Free notes: one box at its position, one leader to each linked part.
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    for (const n of model.globals.notes || []) {
      if (n.show === false) continue;
      const size = st.size;
      const font = `${st.bold ? 'bold ' : ''}${size}px ${quoteFont(st.font)}`;
      this.measure.font = font;
      const lines = String(n.text ?? '').split('\n');
      const tw = Math.max(36, ...lines.map((l) => this.measure.measureText(l).width));
      const w = Math.ceil(tw) + 2 * PAD_X, h = Math.ceil(lines.length * size * 1.2) + 2 * PAD_Y;
      const anchors = [];
      for (const id of n.parts || []) {
        const p = model.partById.get(id);
        if (!p || !p.visible) continue;
        const mesh = v.meshes.get(p.id);
        if (!mesh || /** @type {any} */ (mesh.material).opacity < 0.05) continue;
        const a = v.project(model.labelAnchor(p));
        if (a.front) anchors.push({ partId: id, ax: a.x, ay: a.y });
      }
      const cx = n.pos[0] * W, cy = n.pos[1] * H;
      out.push({ kind: 'note', partId: '', noteId: n.id, ax: 0, ay: 0, anchors, x: cx - w / 2, y: cy - h / 2, w, h, dx: 0, dy: 0, lines, font, size });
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
    const st = model.globals.labels;
    const sel = own ? this.getSelection() : new Set();
    c.save();
    c.setTransform(/** @type {number} */ (scale), 0, 0, /** @type {number} */ (scale), 0, 0);
    for (const it of items) {
      const lw = Math.max(0.5, st.leaderWidth);
      // Leaders: from each anchor to the nearest point of the box (or the underline end).
      const leaders = it.kind === 'part' ? [it] : it.anchors;
      for (const L of leaders) {
        let lx, ly;
        if (st.box === 'underline') {
          ly = it.y + it.h;
          lx = L.ax < it.x + it.w / 2 ? it.x : it.x + it.w;
        } else {
          lx = Math.max(it.x, Math.min(L.ax, it.x + it.w));
          ly = Math.max(it.y, Math.min(L.ay, it.y + it.h));
        }
        c.strokeStyle = st.leader;
        c.fillStyle = st.leader;
        c.lineWidth = lw;
        c.lineCap = 'round';
        const inside = L.ax >= it.x && L.ax <= it.x + it.w && L.ay >= it.y && L.ay <= it.y + it.h;
        if (!inside) {
          c.beginPath();
          c.moveTo(lx, ly);
          c.lineTo(L.ax, L.ay);
          c.stroke();
          drawEnd(c, st.end, L.ax, L.ay, lx, ly, lw);
        }
      }
      // Box
      if (st.box === 'box') {
        if (st.bgOn) { c.fillStyle = st.bg; c.fillRect(it.x, it.y, it.w, it.h); }
        const bw = st.borderWidth ?? 1;
        if (bw > 0) {
          c.strokeStyle = st.border;
          c.lineWidth = bw;
          const o = bw % 2 ? 0.5 : 0;
          c.strokeRect(Math.round(it.x) + o, Math.round(it.y) + o, Math.round(it.w), Math.round(it.h));
        }
      } else if (st.box === 'underline') {
        if (st.bgOn) { c.fillStyle = st.bg; c.fillRect(it.x, it.y, it.w, it.h); }
        c.strokeStyle = st.leader;
        c.lineWidth = lw;
        c.beginPath(); c.moveTo(it.x, it.y + it.h); c.lineTo(it.x + it.w, it.y + it.h); c.stroke();
      } else if (st.bgOn) {
        c.fillStyle = st.bg; c.fillRect(it.x, it.y, it.w, it.h);
      }
      // Text
      c.font = it.font;
      c.fillStyle = st.text;
      c.textBaseline = 'top';
      it.lines.forEach((l, i) => c.fillText(l, it.x + PAD_X, it.y + PAD_Y + i * it.size * 1.2 + it.size * 0.05));
      // Selected: dotted focus rectangle (screen only).
      const selected = it.kind === 'part' ? sel.has(it.partId) : own && this.noteSel === it.noteId;
      if (selected) {
        c.setLineDash([2, 2]);
        c.strokeStyle = '#000';
        c.lineWidth = 1;
        c.strokeRect(Math.round(it.x) - 1.5, Math.round(it.y) - 1.5, Math.round(it.w) + 4, Math.round(it.h) + 4);
        c.setLineDash([]);
      }
      if (selected && it.kind === 'part') {
        c.fillStyle = '#ffffff';
        c.strokeStyle = '#000';
        c.fillRect(it.ax - 3, it.ay - 3, 6, 6);
        c.strokeRect(it.ax - 3.5, it.ay - 3.5, 7, 7);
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
   * What is under the pointer: a label box or an anchor handle.
   * @param {number} clientX @param {number} clientY
   * @returns {{kind: 'label'|'anchor', item: LabelItem}|null}
   */
  hit(clientX, clientY) {
    const r = this.viewer.renderer.domElement.getBoundingClientRect();
    const x = clientX - r.left, y = clientY - r.top;
    const sel = this.getSelection();
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.kind === 'part' && sel.has(it.partId) && Math.abs(x - it.ax) <= 6 && Math.abs(y - it.ay) <= 6) return { kind: 'anchor', item: it };
    }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (x >= it.x - 2 && x <= it.x + it.w + 2 && y >= it.y - 2 && y <= it.y + it.h + 2) return { kind: 'label', item: it };
    }
    return null;
  }
}

/** Anchor test with a real vector. */
function isClippedVec(v, w, p) {
  const V = v.camera.position.constructor;
  return v.isClipped(new V(w[0], w[1], w[2]), p);
}

/** @param {string} f */
function quoteFont(f) {
  return fontStack(f);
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

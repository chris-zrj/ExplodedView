// Drag parts along their locked axis. Math functions are pure and tested in tests.html.
import { closestLineParamToRay, faceAxisFromNormals, normalize, sub, length, cross, quatToMat3, mat3MulVec } from './geomMath.js';

/** @typedef {import('./geomMath.js').Vec3} Vec3 */
/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Change} Change */

export { closestLineParamToRay };

/**
 * New offset for a drag. The part stays on its line: only the line parameter changes.
 * @param {number} startOffset offset when the drag started
 * @param {Vec3} lineOrigin a point on the axis line (fixed for the drag)
 * @param {Vec3} lineDir unit direction of the axis
 * @param {{origin: Vec3, dir: Vec3}} startRay mouse ray at drag start
 * @param {{origin: Vec3, dir: Vec3}} ray mouse ray now
 * @returns {number|null} null if the ray is parallel to the axis
 */
export function dragOffset(startOffset, lineOrigin, lineDir, startRay, ray) {
  const s0 = closestLineParamToRay(lineOrigin, lineDir, startRay.origin, startRay.dir);
  const s1 = closestLineParamToRay(lineOrigin, lineDir, ray.origin, ray.dir);
  if (s0 === null || s1 === null) return null;
  return startOffset + (s1 - s0);
}

/**
 * Axis from two picked points.
 * @param {Vec3} a @param {Vec3} b
 * @returns {{dir: Vec3, origin: Vec3}|null}
 */
export function axisFromTwoPoints(a, b) {
  const d = sub(b, a);
  if (length(d) < 1e-9) return null;
  return { dir: normalize(d), origin: a };
}

/**
 * Axis from a picked B-rep face: flat face -> normal, round face -> cylinder axis.
 * @param {import('./partModel.js').GeometryData} g shared geometry (local coordinates)
 * @param {number[]} quat part rotation [w,x,y,z]
 * @param {number} tri picked triangle index
 * @returns {{kind: string, dir: Vec3}|null}
 */
export function axisFromFace(g, quat, tri) {
  const face = g.brepFaces.find((f) => tri >= f.first && tri <= f.last);
  const first = face ? face.first : tri, last = face ? face.last : tri;
  const R = quatToMat3(quat);
  /** @type {Vec3[]} */
  const normals = [];
  const P = (i) => /** @type {Vec3} */ ([g.position[3 * i], g.position[3 * i + 1], g.position[3 * i + 2]]);
  for (let t = first; t <= last; t++) {
    const a = P(g.triangles[3 * t]), b = P(g.triangles[3 * t + 1]), c = P(g.triangles[3 * t + 2]);
    const n = cross(sub(b, a), sub(c, a));
    if (length(n) < 1e-12) continue;
    normals.push(mat3MulVec(R, normalize(n)));
  }
  if (!normals.length) return null;
  return faceAxisFromNormals(normals);
}

/**
 * Pointer handling on the 3D canvas: click to select, drag a part to move it.
 * Alt + drag (or drag on empty space) turns the camera.
 */
export class AxisDragController {
  /**
   * @param {{
   *   viewer: import('./scene.js').Viewer, getModel: () => AssemblyModel|null,
   *   getSelection: () => Set<string>,
   *   onClick: (hit: any, ev: PointerEvent) => void,
   *   onDragStart: (partId: string) => void,
   *   onDragEnd: (before: Change[], after: Change[]) => void,
   *   onDragMove?: () => void,
   *   isPickMode: () => boolean,
   *   overlayDown?: (e: PointerEvent) => boolean,
   * }} o
   */
  constructor(o) {
    this.o = o;
    this.el = o.viewer.renderer.domElement;
    /** @type {any} */ this.state = null;
    // Capture phase: runs before OrbitControls, so we can turn the camera off in time.
    this.el.addEventListener('pointerdown', (e) => this._down(e), true);
    this.el.addEventListener('pointermove', (e) => this._move(e));
    this.el.addEventListener('pointerup', (e) => this._up(e));
    this.el.addEventListener('pointercancel', (e) => this._up(e, true));
  }

  /** @param {PointerEvent} e */
  _down(e) {
    if (e.button !== 0 || !this.o.getModel()) return;
    // Labels are on top: they take the pointer first.
    if (!this.o.isPickMode() && this.o.overlayDown?.(e)) {
      e.stopImmediatePropagation();
      this.state = null;
      return;
    }
    const hit = this.o.viewer.pick(e.clientX, e.clientY);
    this.state = { id: e.pointerId, x: e.clientX, y: e.clientY, hit, dragging: false };
    if (hit && !e.altKey && !this.o.isPickMode()) {
      // Turn off the camera for this gesture.
      this.o.viewer.controls.enabled = false;
    }
  }

  /** @param {PointerEvent} e */
  _move(e) {
    const s = this.state;
    if (!s || s.id !== e.pointerId) return;
    if (!s.dragging) {
      if (!s.hit || e.altKey || this.o.isPickMode()) return;
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) < 4) return;
      this._begin(e);
    }
    if (!s.dragging) return;
    const model = /** @type {AssemblyModel} */ (this.o.getModel());
    const ray = this._ray(e.clientX, e.clientY);
    const off = dragOffset(0, s.lineOrigin, s.lineDir, s.startRay, ray);
    if (off === null) return;
    // Same delta for every selected unit, each on its own axis.
    model.apply(s.units.map((u) => ({ ...u.ref, key: 'offset', value: u.start + off })));
    this.o.onDragMove?.();
  }

  /** @param {PointerEvent} e */
  _begin(e) {
    const s = this.state;
    const model = /** @type {AssemblyModel} */ (this.o.getModel());
    const hitPart = model.partById.get(s.hit.partId);
    if (!hitPart) return;
    this.o.onDragStart(hitPart.id); // selects the part if it is not selected
    const sel = this.o.getSelection();
    const seen = new Set();
    s.units = [];
    for (const id of sel) {
      const p = model.partById.get(id);
      if (!p || !p.visible) continue;
      const u = model.unitOf(p);
      if (seen.has(u)) continue;
      seen.add(u);
      const kind = 'center' in u ? 'part' : 'group';
      s.units.push({ ref: { kind, id: u.id }, start: u.offset });
    }
    // Reference line: the axis of the grabbed unit, at its current place.
    const ru = model.unitOf(hitPart);
    const ax = model.axisOf(ru);
    const disp = model.displacement(hitPart);
    s.lineOrigin = [ax.origin[0] + disp[0], ax.origin[1] + disp[1], ax.origin[2] + disp[2]];
    s.lineDir = ax.dir;
    s.startRay = this._ray(s.x, s.y);
    s.dragging = true;
    this.el.setPointerCapture(e.pointerId);
  }

  /** @param {number} x @param {number} y */
  _ray(x, y) {
    const r = this.o.viewer.rayFromClient(x, y);
    return { origin: /** @type {Vec3} */ (r.origin.toArray()), dir: /** @type {Vec3} */ (r.direction.toArray()) };
  }

  /** @param {PointerEvent} e @param {boolean} [cancel] */
  _up(e, cancel = false) {
    const s = this.state;
    if (!s || s.id !== e.pointerId) return;
    this.state = null;
    this.o.viewer.controls.enabled = true;
    if (s.dragging) {
      const model = /** @type {AssemblyModel} */ (this.o.getModel());
      const before = s.units.map((u) => ({ ...u.ref, key: 'offset', value: u.start }));
      const after = s.units.map((u) => ({ ...u.ref, key: 'offset', value: model.read({ ...u.ref, key: 'offset' }) }));
      if (cancel) model.apply(before);
      else this.o.onDragEnd(before, after);
      return;
    }
    // A click (little or no movement).
    if (!cancel && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 4) this.o.onClick(s.hit, e);
  }
}

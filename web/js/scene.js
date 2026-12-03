// three.js viewer: meshes, cameras, picking, edges, sections, helpers. Reads the model, does not change it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { featureEdges, weldedNormals } from './edges.js';
import { LINE_TYPES } from './partModel.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Part} Part */

const AXIS_COLOR = 0xff8c00;
const PLANE_COLORS = [0xd03030, 0x20a040, 0x3060e0];
const HIGHLIGHT = new THREE.Color(0x3060ff);
const GLOW = 0x18a0ff; // selection outline
const BLACK = new THREE.Color(0);
const PICK_LAYER = 1;
const PX_PER_MM = 96 / 25.4; // line patterns: mm on paper at 96 dpi
const HATCH_CODE = { none: 0, ansi31: 1, ansi32: 2, ansi33: 3, ansi37: 4, ansi38: 5 };

export class Viewer extends EventTarget {
  /** @param {HTMLElement} container */
  constructor(container) {
    super();
    this.container = container;
    // alpha: transparent screenshots. stencil: section caps.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true, preserveDrawingBuffer: false });
    this.renderer.localClippingEnabled = true;
    this.renderer.domElement.className = 'view-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.background = new THREE.Color(0xe8e8e8);
    this.scene.background = this.background;

    // Two cameras: perspective and orthographic (frustum in CSS pixels, zoom = pixels per model unit).
    this.perspCam = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
    for (const c of [this.perspCam, this.orthoCam]) { c.up.set(0, 0, 1); c.position.set(300, -300, 300); }
    /** @type {THREE.PerspectiveCamera|THREE.OrthographicCamera} */ this.camera = this.perspCam;
    this.scene.add(this.perspCam, this.orthoCam);

    // Lights: sky light plus a head light that follows the camera.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x50565e, 1.7));
    this.lightRig = new THREE.Group();
    const head = new THREE.DirectionalLight(0xffffff, 1.5);
    head.position.set(0.4, 0.6, 1);
    const fill = new THREE.DirectionalLight(0xffffff, 0.45);
    fill.position.set(-1, -0.3, -0.5);
    this.lightRig.add(head, fill, head.target, fill.target);
    this.camera.add(this.lightRig);

    this.modelRoot = new THREE.Group();
    this.capRoot = new THREE.Group(); // section caps
    this.helperRoot = new THREE.Group(); // axis arrows and trace lines
    this.planeRoot = new THREE.Group(); // visible section planes (view aid)
    this.scene.add(this.modelRoot, this.capRoot, this.helperRoot, this.planeRoot);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => this.requestRender());

    /** @type {AssemblyModel|null} */ this.model = null;
    /** @type {Map<string, THREE.Mesh>} */ this.meshes = new Map();
    /** @type {THREE.BufferGeometry[]} */ this.geometries = [];
    /** @type {Map<string, LineSegmentsGeometry>} */ this.edgeGeoms = new Map();
    /** @type {LineMaterial[]} all fat-line materials (resolution update) */ this.lineMats = [];

    this.selected = new Set();
    this.primary = null;
    this.ghost = false;
    // View options (not part of the model). edgeWidth in CSS pixels.
    this.options = {
      edges: false, tangentEdges: true, edgeWidth: 1.1, edgeColor: '#1a1a1a', helpers: true, supersample: false,
      projection: 'persp', showPlanes: true,
      // Fixed image scale: output pixels per model unit at capture scale 1 (orthographic only).
      fixedScale: false, scaleA: 1, scaleB: 1, dpi: 96,
    };

    // Edge materials: [cut?][faint?]
    this.edgeMats = [[this._lineMat(), this._lineMat()], [this._lineMat(), this._lineMat()]];

    // Section state (from model.globals.section).
    this.planes = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];
    /** @type {THREE.Plane[]} shared array: the active planes */ this.activePlanes = [];
    this.cutaway = false;
    /** @type {number[]} indexes of the active planes */ this.activeIdx = [];
    /** @type {THREE.Plane[][]} clip planes of the cap of each active plane */ this.capClip = [[], [], []];
    this.stencilMats = this.planes.map((pl) => [THREE.BackSide, THREE.FrontSide].map((side) => new THREE.MeshBasicMaterial({
      side, colorWrite: false, depthWrite: false, depthTest: false, clippingPlanes: [pl],
      stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
      stencilFail: side === THREE.BackSide ? THREE.IncrementWrapStencilOp : THREE.DecrementWrapStencilOp,
      stencilZFail: side === THREE.BackSide ? THREE.IncrementWrapStencilOp : THREE.DecrementWrapStencilOp,
      stencilZPass: side === THREE.BackSide ? THREE.IncrementWrapStencilOp : THREE.DecrementWrapStencilOp,
    })));
    this.capGeom = new THREE.PlaneGeometry(1, 1);
    /** @type {Map<string, {cap: THREE.Mesh, back: THREE.Mesh, front: THREE.Mesh, pickMat: THREE.MeshBasicMaterial}>} */
    this.caps = new Map();
    this.planeVis = this.planes.map((_, i) => this._makePlaneVisual(i));

    // Selection outline: [cut?] stencil masks, [cut?][inner, outer glow] rings.
    this.outlineGeoms = new Map();
    this.maskMats = [0, 1].map(() => new THREE.MeshBasicMaterial({
      colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
      stencilZFail: THREE.ReplaceStencilOp, stencilFail: THREE.ReplaceStencilOp,
    }));
    this.ringMats = [0, 1].map(() => [[2.5, 1], [7, 0.3]].map(([w, o]) => makeRingMaterial(w, o)));
    this.hideSelection = false; // screenshots: no selection highlight

    // Trace lines: [cut parts, other parts] x [visible part, hidden part].
    this.traces = [0, 1, 2, 3].map((i) => {
      const l = new LineSegments2(new LineSegmentsGeometry(), this._patternMat());
      l.frustumCulled = false;
      l.renderOrder = i >= 2 ? 4 : 5;
      l.visible = false;
      l.raycast = () => {};
      this.helperRoot.add(l);
      return l;
    });
    /** @type {THREE.Object3D[]} */ this.axisHelpers = [];

    this.raycaster = new THREE.Raycaster();
    this.pickRT = new THREE.WebGLRenderTarget(1, 1, { stencilBuffer: true });
    this.pickBuf = new Uint8Array(4);
    this._dirty = true;
    this.continuous = false; // render every frame (video recording)
    this._frames = [];
    this.fps = 0;
    this._resize();
    new ResizeObserver(() => this._resize()).observe(container);
    const loop = () => {
      requestAnimationFrame(loop);
      if (this._dirty || this.continuous) {
        this._dirty = false;
        this.render();
        const now = performance.now();
        this._frames.push(now);
        while (this._frames.length && now - this._frames[0] > 1000) this._frames.shift();
        this.fps = this._frames.length;
      } else if (this._frames.length && performance.now() - this._frames[this._frames.length - 1] > 1000) {
        this._frames.length = 0;
        this.fps = 0;
      }
    };
    requestAnimationFrame(loop);
  }

  /** @returns {LineMaterial} */
  _lineMat() {
    const m = new LineMaterial({ color: 0x1a1a1a, linewidth: 1, worldUnits: false });
    const c = this.renderer.domElement;
    m.resolution.set(c.clientWidth || 1, c.clientHeight || 1);
    this.lineMats.push(m);
    return m;
  }

  /**
   * Fat-line material with a dash pattern (up to 3 dash/gap pairs) in screen pixels.
   * The LineMaterial shader has one dash/gap; we replace that test with a pattern.
   */
  _patternMat() {
    const m = this._lineMat();
    m.dashed = true;
    m.uniforms.dashPat = { value: [1e6, 0, 0, 0, 0, 0] };
    m.uniforms.dashTotal = { value: 1e6 };
    m.fragmentShader = m.fragmentShader
      .replace('uniform float gapSize;', 'uniform float gapSize;\n\t\t\tuniform float dashPat[6];\n\t\t\tuniform float dashTotal;')
      .replace(/if \( mod\( vLineDistance \+ dashOffset, dashSize \+ gapSize \) > dashSize \) discard;[^\n]*/,
        `{ float dd = mod( vLineDistance + dashOffset, dashTotal ); float acc = 0.0; float keep = 0.0;
          for ( int i = 0; i < 6; i ++ ) { acc += dashPat[ i ]; if ( dd < acc ) { keep = ( i - 2 * ( i / 2 ) == 0 ) ? 1.0 : 0.0; break; } }
          if ( keep < 0.5 ) discard; }`);
    return m;
  }

  requestRender() { this._dirty = true; }

  render() {
    this._updateClipRange();
    this._updatePatternScale();
    this.renderer.render(this.scene, this.camera);
    this.dispatchEvent(new Event('render'));
  }

  /** Box of all visible parts at their current (moved) places. */
  sceneBox() {
    if (!this._boxDirty && this._box) return this._box;
    const box = new THREE.Box3(), b = new THREE.Box3();
    for (const m of this.meshes.values()) {
      if (!m.visible || !m.geometry.boundingBox) continue;
      box.union(b.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld));
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    this._box = box;
    this._boxDirty = false;
    return box;
  }

  /** Near/far planes from the current scene size, so parts moved far away are never cut off. */
  _updateClipRange() {
    if (!this.model) return;
    const s = this.sceneBox().getBoundingSphere(new THREE.Sphere());
    const r = s.radius * 1.15 + 1e-6;
    const cam = this.camera;
    // Distance along the view direction from the camera to the scene center.
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const d = s.center.clone().sub(cam.position).dot(fwd);
    let near, far;
    if (cam === this.orthoCam) { near = d - r; far = d + r; } // orthographic: near may be < 0
    else { far = d + r; near = Math.max(d - r, far * 1e-4); }
    if (Math.abs(cam.near - near) > r * 1e-3 || Math.abs(cam.far - far) > r * 1e-3) {
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
  }

  /** World units per CSS pixel at the orbit center. */
  worldPerPx() {
    const h = Math.max(1, this.renderer.domElement.clientHeight);
    if (this.camera === this.orthoCam) return 1 / this.orthoCam.zoom;
    const d = this.camera.position.distanceTo(this.controls.target);
    return (2 * Math.tan(THREE.MathUtils.degToRad(this.perspCam.fov) / 2) * d) / h;
  }

  /** Dash patterns are in pixels: line distance (world) x dashScale = pixels. */
  _updatePatternScale() {
    const k = 1 / Math.max(1e-12, this.worldPerPx());
    for (const t of this.traces) /** @type {any} */ (t.material).dashScale = k;
  }

  /** Device pixel ratio without supersampling (base for screenshot sizes). */
  basePixelRatio() { return Math.min(window.devicePixelRatio || 1, 2); }

  _pixelRatio() {
    const dpr = this.basePixelRatio();
    if (!this.options.supersample) return dpr;
    const w = Math.max(1, this.renderer.domElement.clientWidth);
    return Math.max(dpr, Math.min(dpr * 2, 4096 / w));
  }

  _resize() {
    // CSS size of the canvas itself (the container has a border).
    const c = this.renderer.domElement;
    const w = Math.max(1, c.clientWidth || this.container.clientWidth), h = Math.max(1, c.clientHeight || this.container.clientHeight);
    this.renderer.setPixelRatio(this._pixelRatio());
    this.renderer.setSize(w, h, false);
    this.perspCam.aspect = w / h;
    this.perspCam.updateProjectionMatrix();
    Object.assign(this.orthoCam, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
    this.orthoCam.updateProjectionMatrix();
    // Fat lines: width in CSS pixels, so the resolution is the CSS size.
    for (const m of this.lineMats) m.resolution.set(w, h);
    for (const pair of this.ringMats) for (const m of pair) m.uniforms.resolution.value.set(w, h);
    this.dispatchEvent(new Event('resize'));
    this.requestRender();
  }

  /** @param {string} css color */
  setBackground(css) {
    this.background.set(css);
    this.requestRender();
  }

  // ---------------------------------------------------------------- camera projection, frame, scale

  /** Output pixels per model unit when the scale is fixed (scaleA : scaleB at dpi). */
  fixedPxPerUnit() {
    const o = this.options;
    const u = this.model ? this.model.units.split(' ')[0] : 'mm';
    const mmPerUnit = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 }[u] || 1;
    return (o.dpi / 25.4) * mmPerUnit * (o.scaleA / Math.max(1e-9, o.scaleB));
  }

  /** Perspective or orthographic. The view stays the same size at the orbit center. @param {'persp'|'ortho'} type */
  setProjection(type) {
    const want = type === 'ortho' || this.options.fixedScale ? this.orthoCam : this.perspCam;
    this.options.projection = want === this.orthoCam ? 'ortho' : 'persp';
    if (want !== this.camera) {
      const old = this.camera;
      const wpp = this.worldPerPx();
      const target = this.controls.target;
      const dir = old.position.clone().sub(target).normalize();
      want.up.copy(old.up);
      if (want === this.orthoCam) {
        this.orthoCam.zoom = 1 / wpp;
        const R = this.model ? this.model.radius : 100;
        this.orthoCam.position.copy(target).addScaledVector(dir, R * 6);
        this.orthoCam.near = R * 0.5;
        this.orthoCam.far = R * 14;
      } else {
        const h = Math.max(1, this.renderer.domElement.clientHeight);
        const d = (wpp * h) / (2 * Math.tan(THREE.MathUtils.degToRad(this.perspCam.fov) / 2));
        this.perspCam.position.copy(target).addScaledVector(dir, d);
        const R = this.model ? this.model.radius : 100;
        this.perspCam.near = Math.max(d - R * 4, R * 0.002);
        this.perspCam.far = d + R * 8;
      }
      want.updateProjectionMatrix();
      old.remove(this.lightRig);
      want.add(this.lightRig);
      this.camera = want;
      this.controls.object = want;
      this.controls.update();
    }
    this._applyFixedScale();
    this.requestRender();
  }

  /** Fixed scale: lock the ortho zoom (CSS px per unit = output px per unit / base ratio). */
  _applyFixedScale() {
    const lock = this.options.fixedScale && this.camera === this.orthoCam;
    this.controls.enableZoom = !lock;
    if (lock) {
      this.orthoCam.zoom = this.fixedPxPerUnit() / this.basePixelRatio();
      this.orthoCam.updateProjectionMatrix();
    }
  }

  /** @param {Partial<typeof this.options>} o */
  setOptions(o) {
    const ss = this.options.supersample;
    Object.assign(this.options, o);
    if (ss !== this.options.supersample) this._resize();
    if ('projection' in o || 'fixedScale' in o || 'scaleA' in o || 'scaleB' in o || 'dpi' in o) this.setProjection(this.options.projection);
    this.updateAll();
  }

  /** Model frame (from model.globals.viewFrame): R, U, F unit vectors. */
  frame() {
    const f = this.model ? this.model.globals.viewFrame : { up: [0, 0, 1], front: [0, -1, 0] };
    const U = new THREE.Vector3(...f.up).normalize();
    const F = new THREE.Vector3(...f.front).normalize();
    const R = new THREE.Vector3().crossVectors(U, F).normalize();
    return { R, U, F };
  }

  /** Set the camera up vector (OrbitControls keeps its own rotation from up to +Y). @param {THREE.Vector3} U */
  _setUp(U) {
    this.perspCam.up.copy(U);
    this.orthoCam.up.copy(U);
    const c = /** @type {any} */ (this.controls);
    if (c._quat) {
      c._quat.setFromUnitVectors(U, new THREE.Vector3(0, 1, 0));
      c._quatInverse.copy(c._quat).invert();
    }
  }

  /** Set the camera up to the frame up. */
  _applyFrameUp() {
    const { U } = this.frame();
    if (this.camera.up.distanceTo(U) < 1e-9) return;
    this._setUp(U);
    this.controls.update();
  }

  /** Level the camera (no roll) and keep the view direction. */
  levelView() {
    this._applyFrameUp();
    this.fit();
  }

  /** Center of the parts (all visible parts if no ids). @param {string[]|null} [ids] */
  pivotOf(ids = null) { return this._bounds(ids).center; }

  /**
   * SpaceMouse step (object style, no undo step). pan: camera move [right, up] in screen heights.
   * zoom: log factor, + = closer. rot: turn of the model about the screen axes (right, up, toward you), radians.
   * @param {{pan: number[], zoom: number, rot: number[]}} m @param {THREE.Vector3} pivot
   */
  spaceMove(m, pivot) {
    const cam = this.camera, ctl = this.controls;
    const R = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const U = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const B = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion);
    const size = this.model ? this.model.radius : 100;
    if (m.pan[0] || m.pan[1]) {
      const hgt = this.worldPerPx() * Math.max(1, this.renderer.domElement.clientHeight);
      const d = R.clone().multiplyScalar(m.pan[0] * hgt).addScaledVector(U, m.pan[1] * hgt);
      cam.position.add(d);
      ctl.target.add(d);
    }
    const ang = Math.hypot(m.rot[0], m.rot[1], m.rot[2]);
    if (ang > 1e-9) {
      const axis = R.multiplyScalar(m.rot[0]).addScaledVector(U, m.rot[1]).addScaledVector(B, m.rot[2]).normalize();
      // The model turns by +ang, so the camera turns by -ang around the pivot.
      const q = new THREE.Quaternion().setFromAxisAngle(axis, -ang);
      cam.position.sub(pivot).applyQuaternion(q).add(pivot);
      ctl.target.sub(pivot).applyQuaternion(q).add(pivot);
      this._setUp(cam.up.clone().applyQuaternion(q).normalize());
    }
    if (m.zoom) {
      if (cam === this.orthoCam) {
        if (!this.options.fixedScale) { this.orthoCam.zoom = Math.max(1e-4, this.orthoCam.zoom * Math.exp(m.zoom)); cam.updateProjectionMatrix(); }
      } else {
        // Dolly along the new view direction toward the target. Outside the distance range only
        // moves toward the range are allowed (no snap).
        const off = cam.position.clone().sub(ctl.target);
        const cur = off.length(), lo = size * 0.01, hi = size * 60;
        let len = cur * Math.exp(-m.zoom);
        len = cur > hi ? Math.min(cur, len) : cur < lo ? Math.max(cur, len) : Math.min(hi, Math.max(lo, len));
        if (cur > 1e-12) cam.position.copy(ctl.target).addScaledVector(off.divideScalar(cur), len);
      }
    }
    ctl.update();
    this.requestRender();
  }

  /** Fit the camera to parts (all visible parts if no ids). @param {string[]|null} [ids] */
  fit(ids = null) {
    const sphere = this._bounds(ids);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 1e-12) dir.set(1, -1, 1).normalize();
    this._frame(sphere, dir);
  }

  /** @param {string[]|null} ids */
  _bounds(ids) {
    const box = new THREE.Box3();
    const use = ids && ids.length ? ids.map((i) => this.meshes.get(i)).filter(Boolean) : [...this.meshes.values()].filter((m) => m.visible);
    for (const m of use) box.expandByObject(/** @type {THREE.Object3D} */ (m), false);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    return box.getBoundingSphere(new THREE.Sphere());
  }

  /** @param {THREE.Sphere} sphere @param {THREE.Vector3} dir from the target toward the camera */
  _frame(sphere, dir) {
    const c = this.renderer.domElement;
    const w = Math.max(1, c.clientWidth), h = Math.max(1, c.clientHeight);
    const R = Math.max(sphere.radius, this.model ? this.model.radius : 1);
    this.controls.target.copy(sphere.center);
    if (this.camera === this.orthoCam) {
      this.orthoCam.position.copy(sphere.center).addScaledVector(dir, R * 6);
      this.orthoCam.near = R * 0.5;
      this.orthoCam.far = R * 14;
      this.orthoCam.zoom = Math.min(w, h) / (2 * sphere.radius * 1.08);
      this._applyFixedScale();
      this.orthoCam.updateProjectionMatrix();
    } else {
      const fov = THREE.MathUtils.degToRad(this.perspCam.fov);
      const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * this.perspCam.aspect));
      const dist = (sphere.radius / Math.sin(fit / 2)) * 1.05;
      this.perspCam.position.copy(sphere.center).addScaledVector(dir, dist);
      this.perspCam.near = Math.max(dist - R * 4, R * 0.002);
      this.perspCam.far = dist + R * 8;
      this.perspCam.updateProjectionMatrix();
    }
    this.controls.update();
    this.requestRender();
  }

  /**
   * Standard or cube view in the model frame.
   * @param {string|number[]} v name ('front', 'top', 'iso', ...) or [r, u, f] weights of the frame axes
   */
  setView(v) {
    const names = {
      front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0],
      top: [0, 1, 0], bottom: [0, -1, 0], iso: [1, 1, 1],
    };
    const w = typeof v === 'string' ? (names[v] || names.iso) : v;
    this._applyFrameUp();
    const { R, U, F } = this.frame();
    const d = new THREE.Vector3().addScaledVector(R, w[0]).addScaledVector(U, w[1]).addScaledVector(F, w[2]).normalize();
    // Straight along up: tilt a very small amount to the front, so screen-up is the back.
    if (Math.abs(d.dot(U)) > 0.99999) d.addScaledVector(F, 1e-4).normalize();
    this._frame(this._bounds(null), d);
  }

  /** Look straight at a direction (Normal To). @param {number[]} n */
  lookAlong(n) {
    const d = new THREE.Vector3(...n).normalize();
    // Keep the side that faces the camera now.
    if (d.dot(this.camera.position.clone().sub(this.controls.target)) < 0) d.negate();
    this._applyFrameUp();
    const { U, F } = this.frame();
    if (Math.abs(d.dot(U)) > 0.99999) d.addScaledVector(F, 1e-4).normalize();
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.camera.position.copy(this.controls.target).addScaledVector(d, dist);
    this.controls.update();
    this.requestRender();
  }

  /** Direction from the target to the camera. */
  viewDir() { return this.camera.position.clone().sub(this.controls.target).normalize(); }

  getCameraState() {
    return {
      projection: this.camera === this.orthoCam ? 'ortho' : 'persp',
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      up: this.camera.up.toArray(),
      near: this.camera.near, far: this.camera.far,
      zoom: this.orthoCam.zoom,
    };
  }

  /** @param {any} s */
  setCameraState(s) {
    if (!s) return;
    if (s.projection && s.projection !== (this.camera === this.orthoCam ? 'ortho' : 'persp') && !this.options.fixedScale) {
      this.options.projection = s.projection;
      this.setProjection(s.projection);
    }
    this.camera.position.fromArray(s.position);
    this.controls.target.fromArray(s.target);
    if (s.near) this.camera.near = s.near;
    if (s.far) this.camera.far = s.far;
    if (this.camera === this.orthoCam && s.zoom) this.orthoCam.zoom = s.zoom;
    this._applyFixedScale();
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  // ---------------------------------------------------------------- model

  /** Remove the old model and free GPU memory. */
  clear() {
    for (const m of this.meshes.values()) {
      /** @type {THREE.Material} */ (m.material).dispose();
      m.userData.pickMat.dispose();
    }
    for (const g of this.geometries) g.dispose();
    for (const g of this.edgeGeoms.values()) g.dispose();
    for (const g of this.outlineGeoms.values()) g.dispose();
    this.outlineGeoms.clear();
    for (const c of this.caps.values()) { /** @type {THREE.Material} */ (c.cap.material).dispose(); c.pickMat.dispose(); }
    this.modelRoot.clear();
    this.capRoot.clear();
    this.meshes.clear();
    this.caps.clear();
    this.geometries = [];
    this.edgeGeoms.clear();
    this.selected.clear();
    this.primary = null;
    this._clearAxisHelpers();
    for (const t of this.traces) t.visible = false;
    for (const p of this.planeVis) p.visible = false;
    this.activePlanes.length = 0;
    this.model = null;
    this.requestRender();
  }

  /** @param {AssemblyModel} model */
  setModel(model) {
    this.clear();
    this.model = model;
    // One BufferGeometry per unique shape (shared by repeated parts).
    this.geometries = model.geometries.map((g) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
      if (g.normal && g.normal.length === g.position.length) geo.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
      geo.setIndex(new THREE.BufferAttribute(g.triangles, 1));
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      return geo;
    });
    for (const p of model.parts) {
      // polygonOffset pushes faces back a little, so edge lines do not flicker (z-fighting).
      const mat = new THREE.MeshStandardMaterial({
        metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      });
      const mesh = new THREE.Mesh(this.geometries[p.geometry], mat);
      mesh.userData.partId = p.id;
      mesh.layers.enable(PICK_LAYER);
      // Pick material: id color (index + 1) for GPU picking.
      const id = p.index + 1;
      mesh.userData.pickMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color((id & 255) / 255, ((id >> 8) & 255) / 255, ((id >> 16) & 255) / 255),
        side: THREE.DoubleSide,
      });
      mesh.quaternion.set(p.quat[1], p.quat[2], p.quat[3], p.quat[0]);
      this.meshes.set(p.id, mesh);
      this.modelRoot.add(mesh);
    }
    this.updateAll();
    this.setView('iso');
    // Warm up: compile the pick shader now, not on the first click.
    setTimeout(() => { if (this.model === model) { const r = this.renderer.domElement.getBoundingClientRect(); this.pickId(r.left + 1, r.top + 1); } }, 50);
  }

  /** Update everything (after global changes). */
  updateAll() {
    if (!this.model) return;
    this._boxDirty = true;
    this._applyFrameUp();
    this._updateSection();
    this._updateLineStyles();
    for (const p of this.model.parts) this._updatePart(p);
    this._updateHelpers();
    this._updateCaps();
    this._updatePlanes();
    this.requestRender();
  }

  /** @param {Iterable<string>} ids */
  updateParts(ids) {
    if (!this.model) return;
    this._boxDirty = true;
    for (const id of ids) {
      const p = this.model.partById.get(id);
      if (p) this._updatePart(p);
    }
    this._updateHelpers();
    this._updateCaps();
    this._updatePlanes();
    this.requestRender();
  }

  /** Effective opacity on screen (ghost included). @param {Part} p */
  _opacity(p) {
    let op = /** @type {AssemblyModel} */ (this.model).displayOpacity(p);
    if (this.ghost && this.selected.size && !this.selected.has(p.id)) op = Math.min(op, 0.15);
    return op;
  }

  /** @param {Part} p */
  _updatePart(p) {
    const model = /** @type {AssemblyModel} */ (this.model);
    const mesh = this.meshes.get(p.id);
    if (!mesh) return;
    const d = model.displacement(p);
    mesh.position.set(p.pos[0] + d[0], p.pos[1] + d[1], p.pos[2] + d[2]);
    mesh.updateMatrixWorld();
    mesh.visible = p.visible;
    const mat = /** @type {THREE.MeshStandardMaterial} */ (mesh.material);
    mat.color.set(model.displayColor(p));
    const op = this._opacity(p);
    const transparent = op < 0.999;
    if (mat.transparent !== transparent) mat.needsUpdate = true;
    mat.transparent = transparent;
    mat.opacity = op;
    mat.depthWrite = !transparent; // transparent parts do not hide parts behind them
    const sel = this.selected.has(p.id) && !this.hideSelection;
    mat.emissive.copy(sel ? HIGHLIGHT : BLACK);
    mat.emissiveIntensity = sel ? 0.35 : 0;
    // Section: only parts with cut = true. Solid parts show front faces only (caps close them).
    const cut = this._isCut(p);
    const clip = cut ? this.activePlanes : null;
    if (mat.clippingPlanes !== clip) { mat.clippingPlanes = clip; mat.needsUpdate = true; }
    mat.clipIntersection = this.cutaway;
    const side = cut && !transparent ? THREE.FrontSide : THREE.DoubleSide;
    if (mat.side !== side) { mat.side = side; mat.needsUpdate = true; }
    const pm = mesh.userData.pickMat;
    pm.clippingPlanes = clip;
    pm.clipIntersection = this.cutaway;
    this._updateEdges(p, mesh, cut, op);
    this._updateOutline(p, mesh, cut, sel && p.visible);
  }

  /** Glow outline around a selected part (stencil mask + rings pushed out in screen space). */
  _updateOutline(p, mesh, cut, on) {
    let o = mesh.userData.outline;
    if (!on) { if (o) for (const x of o) x.visible = false; return; }
    if (!o) {
      let g = this.outlineGeoms.get(p.geometry);
      if (!g) {
        const src = this.geometries[p.geometry];
        g = new THREE.BufferGeometry();
        g.setAttribute('position', src.getAttribute('position'));
        g.setIndex(src.getIndex());
        g.setAttribute('oNormal', new THREE.BufferAttribute(weldedNormals(/** @type {AssemblyModel} */ (this.model).geometries[p.geometry]), 3));
        g.boundingSphere = src.boundingSphere;
        g.boundingBox = src.boundingBox;
        this.outlineGeoms.set(p.geometry, g);
      }
      const mask = new THREE.Mesh(src0(this, p), this.maskMats[0]);
      const outer = new THREE.Mesh(g, this.ringMats[0][1]);
      const inner = new THREE.Mesh(g, this.ringMats[0][0]);
      mask.renderOrder = 1e6;
      outer.renderOrder = 1e6 + 1;
      inner.renderOrder = 1e6 + 2;
      o = [mask, outer, inner];
      for (const x of o) { x.raycast = () => {}; x.frustumCulled = false; mesh.add(x); }
      mesh.userData.outline = o;
    }
    const c = cut ? 1 : 0;
    o[0].material = this.maskMats[c];
    o[1].material = this.ringMats[c][1];
    o[2].material = this.ringMats[c][0];
    for (const x of o) x.visible = true;
  }

  /** Hide the selection look (for screenshots) or show it again. @param {boolean} hide */
  setSelectionHidden(hide) {
    if (this.hideSelection === hide) return;
    this.hideSelection = hide;
    if (this.model) for (const p of this.model.parts) this._updatePart(p);
    this._updateCaps();
  }

  /** @param {Part} p */
  _isCut(p) { return !!p.cut && this.activePlanes.length > 0; }

  /** @param {Part} p @param {THREE.Mesh} mesh @param {boolean} cut @param {number} op */
  _updateEdges(p, mesh, cut, op) {
    let e = /** @type {LineSegments2|undefined} */ (mesh.userData.edges);
    if (!this.options.edges || op < 0.03) { if (e) e.visible = false; return; }
    const key = p.geometry + (this.options.tangentEdges ? 't' : 's');
    let g = this.edgeGeoms.get(key);
    if (!g) {
      g = new LineSegmentsGeometry();
      g.setPositions(featureEdges(/** @type {AssemblyModel} */ (this.model).geometries[p.geometry], { tangent: this.options.tangentEdges }));
      this.edgeGeoms.set(key, g);
    }
    if (!e) {
      e = new LineSegments2(g, this.edgeMats[0][0]);
      e.raycast = () => {};
      mesh.add(e);
      mesh.userData.edges = e;
    }
    e.geometry = g;
    e.material = this.edgeMats[cut ? 1 : 0][op < 0.999 ? 1 : 0];
    e.visible = true;
  }

  _updateLineStyles() {
    const o = this.options;
    for (let c = 0; c < 2; c++) for (let f = 0; f < 2; f++) {
      const m = this.edgeMats[c][f];
      m.color.set(o.edgeColor);
      m.linewidth = o.edgeWidth;
      m.transparent = f === 1;
      m.opacity = f === 1 ? 0.3 : 1;
      m.depthWrite = f === 0;
      m.clippingPlanes = c === 1 ? this.activePlanes : null;
      m.clipIntersection = this.cutaway;
      m.needsUpdate = true;
    }
    for (let c = 0; c < 2; c++) {
      for (const m of [this.maskMats[c], ...this.ringMats[c]]) {
        m.clippingPlanes = c === 1 ? this.activePlanes : null;
        m.clipIntersection = this.cutaway;
        m.needsUpdate = true;
      }
    }
    const t = this.model ? this.model.globals.traces : null;
    if (!t) return;
    // Lines 0, 1: the visible part (depth tested unless behind = 'show').
    // Lines 2, 3: the part behind solids, in hidden-line style (behind = 'hidden').
    const main = (LINE_TYPES[t.type] || LINE_TYPES.phantom).pattern;
    const hid = LINE_TYPES.hidden.pattern;
    this.traces.forEach((line, i) => {
      const m = /** @type {any} */ (line.material);
      const hiddenPass = i >= 2;
      const pat = (hiddenPass ? hid : main).map((mm) => mm * PX_PER_MM * (t.scale || 1));
      const arr = [0, 0, 0, 0, 0, 0];
      pat.forEach((v, k) => { arr[k] = v; });
      if (!pat.length) arr[0] = 1e9;
      m.uniforms.dashPat.value = arr;
      m.uniforms.dashTotal.value = arr.reduce((a, b) => a + b, 0);
      m.color.set(t.color);
      m.linewidth = hiddenPass ? Math.max(0.5, t.width * 0.8) : t.width;
      m.transparent = true;
      m.opacity = hiddenPass ? 0.55 : 1;
      m.depthTest = t.behind !== 'show';
      m.depthFunc = hiddenPass ? THREE.GreaterDepth : THREE.LessEqualDepth;
      m.depthWrite = false;
      m.clippingPlanes = i % 2 === 0 ? this.activePlanes : null;
      m.clipIntersection = this.cutaway;
      m.needsUpdate = true;
    });
  }

  // ---------------------------------------------------------------- section planes and caps

  /** Read model.globals.section and set the planes. */
  _updateSection() {
    const model = /** @type {AssemblyModel} */ (this.model);
    const s = model.globals.section;
    this.cutaway = s.mode === 'cutaway';
    this.activePlanes.length = 0;
    this.activeIdx = [];
    s.planes.forEach((ps, i) => {
      const pl = this.planes[i];
      const k = { x: 0, y: 1, z: 2 }[ps.axis] ?? i;
      const v = model.planeAt(k, ps);
      // Default: keep the side below the plane. flip: keep the side above.
      const n = new THREE.Vector3();
      n.setComponent(k, ps.flip ? 1 : -1);
      pl.set(n, ps.flip ? -v : v);
      if (ps.on) { this.activePlanes.push(pl); this.activeIdx.push(i); }
    });
    // Cap of plane i: where the other planes also cut.
    for (const i of this.activeIdx) {
      const others = this.activeIdx.filter((j) => j !== i).map((j) => this.planes[j]);
      this.capClip[i] = this.cutaway ? others.map((pl) => pl.clone().negate()) : others;
    }
  }

  /** True if the point is cut away for this part. @param {THREE.Vector3} pt @param {Part} p */
  isClipped(pt, p) {
    if (!this._isCut(p)) return false;
    const out = this.activePlanes.map((pl) => pl.distanceToPoint(pt) < 0);
    return this.cutaway ? out.every(Boolean) : out.some(Boolean);
  }

  /** Outline and light fill of a section plane (a view aid). @param {number} i */
  _makePlaneVisual(i) {
    const g = new THREE.Group();
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      color: PLANE_COLORS[i], transparent: true, opacity: 0.035, side: THREE.DoubleSide, depthWrite: false,
    }));
    const lg = new LineSegmentsGeometry();
    lg.setPositions([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 0]);
    const lm = this._lineMat();
    lm.color.set(PLANE_COLORS[i]);
    lm.linewidth = 1.5;
    lm.transparent = true;
    lm.opacity = 0.9;
    const line = new LineSegments2(lg, lm);
    for (const o of [fill, line]) { o.raycast = () => {}; o.renderOrder = 30; }
    g.add(fill, line);
    g.visible = false;
    this.planeRoot.add(g);
    return g;
  }

  _updatePlanes() {
    const model = this.model;
    this.planeVis.forEach((g, i) => {
      g.visible = !!model && this.options.showPlanes && this.activeIdx.includes(i);
      if (!g.visible || !model) return;
      const pl = this.planes[i];
      const k = { x: 0, y: 1, z: 2 }[model.globals.section.planes[i].axis] ?? i;
      const c = new THREE.Vector3(...model.center);
      pl.projectPoint(c, g.position);
      // Plane axes: the two other global axes; the outline is the model box on the plane (+6 %).
      const a = [[1, 2], [0, 2], [0, 1]][k];
      const sb = this.sceneBox();
      sb.getCenter(c);
      pl.projectPoint(c, g.position);
      const ext = (j) => (sb.max.getComponent(j) - sb.min.getComponent(j)) * 1.06 + model.radius * 0.02;
      const u = new THREE.Vector3(); u.setComponent(a[0], 1);
      const v = new THREE.Vector3(); v.setComponent(a[1], 1);
      const n = new THREE.Vector3().crossVectors(u, v);
      g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n));
      g.scale.set(ext(a[0]), ext(a[1]), 1);
    });
  }

  /** Stencil caps: solid cut faces for opaque, cut, visible parts that touch a plane. */
  _updateCaps() {
    const model = this.model;
    const used = new Set();
    if (model && model.globals.section.caps && this.activePlanes.length) {
      const box = new THREE.Box3();
      let k = 0;
      for (const p of model.parts) {
        const mesh = this.meshes.get(p.id);
        if (!mesh || !p.visible || !this._isCut(p) || this._opacity(p) < 0.999) continue;
        box.copy(/** @type {THREE.Box3} */ (mesh.geometry.boundingBox)).applyMatrix4(mesh.matrixWorld);
        const hatch = model.hatchOf(p);
        for (const i of this.activeIdx) {
          const pl = this.planes[i];
          if (!box.intersectsPlane(pl)) continue;
          const key = p.id + '|' + i;
          used.add(key);
          const c = this._cap(key, mesh, i);
          const capMat = /** @type {THREE.MeshStandardMaterial} */ (c.cap.material);
          capMat.color.set(model.globals.section.capColor || model.displayColor(p));
          capMat.clippingPlanes = this.capClip[i];
          c.pickMat.clippingPlanes = this.capClip[i];
          const selCap = this.selected.has(p.id) && !this.hideSelection;
          capMat.emissive.copy(selCap ? HIGHLIGHT : BLACK);
          capMat.emissiveIntensity = selCap ? 0.35 : 0;
          // Hatch: lines in the plane, in model units; line width in pixels.
          const hu = capMat.userData.hatch;
          const ax = { x: 0, y: 1, z: 2 }[model.globals.section.planes[i].axis] ?? i;
          const a = [[1, 2], [0, 2], [0, 1]][ax];
          hu.hType.value = hatch.on ? (HATCH_CODE[hatch.type] ?? 1) : 0;
          hu.hAngle.value = THREE.MathUtils.degToRad(hatch.angle);
          hu.hSpacing.value = Math.max(1e-6, hatch.spacing);
          hu.hColor.value.set(hatch.color);
          hu.hWidth.value = hatch.width * (this._hatchScale ?? this.renderer.getPixelRatio());
          hu.hU.value.set(0, 0, 0).setComponent(a[0], 1);
          hu.hV.value.set(0, 0, 0).setComponent(a[1], 1);
          // Quad on the plane at this part (so a part far from the model center still gets its cap).
          const ctr = box.getCenter(new THREE.Vector3());
          pl.projectPoint(ctr, c.cap.position);
          c.cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pl.normal.clone().negate());
          c.cap.scale.setScalar(box.getSize(new THREE.Vector3()).length() * 1.2 + 1e-6);
          // Order: back faces, front faces, cap; one after the other.
          c.back.renderOrder = 10 + 3 * k;
          c.front.renderOrder = 11 + 3 * k;
          c.cap.renderOrder = 12 + 3 * k;
          c.back.visible = c.front.visible = c.cap.visible = true;
          k++;
        }
      }
    }
    for (const [key, c] of this.caps) {
      if (!used.has(key)) c.back.visible = c.front.visible = c.cap.visible = false;
    }
  }

  /** Get or make the cap objects of one part and plane. */
  _cap(key, mesh, i) {
    let c = this.caps.get(key);
    if (c) return c;
    const back = new THREE.Mesh(mesh.geometry, this.stencilMats[i][0]);
    const front = new THREE.Mesh(mesh.geometry, this.stencilMats[i][1]);
    back.raycast = front.raycast = () => {};
    mesh.add(back, front);
    const capMat = makeCapMaterial();
    const cap = new THREE.Mesh(this.capGeom, capMat);
    cap.userData.partId = mesh.userData.partId;
    cap.layers.enable(PICK_LAYER);
    cap.raycast = () => {};
    // Clear the stencil after each cap, so the next part starts at 0.
    cap.onAfterRender = (r) => r.clearStencil();
    const pickMat = new THREE.MeshBasicMaterial({
      color: mesh.userData.pickMat.color.clone(), side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
    });
    this.capRoot.add(cap);
    c = { cap, back, front, pickMat };
    this.caps.set(key, c);
    return c;
  }

  // ---------------------------------------------------------------- selection and helpers

  /** Hatch line width scale for screenshots (buffer px per CSS px); null = normal. @param {number|null} s */
  setHatchScale(s) {
    this._hatchScale = s;
    this._updateCaps();
  }

  /** @param {Iterable<string>} ids @param {string|null} primary */
  setSelection(ids, primary) {
    this.selected = new Set(ids);
    this.primary = primary;
    this.updateAll();
  }

  /** @param {boolean} on */
  setGhost(on) { this.ghost = on; this.updateAll(); }

  _clearAxisHelpers() {
    for (const h of this.axisHelpers) {
      this.helperRoot.remove(h);
      h.traverse((o) => { if (!(o instanceof LineSegments2)) /** @type {any} */ (o).geometry?.dispose(); else o.geometry.dispose(); });
    }
    this.axisHelpers = [];
  }

  _updateHelpers() {
    const model = this.model;
    this._clearAxisHelpers();
    if (!model) return;
    // Axis arrows for selected units (max 24).
    if (this.options.helpers) {
      const units = new Map();
      for (const id of this.selected) {
        const p = model.partById.get(id);
        if (p && p.visible) units.set(model.unitOf(p), p);
        if (units.size >= 24) break;
      }
      if (!this.arrowMats) {
        this.arrowLine = this._lineMat();
        this.arrowLine.color.set(AXIS_COLOR);
        this.arrowLine.linewidth = 2;
        this.arrowLine.depthTest = false;
        this.arrowLine.transparent = true;
        this.arrowMats = new THREE.MeshBasicMaterial({ color: AXIS_COLOR, depthTest: false, transparent: true });
      }
      for (const [u, p] of units) {
        const { origin, dir } = model.axisOf(u);
        const disp = model.displacement(p);
        const o = new THREE.Vector3(origin[0] + disp[0], origin[1] + disp[1], origin[2] + disp[2]);
        const size = 'size' in u ? u.size : model.radius * 0.6;
        const L = Math.max(size * 0.75, model.radius * 0.25);
        this.axisHelpers.push(makeAxisArrow(o, new THREE.Vector3(...dir), L, this.arrowLine, this.arrowMats));
      }
      for (const h of this.axisHelpers) this.helperRoot.add(h);
    }

    // Trace lines: rest center to current center, per part. 0/2: cut parts (clipped), 1/3: others.
    const pts = [[], []];
    for (const p of model.parts) {
      if (!model.traceShown(p)) continue;
      const d = model.displacement(p);
      if (Math.hypot(d[0], d[1], d[2]) < 1e-9) continue;
      pts[this._isCut(p) ? 0 : 1].push(p.center[0], p.center[1], p.center[2], p.center[0] + d[0], p.center[1] + d[1], p.center[2] + d[2]);
    }
    const behind = model.globals.traces.behind;
    this.traces.forEach((line, i) => {
      const set = pts[i % 2];
      if (!set.length || (i >= 2 && behind !== 'hidden')) { line.visible = false; return; }
      line.geometry.dispose();
      const g = new LineSegmentsGeometry();
      g.setPositions(set);
      line.geometry = g;
      line.computeLineDistances();
      line.visible = true;
    });
  }

  // ---------------------------------------------------------------- picking

  /** Ray from client coordinates. @param {number} x @param {number} y */
  rayFromClient(x, y) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }

  /**
   * Part id under the pointer by GPU picking (one 1x1 render with id colors).
   * Fast for big meshes: no ray test against all triangles.
   * @param {number} x @param {number} y @returns {string|null}
   */
  pickId(x, y) {
    if (!this.model) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const px = x - r.left, py = y - r.top;
    if (px < 0 || py < 0 || px >= r.width || py >= r.height) return null;
    const cam = this.camera;
    const swapped = [];
    for (const m of this.meshes.values()) {
      if (!m.visible || /** @type {any} */ (m.material).opacity <= 0.02) { m.layers.disable(PICK_LAYER); swapped.push([m, null]); continue; }
      swapped.push([m, m.material]);
      m.material = m.userData.pickMat;
    }
    for (const c of this.caps.values()) { swapped.push([c.cap, c.cap.material]); c.cap.material = c.pickMat; }
    const bg = this.scene.background;
    const oldClear = this.renderer.getClearAlpha();
    const oldColor = this.renderer.getClearColor(new THREE.Color());
    try {
      this.scene.background = null;
      cam.layers.set(PICK_LAYER);
      cam.setViewOffset(r.width, r.height, px, py, 1, 1);
      this.renderer.setRenderTarget(this.pickRT);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
      for (const c of this.caps.values()) { c.back.layers.enable(PICK_LAYER); c.front.layers.enable(PICK_LAYER); }
      this.renderer.render(this.scene, cam);
      this.renderer.readRenderTargetPixels(this.pickRT, 0, 0, 1, 1, this.pickBuf);
    } finally {
      for (const c of this.caps.values()) { c.back.layers.disable(PICK_LAYER); c.front.layers.disable(PICK_LAYER); }
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(oldColor, oldClear);
      cam.clearViewOffset();
      cam.layers.set(0);
      this.scene.background = bg;
      for (const [m, mat] of swapped) { if (mat) m.material = mat; else m.layers.enable(PICK_LAYER); }
    }
    const b = this.pickBuf;
    const id = b[0] + (b[1] << 8) + (b[2] << 16);
    if (!id || b[3] === 0) return null;
    const p = this.model.parts[id - 1];
    return p ? p.id : null;
  }

  /**
   * Part under the pointer, with the hit point and triangle.
   * @param {number} x @param {number} y
   * @returns {{partId: string, point: THREE.Vector3, faceIndex: number}|null}
   */
  pick(x, y) {
    const id = this.pickId(x, y);
    if (!id || !this.model) return null;
    const p = /** @type {Part} */ (this.model.partById.get(id));
    const mesh = /** @type {THREE.Mesh} */ (this.meshes.get(id));
    const ray = this.rayFromClient(x, y);
    // Exact point: ray test against this one mesh only.
    const hits = this.raycaster.intersectObject(mesh, false);
    for (const h of hits) {
      if (!this.isClipped(h.point, p)) return { partId: id, point: h.point.clone(), faceIndex: h.faceIndex ?? -1 };
    }
    // Hit on a cap: the point is on a section plane.
    let best = null;
    for (const pl of this.activePlanes) {
      const q = ray.intersectPlane(pl, new THREE.Vector3());
      if (!q) continue;
      const others = this.activePlanes.filter((o) => o !== pl).map((o) => o.distanceToPoint(q) < -1e-9);
      const onCut = this.cutaway ? others.every(Boolean) : !others.some(Boolean);
      if (!onCut) continue;
      const dist = q.distanceTo(ray.origin);
      if (!best || dist < best.d) best = { d: dist, q };
    }
    return { partId: id, point: best ? best.q : mesh.getWorldPosition(new THREE.Vector3()), faceIndex: -1 };
  }

  /**
   * Hit point on one part only (for moving a label anchor).
   * @param {string} id @param {number} x @param {number} y @returns {THREE.Vector3|null}
   */
  pickOnPart(id, x, y) {
    const mesh = this.meshes.get(id);
    const p = this.model?.partById.get(id);
    if (!mesh || !p) return null;
    this.rayFromClient(x, y);
    for (const h of this.raycaster.intersectObject(mesh, false)) if (!this.isClipped(h.point, p)) return h.point.clone();
    return null;
  }

  /** Screen position (CSS px, relative to the canvas) of a world point. @param {number[]} w */
  project(w) {
    const v = new THREE.Vector3(w[0], w[1], w[2]).project(this.camera);
    const c = this.renderer.domElement;
    return { x: ((v.x + 1) / 2) * c.clientWidth, y: ((1 - v.y) / 2) * c.clientHeight, front: v.z < 1 && v.z > -1 };
  }
}

/** The part's own geometry (the stencil mask needs no extra attribute). */
function src0(v, p) { return v.geometries[p.geometry]; }

/**
 * Outline ring: the part pushed out by a fixed number of screen pixels along smooth normals,
 * drawn only where the stencil mask (the part itself) is not, so only a ring shows.
 * @param {number} width CSS pixels @param {number} opacity
 */
function makeRingMaterial(width, opacity) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(GLOW) }, opacity: { value: opacity }, width: { value: width }, resolution: { value: new THREE.Vector2(1, 1) } },
    vertexShader: `
      #include <common>
      #include <clipping_planes_pars_vertex>
      attribute vec3 oNormal;
      uniform float width;
      uniform vec2 resolution;
      void main() {
        #include <begin_vertex>
        #include <project_vertex>
        vec3 vn = normalize( normalMatrix * oNormal );
        vec4 cn = projectionMatrix * vec4( vn, 0.0 );
        vec2 d = cn.xy;
        float l = length( d );
        d = l > 1e-6 ? d / l : vec2( 0.0 );
        gl_Position.xy += d * width * 2.0 / resolution * gl_Position.w;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader: `
      #include <clipping_planes_pars_fragment>
      uniform vec3 color;
      uniform float opacity;
      void main() {
        #include <clipping_planes_fragment>
        gl_FragColor = vec4( color, opacity );
      }`,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, clipping: true,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
  });
}

/** Cap material with procedural hatch lines (ANSI patterns) mixed in after lighting. */
function makeCapMaterial() {
  const m = new THREE.MeshStandardMaterial({
    metalness: 0.05, roughness: 0.8, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
  });
  const u = {
    hType: { value: 0 }, hAngle: { value: Math.PI / 4 }, hSpacing: { value: 5 }, hColor: { value: new THREE.Color(0) },
    hWidth: { value: 1 }, hU: { value: new THREE.Vector3(1, 0, 0) }, hV: { value: new THREE.Vector3(0, 1, 0) },
  };
  m.userData.hatch = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHatchPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHatchPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vHatchPos;
uniform float hType; uniform float hAngle; uniform float hSpacing; uniform vec3 hColor; uniform float hWidth;
uniform vec3 hU; uniform vec3 hV;
float hLine( float x ) { // 1 on lines at whole numbers; width in pixels
  float d = abs( fract( x + 0.5 ) - 0.5 );
  float px = d / max( fwidth( x ), 1e-6 );
  return 1.0 - smoothstep( hWidth * 0.5 - 0.5, hWidth * 0.5 + 0.5, px );
}
float hDash( float t, float on ) { return step( fract( t ), on ); }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
if ( hType > 0.5 ) {
  vec2 p = vec2( dot( vHatchPos, hU ), dot( vHatchPos, hV ) ) / hSpacing;
  float ca = cos( hAngle ), sa = sin( hAngle );
  float s = - sa * p.x + ca * p.y; // across the lines
  float t = ca * p.x + sa * p.y; // along the lines
  float k = 0.0;
  if ( hType < 1.5 ) k = hLine( s ); // ANSI31
  else if ( hType < 2.5 ) k = max( hLine( s ), hLine( s - 0.25 ) ); // ANSI32 steel
  else if ( hType < 3.5 ) k = max( hLine( s ), hLine( s - 0.5 ) * hDash( t * 0.8, 0.6 ) ); // ANSI33 bronze
  else if ( hType < 4.5 ) k = max( hLine( s ), hLine( t ) ); // ANSI37 cross
  else k = max( hLine( s ), hLine( t ) * hDash( s, 0.5 ) ); // ANSI38 aluminum
  gl_FragColor.rgb = mix( gl_FragColor.rgb, hColor, k );
}`);
  };
  return m;
}

/** Axis line through o with an arrow cone at the + end. */
function makeAxisArrow(o, dir, L, lineMat, meshMat) {
  const g = new THREE.Group();
  const a = o.clone().addScaledVector(dir, -L), b = o.clone().addScaledVector(dir, L);
  const lg = new LineSegmentsGeometry();
  lg.setPositions([a.x, a.y, a.z, b.x, b.y, b.z]);
  const line = new LineSegments2(lg, lineMat);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(L * 0.045, L * 0.16, 20), meshMat);
  cone.position.copy(b);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(L * 0.025, 12, 8), meshMat);
  dot.position.copy(o);
  for (const o3 of [line, cone, dot]) { o3.renderOrder = 50; o3.raycast = () => {}; }
  g.add(line, cone, dot);
  return g;
}

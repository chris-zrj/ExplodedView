// three.js viewer: meshes, camera, picking, edges, sections, helpers. Reads the model, does not change it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { featureEdges } from './edges.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Part} Part */

const AXIS_COLOR = 0xff8c00;
const HIGHLIGHT = new THREE.Color(0x3060ff);
const BLACK = new THREE.Color(0);
const PICK_LAYER = 1;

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

    // CAD convention: Z is up.
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(300, -300, 300);
    this.scene.add(this.camera);

    // Lights: sky light plus a head light that follows the camera.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x50565e, 1.7));
    const head = new THREE.DirectionalLight(0xffffff, 1.5);
    head.position.set(0.4, 0.6, 1);
    this.camera.add(head);
    const fill = new THREE.DirectionalLight(0xffffff, 0.45);
    fill.position.set(-1, -0.3, -0.5);
    this.camera.add(fill);

    this.modelRoot = new THREE.Group();
    this.capRoot = new THREE.Group(); // section caps
    this.helperRoot = new THREE.Group(); // axis arrows and trace lines
    this.scene.add(this.modelRoot, this.capRoot, this.helperRoot);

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
    this.options = { edges: false, tangentEdges: true, edgeWidth: 1.1, edgeColor: '#1a1a1a', helpers: true, supersample: false };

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

    // Trace lines: [cut parts, other parts].
    this.traces = [0, 1].map(() => {
      const l = new LineSegments2(new LineSegmentsGeometry(), this._lineMat());
      l.frustumCulled = false;
      l.renderOrder = 5;
      l.visible = false;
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
    m.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
    this.lineMats.push(m);
    return m;
  }

  requestRender() { this._dirty = true; }

  render() {
    this.renderer.render(this.scene, this.camera);
    this.dispatchEvent(new Event('render'));
  }

  _pixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    if (!this.options.supersample) return Math.min(dpr, 2);
    // Supersampling: 2x the device ratio, but max 4096 px wide.
    const w = Math.max(1, this.renderer.domElement.clientWidth);
    return Math.max(dpr, Math.min(dpr * 2, 4096 / w));
  }

  _resize() {
    // CSS size of the canvas itself (the container has a border).
    const c = this.renderer.domElement;
    const w = Math.max(1, c.clientWidth || this.container.clientWidth), h = Math.max(1, c.clientHeight || this.container.clientHeight);
    this.renderer.setPixelRatio(this._pixelRatio());
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Fat lines: width in CSS pixels, so the resolution is the CSS size.
    for (const m of this.lineMats) m.resolution.set(w, h);
    this.dispatchEvent(new Event('resize'));
    this.requestRender();
  }

  /** @param {string} css color */
  setBackground(css) {
    this.background.set(css);
    this.requestRender();
  }

  // ---------------------------------------------------------------- model

  /** Remove the old model and free GPU memory. */
  clear() {
    for (const m of this.meshes.values()) {
      /** @type {THREE.Material} */ (m.material).dispose();
      m.userData.pickMat.dispose();
      m.userData.mainMat?.dispose();
    }
    for (const g of this.geometries) g.dispose();
    for (const g of this.edgeGeoms.values()) g.dispose();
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
    this._updateSection();
    this._updateLineStyles();
    for (const p of this.model.parts) this._updatePart(p);
    this._updateHelpers();
    this._updateCaps();
    this.requestRender();
  }

  /** @param {Iterable<string>} ids */
  updateParts(ids) {
    if (!this.model) return;
    for (const id of ids) {
      const p = this.model.partById.get(id);
      if (p) this._updatePart(p);
    }
    this._updateHelpers();
    this._updateCaps();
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
    const sel = this.selected.has(p.id);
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
    const t = this.model ? this.model.globals.traces : null;
    if (t) {
      this.traces.forEach((line, i) => {
        const m = /** @type {LineMaterial} */ (line.material);
        m.color.set(t.color);
        m.linewidth = t.width;
        m.dashed = !!t.dashed;
        m.dashSize = (this.model?.radius || 1) * 0.025;
        m.gapSize = (this.model?.radius || 1) * 0.018;
        m.depthTest = false;
        m.transparent = true;
        m.clippingPlanes = i === 0 ? this.activePlanes : null;
        m.clipIntersection = this.cutaway;
        m.needsUpdate = true;
      });
    }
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
      const v = sectionCoord(model, k, ps.pos);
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
          capMat.emissive.copy(this.selected.has(p.id) ? HIGHLIGHT : BLACK);
          capMat.emissiveIntensity = this.selected.has(p.id) ? 0.35 : 0;
          // Big quad on the plane, at the model center.
          const ctr = new THREE.Vector3(...model.center);
          pl.projectPoint(ctr, c.cap.position);
          c.cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pl.normal.clone().negate());
          c.cap.scale.setScalar(model.radius * 4);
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
    const capMat = new THREE.MeshStandardMaterial({
      metalness: 0.05, roughness: 0.8, side: THREE.DoubleSide,
      stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
    });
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

  /** @param {Iterable<string>} ids @param {string|null} primary */
  setSelection(ids, primary) {
    this.selected = new Set(ids);
    this.primary = primary;
    this.updateAll();
  }

  /** @param {boolean} on */
  setGhost(on) { this.ghost = on; this.updateAll(); }

  /** @param {Partial<typeof this.options>} o */
  setOptions(o) {
    const ss = this.options.supersample;
    Object.assign(this.options, o);
    if (ss !== this.options.supersample) this._resize();
    this.updateAll();
  }

  _clearAxisHelpers() {
    for (const h of this.axisHelpers) {
      this.helperRoot.remove(h);
      h.traverse((o) => { /** @type {any} */ (o).geometry?.dispose(); });
    }
    this.axisHelpers = [];
  }

  _updateHelpers() {
    const model = this.model;
    this._clearAxisHelpers();
    if (!model) return;
    this.helperRoot.visible = this.options.helpers || model.globals.traces.show;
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

    // Trace lines: rest center to current center. Line 0: cut parts (clipped), line 1: others.
    const pts = [[], []];
    if (model.globals.traces.show) {
      for (const p of model.parts) {
        if (!p.visible) continue;
        const d = model.displacement(p);
        if (Math.hypot(d[0], d[1], d[2]) < 1e-9) continue;
        pts[this._isCut(p) ? 0 : 1].push(p.center[0], p.center[1], p.center[2], p.center[0] + d[0], p.center[1] + d[1], p.center[2] + d[2]);
      }
    }
    this.traces.forEach((line, i) => {
      if (!pts[i].length) { line.visible = false; return; }
      line.geometry.dispose();
      const g = new LineSegmentsGeometry();
      g.setPositions(pts[i]);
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
      // Stencil children (layer 0) are skipped; enable them for correct caps.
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

  // ---------------------------------------------------------------- camera

  /** Fit the camera to parts (all visible parts if no ids). @param {string[]|null} [ids] */
  fit(ids = null) {
    const box = new THREE.Box3();
    const use = ids && ids.length ? ids.map((i) => this.meshes.get(i)).filter(Boolean) : [...this.meshes.values()].filter((m) => m.visible);
    for (const m of use) box.expandByObject(/** @type {THREE.Object3D} */ (m), false);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 1e-12) dir.set(1, -1, 1).normalize();
    this._frame(sphere, dir);
  }

  /** @param {THREE.Sphere} sphere @param {THREE.Vector3} dir */
  _frame(sphere, dir) {
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * this.camera.aspect));
    const dist = (sphere.radius / Math.sin(fit / 2)) * 1.05;
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(dir, dist);
    const R = Math.max(sphere.radius, this.model ? this.model.radius : 1);
    this.camera.near = Math.max(dist - R * 4, R * 0.002);
    this.camera.far = dist + R * 8;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  /** Standard views. Z is up. @param {'front'|'back'|'top'|'bottom'|'left'|'right'|'iso'} name */
  setView(name) {
    const dirs = {
      front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0],
      top: [0, -1e-4, 1], bottom: [0, -1e-4, -1], iso: [1, -1, 0.8],
    };
    const d = new THREE.Vector3(...(dirs[name] || dirs.iso)).normalize();
    const box = new THREE.Box3();
    for (const m of this.meshes.values()) if (m.visible) box.expandByObject(m, false);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    this._frame(box.getBoundingSphere(new THREE.Sphere()), d);
  }

  getCameraState() {
    return {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      near: this.camera.near, far: this.camera.far,
    };
  }

  /** @param {{position: number[], target: number[], near?: number, far?: number}} s */
  setCameraState(s) {
    if (!s) return;
    this.camera.position.fromArray(s.position);
    this.controls.target.fromArray(s.target);
    if (s.near) this.camera.near = s.near;
    if (s.far) this.camera.far = s.far;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }
}

/** Plane coordinate for 0..1 across the model box. @param {AssemblyModel} model @param {number} k @param {number} t */
export function sectionCoord(model, k, t) {
  return model.center[k] - model.radius + 2 * model.radius * t;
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

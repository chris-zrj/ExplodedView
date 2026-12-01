// three.js viewer: meshes, camera, picking, helpers. Reads the model, does not change it.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Part} Part */

const AXIS_COLOR = 0xffb224;
const LEADER_COLOR = 0x8a8f98;
const HIGHLIGHT = new THREE.Color(0x2f7bf5);

export class Viewer extends EventTarget {
  /** @param {HTMLElement} container */
  constructor(container) {
    super();
    this.container = container;
    // alpha: true so a capture can have a transparent background.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.domElement.className = 'view-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.background = new THREE.Color(0x20242b);
    this.scene.background = this.background;

    // CAD convention: Z is up.
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(300, -300, 300);
    this.scene.add(this.camera);

    // Lights: soft sky light plus a head light that follows the camera.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404650, 1.6));
    const head = new THREE.DirectionalLight(0xffffff, 1.6);
    head.position.set(0.4, 0.6, 1);
    this.camera.add(head);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1, -0.3, -0.5);
    this.camera.add(fill);

    this.modelRoot = new THREE.Group();
    this.helperRoot = new THREE.Group(); // axis arrows and leader lines
    this.labelRoot = new THREE.Group();
    this.scene.add(this.modelRoot, this.helperRoot, this.labelRoot);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = false;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => this.requestRender());

    /** @type {AssemblyModel|null} */ this.model = null;
    /** @type {Map<string, THREE.Mesh>} */ this.meshes = new Map();
    /** @type {THREE.BufferGeometry[]} */ this.geometries = [];
    /** @type {Map<number, THREE.BufferGeometry>} */ this.edgeGeoms = new Map();
    this.edgeMaterial = new THREE.LineBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.55 });

    this.selected = new Set();
    this.primary = null;
    this.ghost = false;
    this.options = { edges: false, labels: false, leaders: true, helpers: true };
    this.section = { enabled: false, axis: 'z', pos: 0.5, flip: false };
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

    this.leaderGeom = new THREE.BufferGeometry();
    this.leaders = new THREE.LineSegments(this.leaderGeom,
      new THREE.LineDashedMaterial({ color: LEADER_COLOR, dashSize: 1, gapSize: 1, depthTest: false, transparent: true }));
    this.leaders.renderOrder = 9;
    this.leaders.frustumCulled = false;
    this.helperRoot.add(this.leaders);
    /** @type {THREE.Object3D[]} */ this.axisHelpers = [];
    /** @type {Map<string, THREE.Sprite>} */ this.labels = new Map();

    this.raycaster = new THREE.Raycaster();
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

  requestRender() { this._dirty = true; }

  render() {
    this.renderer.render(this.scene, this.camera);
    this.dispatchEvent(new Event('render'));
  }

  _resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
    for (const m of this.meshes.values()) /** @type {THREE.Material} */ (m.material).dispose();
    for (const g of this.geometries) g.dispose();
    for (const g of this.edgeGeoms.values()) g.dispose();
    for (const s of this.labels.values()) { s.material.map?.dispose(); s.material.dispose(); }
    this.modelRoot.clear();
    this.labelRoot.clear();
    this.meshes.clear();
    this.geometries = [];
    this.edgeGeoms.clear();
    this.labels.clear();
    this.selected.clear();
    this.primary = null;
    this._clearAxisHelpers();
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
      const mat = new THREE.MeshStandardMaterial({ metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(this.geometries[p.geometry], mat);
      mesh.userData.partId = p.id;
      mesh.quaternion.set(p.quat[1], p.quat[2], p.quat[3], p.quat[0]);
      this.meshes.set(p.id, mesh);
      this.modelRoot.add(mesh);
    }
    const r = model.radius;
    this.leaders.material.dashSize = r * 0.02;
    this.leaders.material.gapSize = r * 0.015;
    this.updateAll();
    this.setView('iso');
  }

  updateAll() {
    if (!this.model) return;
    for (const p of this.model.parts) this._updatePart(p);
    this._updateHelpers();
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
    this.requestRender();
  }

  /** @param {Part} p */
  _updatePart(p) {
    const model = /** @type {AssemblyModel} */ (this.model);
    const mesh = this.meshes.get(p.id);
    if (!mesh) return;
    const d = model.displacement(p);
    mesh.position.set(p.pos[0] + d[0], p.pos[1] + d[1], p.pos[2] + d[2]);
    mesh.visible = p.visible;
    const mat = /** @type {THREE.MeshStandardMaterial} */ (mesh.material);
    mat.color.set(model.displayColor(p));
    let op = model.displayOpacity(p);
    if (this.ghost && this.selected.size && !this.selected.has(p.id)) op = Math.min(op, 0.15);
    const transparent = op < 0.999;
    if (mat.transparent !== transparent) mat.needsUpdate = true;
    mat.transparent = transparent;
    mat.opacity = op;
    mat.depthWrite = !transparent; // transparent parts do not hide parts behind them
    mat.emissive.copy(this.selected.has(p.id) ? HIGHLIGHT : new THREE.Color(0));
    mat.emissiveIntensity = this.selected.has(p.id) ? 0.45 : 0;
    const wantClip = this.section.enabled;
    if (!!mat.clippingPlanes !== wantClip) {
      mat.clippingPlanes = wantClip ? [this.clipPlane] : null;
      this.edgeMaterial.clippingPlanes = mat.clippingPlanes;
      mat.needsUpdate = true;
      this.edgeMaterial.needsUpdate = true;
    }
    this._updateEdges(p, mesh);
    this._updateLabel(p, mesh);
  }

  /** @param {Part} p @param {THREE.Mesh} mesh */
  _updateEdges(p, mesh) {
    let e = /** @type {THREE.LineSegments|undefined} */ (mesh.userData.edges);
    if (this.options.edges) {
      if (!e) {
        let g = this.edgeGeoms.get(p.geometry);
        if (!g) { g = new THREE.EdgesGeometry(this.geometries[p.geometry], 25); this.edgeGeoms.set(p.geometry, g); }
        e = new THREE.LineSegments(g, this.edgeMaterial);
        e.raycast = () => {};
        mesh.add(e);
        mesh.userData.edges = e;
      }
      e.visible = /** @type {any} */ (mesh.material).opacity > 0.05;
    } else if (e) {
      e.visible = false;
    }
  }

  /** @param {Part} p @param {THREE.Mesh} mesh */
  _updateLabel(p, mesh) {
    let s = this.labels.get(p.id);
    if (!this.options.labels || !p.visible) { if (s) s.visible = false; return; }
    if (!s || s.userData.text !== p.name) {
      if (s) { s.material.map?.dispose(); s.material.dispose(); this.labelRoot.remove(s); }
      s = makeLabel(p.name);
      this.labels.set(p.id, s);
      this.labelRoot.add(s);
    }
    s.visible = true;
    const c = this._currentCenter(p);
    s.position.set(c[0], c[1], c[2]);
    void mesh;
  }

  /** Current world center of a part. @param {Part} p */
  _currentCenter(p) {
    const d = /** @type {AssemblyModel} */ (this.model).displacement(p);
    return [p.center[0] + d[0], p.center[1] + d[1], p.center[2] + d[2]];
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

  /** @param {Partial<{edges: boolean, labels: boolean, leaders: boolean, helpers: boolean}>} o */
  setOptions(o) { Object.assign(this.options, o); this.updateAll(); }

  /** @param {Partial<{enabled: boolean, axis: string, pos: number, flip: boolean}>} s */
  setSection(s) {
    Object.assign(this.section, s);
    if (this.model) {
      const k = { x: 0, y: 1, z: 2 }[this.section.axis] ?? 2;
      const c = this.model.center[k], r = this.model.radius;
      const v = c - r + 2 * r * this.section.pos;
      const n = new THREE.Vector3(); n.setComponent(k, this.section.flip ? 1 : -1);
      this.clipPlane.set(n, this.section.flip ? -v : v);
    }
    this.updateAll();
  }

  _clearAxisHelpers() {
    for (const h of this.axisHelpers) {
      this.helperRoot.remove(h);
      h.traverse((o) => { /** @type {any} */ (o).geometry?.dispose(); /** @type {any} */ (o).material?.dispose(); });
    }
    this.axisHelpers = [];
  }

  _updateHelpers() {
    const model = this.model;
    this._clearAxisHelpers();
    if (!model) return;
    this.helperRoot.visible = this.options.helpers;
    // Axis arrows for selected units (max 24, to stay fast).
    const units = new Map();
    for (const id of this.selected) {
      const p = model.partById.get(id);
      if (p && p.visible) units.set(model.unitOf(p), p);
      if (units.size >= 24) break;
    }
    for (const [u, p] of units) {
      const { origin, dir } = model.axisOf(u);
      const disp = model.displacement(p);
      const o = new THREE.Vector3(origin[0] + disp[0], origin[1] + disp[1], origin[2] + disp[2]);
      const size = 'size' in u ? u.size : model.radius * 0.6;
      const L = Math.max(size * 0.75, model.radius * 0.25);
      this.axisHelpers.push(makeAxisArrow(o, new THREE.Vector3(...dir), L));
    }
    for (const h of this.axisHelpers) this.helperRoot.add(h);

    // Leader lines: rest center to current center.
    const pts = [];
    if (this.options.leaders) {
      for (const p of model.parts) {
        if (!p.visible) continue;
        const d = model.displacement(p);
        if (Math.hypot(d[0], d[1], d[2]) < 1e-9) continue;
        pts.push(p.center[0], p.center[1], p.center[2], p.center[0] + d[0], p.center[1] + d[1], p.center[2] + d[2]);
      }
    }
    this.leaderGeom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.leaders.computeLineDistances();
    this.leaders.visible = pts.length > 0;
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
   * First visible part under the pointer.
   * @param {number} x @param {number} y
   * @returns {{partId: string, point: THREE.Vector3, faceIndex: number}|null}
   */
  pick(x, y) {
    if (!this.model) return null;
    this.rayFromClient(x, y);
    const list = [...this.meshes.values()].filter((m) => m.visible && /** @type {any} */ (m.material).opacity > 0.02);
    const hits = this.raycaster.intersectObjects(list, false);
    for (const h of hits) {
      if (this.section.enabled && this.clipPlane.distanceToPoint(h.point) < 0) continue;
      return { partId: h.object.userData.partId, point: h.point.clone(), faceIndex: h.faceIndex ?? -1 };
    }
    return null;
  }

  // ---------------------------------------------------------------- camera

  /** Fit the camera to parts (all visible parts if no ids). @param {string[]|null} [ids] */
  fit(ids = null) {
    const box = new THREE.Box3();
    const use = ids && ids.length ? ids.map((i) => this.meshes.get(i)).filter(Boolean) : [...this.meshes.values()].filter((m) => m.visible);
    for (const m of use) box.expandByObject(/** @type {THREE.Object3D} */ (m));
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
    for (const m of this.meshes.values()) if (m.visible) box.expandByObject(m);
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

/** Axis line through o with an arrow cone at the + end. */
function makeAxisArrow(o, dir, L) {
  const g = new THREE.Group();
  const a = o.clone().addScaledVector(dir, -L), b = o.clone().addScaledVector(dir, L);
  const lineGeo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: AXIS_COLOR, depthTest: false, transparent: true }));
  const cone = new THREE.Mesh(new THREE.ConeGeometry(L * 0.045, L * 0.16, 20),
    new THREE.MeshBasicMaterial({ color: AXIS_COLOR, depthTest: false, transparent: true }));
  cone.position.copy(b);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(L * 0.025, 12, 8),
    new THREE.MeshBasicMaterial({ color: AXIS_COLOR, depthTest: false, transparent: true }));
  dot.position.copy(o);
  for (const o3 of [line, cone, dot]) { o3.renderOrder = 10; o3.raycast = () => {}; }
  g.add(line, cone, dot);
  return g;
}

/** Text sprite that keeps its screen size. @param {string} text */
function makeLabel(text) {
  const font = 28;
  const c = document.createElement('canvas');
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  ctx.font = `600 ${font}px system-ui, sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 20, h = font + 16;
  c.width = w; c.height = h;
  ctx.font = `600 ${font}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(20,22,26,0.78)';
  ctx.beginPath(); ctx.roundRect(0, 0, w, h, 8); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 10, h / 2 + 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false });
  const s = new THREE.Sprite(mat);
  const k = 0.032; // height as part of the view height
  s.scale.set((k * w) / h, k, 1);
  s.renderOrder = 20;
  s.userData.text = text;
  s.raycast = () => {};
  return s;
}

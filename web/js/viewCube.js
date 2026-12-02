// View selector cube (like the SolidWorks view selector): 6 faces, 12 bevelled edges, 8 corners = 26 views.
// It turns with the camera and uses the model frame (up and front), so "Iso" is iso in the model's own axes.
// It has its own small canvas, so it is never in a screenshot.
import * as THREE from 'three';

const H = 0.5, C = 0.17; // half size, chamfer

export class ViewCube {
  /**
   * @param {import('./scene.js').Viewer} viewer
   * @param {HTMLElement} container
   * @param {(w: number[]) => void} onPick called with [right, up, front] weights
   */
  constructor(viewer, container, onPick) {
    this.viewer = viewer;
    this.onPick = onPick;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'viewcube';
    this.canvas.title = 'View selector: click a face, edge or corner (Space: large)';
    container.appendChild(this.canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const dl = new THREE.DirectionalLight(0xffffff, 1.4);
    dl.position.set(0.3, 0.6, 1);
    this.camera.add(dl);
    this.scene.add(this.camera);
    this.cube = new THREE.Group();
    this.cube.matrixAutoUpdate = false;
    this.scene.add(this.cube);
    /** @type {THREE.Mesh[]} */ this.regions = [];
    this._build();
    this.big = false;
    this.hover = null;
    this.ray = new THREE.Raycaster();
    this.canvas.addEventListener('pointermove', (e) => this._hover(e));
    this.canvas.addEventListener('pointerleave', () => this._setHover(null));
    this.canvas.addEventListener('click', (e) => {
      const r = this._hit(e);
      if (!r) return;
      this.onPick(r.userData.key);
      if (this.big) this.setBig(false);
    });
    viewer.addEventListener('render', () => this.render());
    this.setBig(false);
  }

  _build() {
    const base = { 1: 0xf0f0f0, 2: 0xd8d8d8, 3: 0xc4c4c4 };
    const line = new THREE.LineBasicMaterial({ color: 0x505050 });
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) for (const c of [-1, 0, 1]) {
      const key = [a, b, c];
      const nz = key.filter((v) => v !== 0).length;
      if (!nz) continue;
      const pts = regionPoints(key);
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      g.setIndex(pts.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: base[nz], side: THREE.DoubleSide }));
      m.userData.key = key;
      m.userData.base = base[nz];
      const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), line);
      outline.raycast = () => {};
      this.cube.add(m, outline);
      this.regions.push(m);
    }
    // Face names.
    const faces = [
      ['FRONT', [0, 0, 1], [0, 0, 0]], ['BACK', [0, 0, -1], [0, Math.PI, 0]],
      ['RIGHT', [1, 0, 0], [0, Math.PI / 2, 0]], ['LEFT', [-1, 0, 0], [0, -Math.PI / 2, 0]],
      ['TOP', [0, 1, 0], [-Math.PI / 2, 0, 0]], ['BOTTOM', [0, -1, 0], [Math.PI / 2, 0, 0]],
    ];
    for (const [name, n, rot] of faces) {
      const cv = document.createElement('canvas');
      cv.width = 128; cv.height = 128;
      const x = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
      x.font = 'bold 22px Tahoma, Verdana, sans-serif';
      x.fillStyle = '#202020';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText(String(name), 64, 64);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(1 - 2 * C, 1 - 2 * C),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      lab.position.set(n[0] * (H + 0.002), n[1] * (H + 0.002), n[2] * (H + 0.002));
      lab.rotation.set(rot[0], rot[1], rot[2]);
      lab.raycast = () => {};
      this.cube.add(lab);
    }
  }

  /** Large selector in the middle of the view (Space), or small in the corner. @param {boolean} on */
  setBig(on) {
    this.big = on;
    this.canvas.hidden = !on && this.visible === false;
    this.canvas.classList.toggle('big', on);
    const s = on ? 300 : 108;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(s, s, false);
    this.render();
  }

  toggle() { this.setBig(!this.big); }

  /** Show or hide the small cube. @param {boolean} on */
  setVisible(on) {
    this.visible = on;
    this.canvas.hidden = !on && !this.big;
  }

  render() {
    if (this.canvas.hidden) return;
    const v = this.viewer;
    const { R, U, F } = v.frame();
    this.cube.matrix.makeBasis(R, U, F);
    this.cube.matrixWorldNeedsUpdate = true;
    this.camera.quaternion.copy(v.camera.quaternion);
    this.camera.position.set(0, 0, 3).applyQuaternion(v.camera.quaternion);
    const k = 0.98;
    Object.assign(this.camera, { left: -k, right: k, top: k, bottom: -k });
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }

  /** @param {PointerEvent|MouseEvent} e */
  _hit(e) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const h = this.ray.intersectObjects(this.regions, false)[0];
    return h ? /** @type {THREE.Mesh} */ (h.object) : null;
  }

  /** @param {PointerEvent} e */
  _hover(e) { this._setHover(this._hit(e)); }

  /** @param {THREE.Mesh|null} m */
  _setHover(m) {
    if (this.hover === m) return;
    if (this.hover) /** @type {any} */ (this.hover.material).color.setHex(this.hover.userData.base);
    this.hover = m;
    if (m) /** @type {any} */ (m.material).color.setHex(0x7fa8ff);
    this.canvas.style.cursor = m ? 'pointer' : '';
    this.render();
  }
}

/** Corner points of one region of the bevelled cube. @param {number[]} key */
export function regionPoints(key) {
  const nz = key.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const at = (vals) => P(vals[0], vals[1], vals[2]);
  const i0 = H - C;
  if (nz.length === 1) {
    // Face: square at distance H.
    const k = nz[0], [a, b] = [0, 1, 2].filter((i) => i !== k);
    const out = [];
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const v = [0, 0, 0];
      v[k] = key[k] * H; v[a] = s * i0; v[b] = t * i0;
      out.push(at(v));
    }
    return out;
  }
  if (nz.length === 2) {
    // Edge bevel: between two face squares.
    const [i, j] = nz, m = [0, 1, 2].find((q) => q !== i && q !== j);
    const p = (vi, vj, vm) => { const v = [0, 0, 0]; v[i] = vi; v[j] = vj; v[/** @type {number} */ (m)] = vm; return at(v); };
    return [p(key[i] * H, key[j] * i0, -i0), p(key[i] * H, key[j] * i0, i0), p(key[i] * i0, key[j] * H, i0), p(key[i] * i0, key[j] * H, -i0)];
  }
  // Corner triangle.
  return [0, 1, 2].map((a) => {
    const v = key.map((s) => s * i0);
    v[a] = key[a] * H;
    return at(v);
  });
}

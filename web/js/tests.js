// Browser unit tests. No framework: test(name, fn) and simple asserts.
import {
  closestLineParamToRay, principalDirection, snapToGlobalAxis, rigidMatch, faceAxisFromNormals, quatToMat3, mat3MulVec,
  cross, length, dot,
} from './geomMath.js';
import { dragOffset, axisFromTwoPoints } from './axisDrag.js';
import { CommandStack, SetPropsCommand, CompositeCommand } from './commands.js';
import { buildModel } from './partModel.js';
import { serializeSession, sessionToChanges } from './session.js';
import { shotFileName } from './screenshot.js';
import { featureEdges } from './edges.js';
import { parseHex } from './ui/colorField.js';
import { LINE_TYPES } from './partModel.js';
import { regionPoints } from './viewCube.js';
import { DISTINCT, deltaE, bestColor, distinctColors } from './colors.js';
import { weldedNormals } from './edges.js';
import { parseExpr, mmPerUnit } from './expr.js';
import { numField, setLengthUnit, setNudgeMm, getNudgeMm } from './ui/numField.js';

const results = [];
function test(name, fn) {
  try { fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, msg: e.message }); }
}
function assert(c, msg = 'assert failed') { if (!c) throw new Error(msg); }
function near(a, b, eps = 1e-6, msg = '') { if (!(Math.abs(a - b) <= eps)) throw new Error(`${msg} expected ${b}, got ${a}`); }
function nearVec(a, b, eps = 1e-6, msg = '') { for (let i = 0; i < 3; i++) near(a[i], b[i], eps, msg + `[${i}]`); }
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- synthetic meshes -------------------------------------------------------
/** Box mesh with 8 vertices, rotated about Z by deg, at center c. */
function box(sx, sy, sz, c = [0, 0, 0], deg = 0) {
  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const pos = [];
  for (const z of [-sz / 2, sz / 2]) for (const [x, y] of [[-sx / 2, -sy / 2], [sx / 2, -sy / 2], [sx / 2, sy / 2], [-sx / 2, sy / 2]]) {
    pos.push(c[0] + ca * x - sa * y, c[1] + sa * x + ca * y, c[2] + z);
  }
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { position: new Float32Array(pos), index: new Uint32Array(idx) };
}
/** Disk (flat cylinder) mesh, axis Z. */
function disk(r, t, n = 48) {
  const pos = [], idx = [];
  for (const z of [0, t]) for (let i = 0; i < n; i++) pos.push(r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(i, j, n + j, i, n + j, n + i); // side
    if (i > 0 && j > 0) { idx.push(0, j, i); idx.push(n, n + i, n + j); } // caps
  }
  return { position: new Float32Array(pos), index: new Uint32Array(idx) };
}
/** Fake worker result: a small assembly. */
function fakeData() {
  const m = (name, mesh, color = null) => ({ name, color, position: mesh.position, normal: null, index: mesh.index, brepFaces: [] });
  return {
    meshes: [
      m('plate', box(100, 60, 5, [0, 0, 0]), [0.1, 0.2, 0.6]),
      m('pin', box(4, 4, 40, [30, 0, 20])),
      m('pin', box(4, 4, 40, [-30, 0, 20])),
      m('block', box(20, 10, 10, [0, 20, 10], 30)),
    ],
    root: { name: '', meshes: [], children: [
      { name: 'asm', meshes: [0, 3], children: [{ name: 'pins', meshes: [1, 2], children: [] }] },
    ] },
  };
}
const makeModel = () => buildModel(fakeData(), { fileName: 'test.step', units: 'mm' });
/** Part by display name. */
const byName = (m, n) => m.parts.find((p) => p.name === n);

// ---- axis-drag math -----------------------------------------------------------
test('closest point: ray across an X axis line', () => {
  const s = closestLineParamToRay([0, 0, 0], [1, 0, 0], [5, -10, 3], [0, 1, 0]);
  near(s, 5);
});
test('closest point: oblique ray', () => {
  // Ray from (2, -5, 5) to (2, 0, 0) and on: closest to the X axis line at x = 2.
  const d = [0, 1, -1].map((v) => v / Math.SQRT2);
  near(closestLineParamToRay([0, 0, 0], [1, 0, 0], [2, -5, 5], d), 2, 1e-9);
});
test('closest point: parallel ray gives null', () => {
  assert(closestLineParamToRay([0, 0, 0], [0, 0, 1], [3, 0, 0], [0, 0, 1]) === null);
});
test('closest point: point behind the camera gives null', () => {
  assert(closestLineParamToRay([0, 0, 0], [1, 0, 0], [5, 10, 0], [0, 1, 0]) === null);
});
test('dragOffset adds the line distance to the start offset', () => {
  const line = [1, 1, 0], dir = [0, 0, 1];
  const r0 = { origin: [1, -20, 3], dir: [0, 1, 0] };
  const r1 = { origin: [1, -20, 7], dir: [0, 1, 0] };
  near(dragOffset(2, line, dir, r0, r1), 6);
});
test('dragOffset with a mouse ray off the line (perspective)', () => {
  const cam = [50, -80, 40];
  const toward = (p) => { const d = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]]; const l = Math.hypot(...d); return d.map((v) => v / l); };
  const r0 = { origin: cam, dir: toward([0, 0, 0]) };
  const r1 = { origin: cam, dir: toward([12.5, 0, 0]) };
  near(dragOffset(0, [0, 0, 0], [1, 0, 0], r0, r1), 12.5, 1e-6);
});
test('part stays on its axis after a drag', () => {
  const model = makeModel();
  const p = byName(model, 'block'); // rotated block, auto axis not global
  assert(p.autoSnapped === null, 'block axis should not snap');
  const { dir } = model.axisOf(p);
  model.apply([{ kind: 'part', id: p.id, key: 'offset', value: 17.25 }]);
  const d = model.displacement(p);
  near(length(cross(d, dir)), 0, 1e-9, 'off-axis');
  near(dot(d, dir), 17.25, 1e-9);
});
test('axis from two points', () => {
  const a = axisFromTwoPoints([0, 0, 0], [0, 0, 5]);
  nearVec(a.dir, [0, 0, 1]);
  assert(axisFromTwoPoints([1, 1, 1], [1, 1, 1]) === null);
});

// ---- PCA auto axis ----------------------------------------------------------------
test('PCA: long box -> X', () => {
  const b = box(10, 2, 1);
  nearVec(principalDirection(b.position, b.index), [1, 0, 0], 1e-6);
});
test('PCA: 3 degrees off X snaps to X', () => {
  const b = box(10, 2, 1, [0, 0, 0], 3);
  const s = snapToGlobalAxis(principalDirection(b.position, b.index), 5);
  assert(s.snapped === 'x', 'not snapped: ' + s.snapped);
  nearVec(s.dir, [1, 0, 0]);
});
test('PCA: 10 degrees off X does not snap', () => {
  const b = box(10, 2, 1, [0, 0, 0], 10);
  const s = snapToGlobalAxis(principalDirection(b.position, b.index), 5);
  assert(s.snapped === null);
  near(Math.abs(s.dir[0]), Math.cos((10 * Math.PI) / 180), 1e-4);
});
test('PCA: flat disk (washer) -> symmetry axis Z', () => {
  const d = disk(10, 2);
  nearVec(principalDirection(d.position, d.index), [0, 0, 1], 1e-6);
});
test('PCA: tessellation density does not change the result', () => {
  // Long box; the +X end face is split into a dense 30 x 10 grid (300 extra vertices).
  // Plain vertex PCA would give Y. Area weights keep X.
  const b = box(10, 3, 1);
  const pos = [...b.position];
  const idx = [];
  const bi = [...b.index];
  for (let t = 0; t < bi.length; t += 3) {
    const tri = bi.slice(t, t + 3);
    if (tri.every((i) => b.position[3 * i] > 4.9)) continue; // drop the old +X face
    idx.push(...tri);
  }
  const nx = 30, nz = 10, base = pos.length / 3;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) pos.push(5, -1.5 + (3 * i) / (nx - 1), -0.5 + j / (nz - 1));
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = base + j * nx + i;
    idx.push(a, a + 1, a + nx + 1, a, a + nx + 1, a + nx);
  }
  nearVec(principalDirection(new Float32Array(pos), new Uint32Array(idx)), [1, 0, 0], 1e-6);
});

// ---- geometry reuse -----------------------------------------------------------------
test('rigidMatch finds rotation + translation', () => {
  const a = box(7, 3, 2, [0, 0, 0], 0).position;
  const b = box(7, 3, 2, [5, -2, 9], 40).position;
  const r = rigidMatch(a, b, 1e-4);
  assert(r, 'no match');
  const R = quatToMat3(r.q);
  for (let i = 0; i < a.length; i += 3) {
    const p = mat3MulVec(R, [a[i], a[i + 1], a[i + 2]]);
    nearVec([p[0] + r.t[0], p[1] + r.t[1], p[2] + r.t[2]], [b[i], b[i + 1], b[i + 2]], 1e-4);
  }
});
test('rigidMatch rejects a different shape', () => {
  assert(rigidMatch(box(7, 3, 2).position, box(7, 3, 2.5).position, 1e-4) === null);
});
test('model reuses geometry for repeated parts', () => {
  const m = makeModel();
  assert(m.parts.length === 4, 'parts');
  assert(m.geometries.length === 3, 'unique geometries: ' + m.geometries.length);
  assert(byName(m, 'pin').geometry === byName(m, 'pin (2)').geometry);
});
test('tree paths and unique names', () => {
  const m = makeModel();
  const names = m.parts.map((p) => p.name);
  assert(new Set(names).size === names.length, names.join());
  assert(m.parts.some((p) => p.treePath.endsWith('/asm#1/pins#1/pin#2')), m.parts.map((p) => p.treePath).join());
});

// ---- face axis -----------------------------------------------------------------------
test('face axis: flat and round', () => {
  nearVec(faceAxisFromNormals([[0, 0, 1], [0, 0, 1]]).dir, [0, 0, 1]);
  const ring = [];
  for (let i = 0; i < 24; i++) ring.push([Math.cos(i / 3.8), Math.sin(i / 3.8), 0]);
  const r = faceAxisFromNormals(ring);
  assert(r.kind === 'round');
  nearVec(r.dir, [0, 0, 1], 1e-6);
});

// ---- reset and explode -----------------------------------------------------------------
test('reset one, then reset all: exact start position', () => {
  const m = makeModel();
  m.apply(m.parts.map((p, i) => ({ kind: 'part', id: p.id, key: 'offset', value: 3.3 * (i + 1) })));
  m.apply([{ kind: 'global', id: '', key: 'explode', value: 0.7 }]);
  m.apply(m.resetChanges([m.parts[0].id]));
  near(m.parts[0].offset, 0, 0);
  m.apply(m.resetAllChanges());
  for (const p of m.parts) assert(m.displacement(p).every((v) => v === 0), 'not exact zero');
});
test('explode moves parts away from the center', () => {
  const m = makeModel();
  m.apply([{ kind: 'global', id: '', key: 'explode', value: 1 }]);
  for (const p of m.parts) {
    const d = m.displacement(p);
    const out = dot(d, [p.center[0] - m.center[0], p.center[1] - m.center[1], p.center[2] - m.center[2]]);
    assert(out >= -1e-9, p.name + ' moves inward');
  }
});
test('group moves as one unit', () => {
  const m = makeModel();
  const [a, b] = [byName(m, 'pin'), byName(m, 'pin (2)')];
  m.apply([
    { kind: 'groupObj', id: 'g1', key: '*', value: { id: 'g1', name: 'G', color: '#ff0000', axis: { mode: 'x', dir: [0, 0, 1], origin: null, flip: false }, offset: 0, explodeDir: 'auto' } },
    { kind: 'part', id: a.id, key: 'group', value: 'g1' }, { kind: 'part', id: b.id, key: 'group', value: 'g1' },
    { kind: 'group', id: 'g1', key: 'offset', value: 8 },
  ]);
  nearVec(m.displacement(a), [8, 0, 0]);
  nearVec(m.displacement(b), [8, 0, 0]);
});

// ---- command stack ---------------------------------------------------------------------
test('command stack: undo / redo restore the correct states', () => {
  const m = makeModel();
  const st = new CommandStack();
  const id = m.parts[0].id;
  const set = (k, v) => st.execute(new SetPropsCommand(m, k, [{ kind: 'part', id, key: k, value: v }]));
  set('offset', 5);
  set('opacity', 0.4);
  set('offset', 9);
  st.undo();
  near(m.parts[0].offset, 5);
  st.undo();
  near(m.parts[0].opacity, 1);
  st.redo();
  near(m.parts[0].opacity, 0.4);
  set('color', '#123456'); // clears redo
  assert(!st.canRedo, 'redo not cleared');
  st.undo(); st.undo(); st.undo();
  assert(m.parts[0].offset === 0 && m.parts[0].opacity === 1 && m.parts[0].color === null, 'not at start');
  assert(!st.canUndo);
});
test('command stack: drag command with given "before" values', () => {
  const m = makeModel();
  const st = new CommandStack();
  const id = m.parts[1].id;
  m.apply([{ kind: 'part', id, key: 'offset', value: 12 }]); // live drag
  st.push(new SetPropsCommand(m, 'Move', [{ kind: 'part', id, key: 'offset', value: 12 }], [{ kind: 'part', id, key: 'offset', value: 0 }]));
  st.undo();
  near(m.parts[1].offset, 0);
  st.redo();
  near(m.parts[1].offset, 12);
});
test('command stack: empty change is not kept; composite undo order', () => {
  const m = makeModel();
  const st = new CommandStack();
  assert(!st.execute(new SetPropsCommand(m, 'x', [{ kind: 'part', id: m.parts[0].id, key: 'offset', value: 0 }])));
  const id = m.parts[0].id;
  const c = new CompositeCommand('two', [
    new SetPropsCommand(m, 'a', [{ kind: 'part', id, key: 'offset', value: 1 }]),
    new SetPropsCommand(m, 'b', [{ kind: 'part', id, key: 'visible', value: false }]),
  ]);
  st.execute(c);
  assert(m.parts[0].offset === 1 && m.parts[0].visible === false);
  st.undo();
  assert(m.parts[0].offset === 0 && m.parts[0].visible === true);
});
test('command stack: make group and undo it', () => {
  const m = makeModel();
  const st = new CommandStack();
  st.execute(new SetPropsCommand(m, 'group', [
    { kind: 'groupObj', id: 'g9', key: '*', value: { id: 'g9', name: 'G', color: '#00ff00', axis: { mode: 'z', dir: [0, 0, 1], origin: null, flip: false }, offset: 0, explodeDir: 'auto' } },
    { kind: 'part', id: m.parts[0].id, key: 'group', value: 'g9' },
  ]));
  assert(m.groups.has('g9') && m.parts[0].group === 'g9');
  st.undo();
  assert(!m.groups.has('g9') && m.parts[0].group === null);
});

// ---- session JSON ------------------------------------------------------------------------
test('session JSON round trip', () => {
  const a = makeModel();
  a.apply([
    { kind: 'part', id: a.parts[0].id, key: 'offset', value: 4.5 },
    { kind: 'part', id: a.parts[1].id, key: 'axis', value: { mode: 'custom', dir: [0, 0.6, 0.8], origin: null, flip: true } },
    { kind: 'part', id: a.parts[2].id, key: 'color', value: '#ff8800' },
    { kind: 'part', id: a.parts[2].id, key: 'opacity', value: 0.35 },
    { kind: 'part', id: a.parts[3].id, key: 'name', value: 'Renamed block' },
    { kind: 'part', id: a.parts[3].id, key: 'visible', value: false },
    { kind: 'groupObj', id: 'g1', key: '*', value: { id: 'g1', name: 'Pins', color: '#00aaff', axis: { mode: 'y', dir: [0, 0, 1], origin: null, flip: false }, offset: 7, explodeDir: '+' } },
    { kind: 'part', id: a.parts[1].id, key: 'group', value: 'g1' },
    { kind: 'global', id: '', key: 'colorMode', value: 'group' },
    { kind: 'global', id: '', key: 'explode', value: 0.4 },
    { kind: 'part', id: a.parts[0].id, key: 'label', value: { text: 'Custom', show: true, dx: 12, dy: -30, anchor: [1, 2, 3], size: 18 } },
    { kind: 'part', id: a.parts[2].id, key: 'cut', value: false },
    { kind: 'global', id: '', key: 'labels', value: { ...a.globals.labels, mode: 'marked', font: 'Arial', end: 'arrow' } },
    { kind: 'global', id: '', key: 'section', value: { ...a.globals.section, mode: 'cutaway', planes: a.globals.section.planes.map((p, i) => ({ ...p, on: i < 2, pos: 0.3 })) } },
  ]);
  const cam = { position: [1, 2, 3], target: [0, 0, 0] };
  const json = JSON.parse(JSON.stringify(serializeSession(a, { camera: cam, bookmarks: [{ name: 'v', camera: cam }] })));
  const b = makeModel(); // same file, fresh load
  const r = sessionToChanges(b, json);
  b.apply(r.changes);
  assert(r.matched === 4 && r.missing.length === 0, 'matched ' + r.matched);
  const sa = serializeSession(a, { camera: cam }), sb = serializeSession(b, { camera: r.camera });
  assert(deepEq(sa, sb), 'sessions differ');
  assert(deepEq(r.bookmarks[0].camera, cam));
});
test('session: match by name when the tree path changed', () => {
  const a = makeModel();
  a.apply([{ kind: 'part', id: a.parts[2].id, key: 'offset', value: 11 }]);
  const json = serializeSession(a);
  for (const p of json.parts) p.treePath = 'other/' + p.treePath;
  const b = makeModel();
  const r = sessionToChanges(b, json);
  b.apply(r.changes);
  assert(r.matched === 4, 'matched ' + r.matched);
  near(b.parts[2].offset, 11);
});
test('session: bad file gives an error', () => {
  let threw = false;
  try { sessionToChanges(makeModel(), { hello: 1 }); } catch { threw = true; }
  assert(threw);
});

// ---- edges ---------------------------------------------------------------------------------
/** Geometry data like partModel makes it. */
function geo(mesh, faces) {
  const p = mesh.position, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], p[i + k]); mx[k] = Math.max(mx[k], p[i + k]); }
  return { position: p, triangles: mesh.index, brepFaces: faces, bboxMin: mn, bboxMax: mx };
}
test('edges: box has 12 edges (B-rep faces = 6 sides)', () => {
  const b = box(4, 3, 2);
  const faces = [0, 1, 2, 3, 4, 5].map((i) => ({ first: 2 * i, last: 2 * i + 1 }));
  near(featureEdges(geo(b, faces)).length / 6, 12, 0);
});
test('edges: no lines inside a round face (fillet-like), only at face borders', () => {
  // Disk: side = 1 face (48 strips), caps = 2 faces. Edges: the two circles only.
  const d = disk(10, 2, 48);
  const n = 48;
  // triangle order in disk(): per i: 2 side tris then (if i>0 && j>0) 2 cap tris -> build face ids by normal
  const tri = d.index, P = d.position, faceOf = [];
  for (let t = 0; t < tri.length / 3; t++) {
    const z = [0, 1, 2].map((k) => P[3 * tri[3 * t + k] + 2]);
    faceOf.push(z.every((v) => v === 0) ? 1 : z.every((v) => v === 2) ? 2 : 0);
  }
  // featureEdges needs contiguous ranges: sort triangles by face.
  const order = [...faceOf.keys()].sort((a, b) => faceOf[a] - faceOf[b]);
  const idx = new Uint32Array(order.flatMap((t) => [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]]));
  const sorted = order.map((t) => faceOf[t]);
  const faces = [0, 1, 2].map((f) => ({ first: sorted.indexOf(f), last: sorted.lastIndexOf(f) }));
  const segs = featureEdges(geo({ position: P, index: idx }, faces)).length / 6;
  near(segs, 2 * n, 0, 'segments');
  // Without B-rep data, a coarse disk (8 sides, 45 degrees) gives side lines too.
  const c = disk(10, 2, 8);
  assert(featureEdges(geo(c, [])).length / 6 > 16, 'fallback should draw side lines');
});
test('edges: tangent face borders can be hidden', () => {
  // Two coplanar quads as two faces: tangent border drawn only with tangent = true.
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0, 2, 1, 0]);
  const idx = new Uint32Array([0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2]);
  const g = geo({ position: pos, index: idx }, [{ first: 0, last: 1 }, { first: 2, last: 3 }]);
  near(featureEdges(g, { tangent: true }).length / 6, 7, 0); // 6 border + 1 tangent
  near(featureEdges(g, { tangent: false }).length / 6, 6, 0);
});

// ---- colors ---------------------------------------------------------------------------------
test('hex color input', () => {
  assert(parseHex('#FF8800') === '#ff8800');
  assert(parseHex('ff8800') === '#ff8800');
  assert(parseHex('#f80') === '#ff8800');
  assert(parseHex(' 0a0B0c ') === '#0a0b0c');
  assert(parseHex('#ff88') === null && parseHex('red') === null && parseHex('') === null);
});
test('painted group colors only its members, in any color mode', () => {
  const m = makeModel();
  const [a, b] = [byName(m, 'pin'), byName(m, 'pin (2)')];
  const other = byName(m, 'plate');
  const before = m.displayColor(other);
  m.apply([
    { kind: 'groupObj', id: 'g1', key: '*', value: { id: 'g1', name: 'G', color: '#ffcc00', paint: true, axis: { mode: 'z', dir: [0, 0, 1], origin: null, flip: false }, offset: 0, explodeDir: 'auto' } },
    { kind: 'part', id: a.id, key: 'group', value: 'g1' }, { kind: 'part', id: b.id, key: 'group', value: 'g1' },
  ]);
  for (const mode of ['step', 'part', 'axis', 'single', 'group']) {
    m.apply([{ kind: 'global', id: '', key: 'colorMode', value: mode }]);
    assert(m.displayColor(a) === '#ffcc00' && m.displayColor(b) === '#ffcc00', mode);
  }
  m.apply([{ kind: 'global', id: '', key: 'colorMode', value: 'step' }]);
  assert(m.displayColor(other) === before, 'other part changed');
  m.apply([{ kind: 'global', id: '', key: 'colorMode', value: 'group' }]);
  assert(m.displayColor(other) === before, 'ungrouped part should keep its STEP color in By group');
  m.apply([{ kind: 'part', id: a.id, key: 'color', value: '#112233' }]);
  assert(m.displayColor(a) === '#112233', 'part color wins');
});

// ---- labels and reset session -----------------------------------------------------------------
test('label show rules', () => {
  const m = makeModel();
  const p = m.parts[0];
  assert(!m.labelShown(p));
  m.apply([{ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, mode: 'all' } }]);
  assert(m.labelShown(p));
  m.apply([{ kind: 'part', id: p.id, key: 'label', value: { ...p.label, show: false } }]);
  assert(!m.labelShown(p));
  m.apply([{ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, mode: 'marked' } },
    { kind: 'part', id: p.id, key: 'label', value: { ...p.label, show: true } }]);
  assert(m.labelShown(p) && !m.labelShown(m.parts[1]));
});
test('label anchor moves with the part', () => {
  const m = makeModel();
  const p = byName(m, 'block');
  m.apply([{ kind: 'part', id: p.id, key: 'label', value: { ...p.label, anchor: [1, 2, 3] } }]);
  const a0 = m.labelAnchor(p);
  m.apply([{ kind: 'part', id: p.id, key: 'offset', value: 10 }]);
  const a1 = m.labelAnchor(p), d = m.displacement(p);
  nearVec([a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]], d, 1e-9);
});
test('reset session undoes all edits in one step', () => {
  const m = makeModel();
  const st = new CommandStack();
  const p = m.parts[0];
  st.execute(new SetPropsCommand(m, 'e', [
    { kind: 'part', id: p.id, key: 'offset', value: 3 }, { kind: 'part', id: p.id, key: 'name', value: 'X' },
    { kind: 'part', id: p.id, key: 'cut', value: false },
    { kind: 'groupObj', id: 'g1', key: '*', value: { id: 'g1', name: 'G', color: '#f00', axis: { mode: 'z', dir: [0, 0, 1], origin: null, flip: false }, offset: 0, explodeDir: 'auto' } },
    { kind: 'global', id: '', key: 'section', value: { ...m.globals.section, mode: 'cutaway' } },
  ]));
  const fresh = JSON.stringify(serializeSession(makeModel()));
  st.execute(new SetPropsCommand(m, 'reset', m.resetSessionChanges()));
  assert(JSON.stringify(serializeSession(m)) === fresh, 'not the loaded state');
  st.undo();
  assert(p.offset === 3 && p.name === 'X' && m.groups.has('g1') && m.globals.section.mode === 'cutaway', 'undo failed');
});
test('session: old file without labels/section gets defaults', () => {
  const m = makeModel();
  const json = serializeSession(m);
  delete json.globals.section;
  json.globals.labels = { mode: 'all' };
  for (const p of json.parts) { delete p.label; delete p.cut; }
  const r = sessionToChanges(m, json);
  m.apply(r.changes);
  assert(m.globals.labels.mode === 'all' && m.globals.labels.font === 'Tahoma', 'labels merge');
  assert(m.globals.section.planes.length === 3);
});

// ---- section positions, hatch, traces, view cube ------------------------------------------------
test('section plane position: absolute, old 0..1 files, center default, grid', () => {
  const m = makeModel();
  near(m.planeAt(2, { at: 12.5 }), 12.5);
  near(m.planeAt(0, { at: null }), m.center[0]);
  near(m.planeAt(1, { pos: 0.5 }), m.center[1], 1e-9);
  near(m.grid, 0.1);
  m.units = 'in';
  near(m.grid, 0.005);
});
test('hatch default varies between parts; part hatch wins', () => {
  const m = makeModel();
  m.apply([{ kind: 'global', id: '', key: 'section', value: { ...m.globals.section, hatch: { ...m.globals.section.hatch, on: true } } }]);
  const [a, b] = [m.parts[0], m.parts[1]];
  assert(m.hatchOf(a).on && m.hatchOf(a).angle === 45 && m.hatchOf(b).angle === 135, 'vary angle');
  m.apply([{ kind: 'part', id: a.id, key: 'hatch', value: { type: 'ansi37', angle: 30, spacing: 2, color: '#ff0000', width: 2 } }]);
  const h = m.hatchOf(a);
  assert(h.type === 'ansi37' && h.angle === 30 && h.spacing === 2 && h.color === '#ff0000' && h.on, JSON.stringify(h));
  m.apply([{ kind: 'part', id: a.id, key: 'hatch', value: { type: 'none', angle: 45, spacing: null, color: '#000000', width: 1 } }]);
  assert(!m.hatchOf(a).on, 'none = no hatch');
});
test('trace line per part: default, show, hide', () => {
  const m = makeModel();
  const p = m.parts[0];
  assert(m.traceShown(p));
  m.apply([{ kind: 'global', id: '', key: 'traces', value: { ...m.globals.traces, show: false } }]);
  assert(!m.traceShown(p));
  m.apply([{ kind: 'part', id: p.id, key: 'trace', value: true }]);
  assert(m.traceShown(p) && !m.traceShown(m.parts[1]));
  m.apply([{ kind: 'part', id: p.id, key: 'visible', value: false }]);
  assert(!m.traceShown(p), 'hidden part has no trace');
});
test('ASME Y14.2 line patterns (mm): phantom = long, short, short', () => {
  assert(LINE_TYPES.phantom.pattern.length === 6 && LINE_TYPES.center.pattern.length === 4 && LINE_TYPES.hidden.pattern.length === 2);
  assert(LINE_TYPES.phantom.pattern[0] > 5 * LINE_TYPES.phantom.pattern[2]);
});
test('view cube: 26 regions (6 faces, 12 edges, 8 corners) on the cube surface', () => {
  let faces = 0, edges = 0, corners = 0;
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) for (const c of [-1, 0, 1]) {
    const k = [a, b, c];
    const n = k.filter(Boolean).length;
    if (!n) continue;
    const pts = regionPoints(k);
    if (n === 1) { faces++; assert(pts.length === 4); }
    if (n === 2) { edges++; assert(pts.length === 4); }
    if (n === 3) { corners++; assert(pts.length === 3); }
    // Each point is on the cube surface and on the side of its key.
    for (const p of pts) {
      assert(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 0.5 + 1e-9);
      assert(p.x * a >= -1e-9 && p.y * b >= -1e-9 && p.z * c >= -1e-9, 'wrong side');
    }
  }
  assert(faces === 6 && edges === 12 && corners === 8);
});

// ---- distinct colors, explode targets and steps, outline normals, session versions ----------
test('distinct palette: early colors differ a lot (Lab dE > 25)', () => {
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) assert(deltaE(DISTINCT[i], DISTINCT[j]) > 25, DISTINCT[i] + ' ' + DISTINCT[j]);
});
test('auto color avoids the colors of nearby parts and the current color', () => {
  const near = [{ color: DISTINCT[0], w: 1 }, { color: DISTINCT[1], w: 1 }];
  const c = bestColor(near);
  assert(deltaE(c, DISTINCT[0]) > 25 && deltaE(c, DISTINCT[1]) > 25, c);
  assert(bestColor([], DISTINCT[0]) !== DISTINCT[0], 'must change away from the current color');
});
test('By part mode: touching parts get different colors', () => {
  const m = makeModel();
  m.apply([{ kind: 'global', id: '', key: 'colorMode', value: 'part' }]);
  // pins stand on the plate; the block touches the plate
  const plate = byName(m, 'plate');
  for (const n of ['pin', 'pin (2)', 'block']) assert(m.displayColor(byName(m, n)) !== m.displayColor(plate), n);
  const cols = distinctColors(m, [byName(m, 'pin').id]);
  assert(cols[0] !== m.displayColor(plate), 'auto color equals the plate color');
});
test('explode: distance mode, steps in order, overshoot above 100 %', () => {
  const m = makeModel();
  const [a, b] = [byName(m, 'pin'), byName(m, 'block')];
  m.apply([
    { kind: 'part', id: a.id, key: 'explodeDir', value: 'dist' }, { kind: 'part', id: a.id, key: 'explodeDist', value: 40 },
    { kind: 'part', id: b.id, key: 'explodeDir', value: 'dist' }, { kind: 'part', id: b.id, key: 'explodeDist', value: -10 },
    { kind: 'part', id: b.id, key: 'explodeStep', value: 1 },
  ]);
  assert(m.explodeSteps() === 2);
  const along = (p) => dot(m.displacement(p), m.axisOf(p).dir);
  m.apply([{ kind: 'global', id: '', key: 'explode', value: 0.5 }]);
  near(along(a), 40, 1e-9, 'step 0 done at 50 %');
  near(along(b), 0, 1e-9, 'step 1 not started');
  m.apply([{ kind: 'global', id: '', key: 'explode', value: 0.75 }]);
  near(along(b), -5, 1e-9, 'step 1 half way');
  m.apply([{ kind: 'global', id: '', key: 'explode', value: 1 }]);
  near(along(a), 40, 1e-9); near(along(b), -10, 1e-9);
  m.apply([{ kind: 'part', id: a.id, key: 'offset', value: 5 }, { kind: 'global', id: '', key: 'explode', value: 1.5 }]);
  near(along(a), 5 + 40 * 1.5, 1e-9, 'offset + distance, 150 %');
});
test('explode auto gap setting', () => {
  const m = makeModel();
  const p = byName(m, 'pin');
  const t0 = Math.abs(m.explodeTarget(p));
  m.apply([{ kind: 'global', id: '', key: 'explodeGap', value: 0.75 }]);
  near(Math.abs(m.explodeTarget(p)) - t0, 0.5 * m.radius, 1e-9);
});
test('outline normals are unit length and shared at welded corners', () => {
  const b = box(4, 3, 2);
  const n = weldedNormals({ position: b.position, triangles: b.index, bboxMin: [-2, -1.5, -1], bboxMax: [2, 1.5, 1] });
  for (let i = 0; i < n.length; i += 3) near(Math.hypot(n[i], n[i + 1], n[i + 2]), 1, 1e-6);
  // corner (+,+,+) normal points outward in all three axes
  const i = [...Array(8).keys()].find((k) => b.position[3 * k] > 0 && b.position[3 * k + 1] > 0 && b.position[3 * k + 2] > 0);
  assert(n[3 * i] > 0.3 && n[3 * i + 1] > 0.3 && n[3 * i + 2] > 0.3);
});
test('session: newer file (unknown keys) loads, old field "pos" is also written', () => {
  const m = makeModel();
  const json = JSON.parse(JSON.stringify(serializeSession(m)));
  assert(json.version === 2 && json.globals.section.planes.every((p) => typeof p.pos === 'number'), 'pos missing');
  json.version = 9;
  json.futureThing = { x: 1 };
  json.globals.futureGlobal = 3;
  json.parts[0].futurePartKey = 'x';
  json.parts[0].offset = 7;
  const r = sessionToChanges(m, json);
  m.apply(r.changes);
  assert(r.newer && m.parts[0].offset === 7 && !('futureGlobal' in m.globals) && !('futurePartKey' in m.parts[0]));
});

// ---- expressions and number fields -----------------------------------------------------------
const ev = (t, unit) => { const r = parseExpr(t, unit === undefined ? {} : { unit }); return r.ok ? r.value : null; };
test('expr: numbers and operators', () => {
  near(ev('25.4*2'), 50.8); near(ev('2*(3+4)'), 14); near(ev('-5'), -5); near(ev('--5'), 5); near(ev('10/4'), 2.5);
  near(ev('1e2'), 100); near(ev('.5+0.25'), 0.75); near(ev(' 2 + 3 * 4 '), 14); near(ev('−3'), -3); near(ev('2*-3'), -6);
});
test('expr: units in a length field', () => {
  near(ev('1in', 'mm'), 25.4); near(ev('1"', 'mm'), 25.4); near(ev('2 cm', 'mm'), 20); near(ev('1m', 'mm'), 1000); near(ev('1ft', 'mm'), 304.8);
  near(ev('5mm+1in', 'mm'), 30.4); near(ev('25.4mm', 'in'), 1); near(ev('7', 'in'), 7); near(ev('(1+1)in', 'mm'), 50.8);
  near(ev('1in', 'mm (assumed)'), 25.4); near(mmPerUnit('ft'), 304.8);
});
test('expr: bad input is refused', () => {
  for (const t of ['', '  ', '2+', '(1+2', '1+2)', 'abc', '2**3', '1/0', '1..2', '5 foo', '3min', 'alert(1)', '1;2', '2 3']) assert(ev(t, 'mm') === null, 'accepted: ' + t);
  assert(ev('1in') === null && ev('2mm', null) === null, 'units must be refused in a plain field');
  near(ev('2*(3+4)'), 14);
});
test('numField: [+] and Shift/Alt steps, one undo step per press, typed expression', () => {
  setLengthUnit('mm'); const keep = getNudgeMm(); setNudgeMm(10);
  const log = [];
  const f = numField({ value: 0, kind: 'length', onPreview: (v) => log.push(['p', v]), onCommit: (v) => log.push(['c', v]) });
  const [minus, plus] = f.querySelectorAll('button');
  const press = (b, o = {}) => { b.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, ...o })); b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); };
  press(plus); press(plus, { shiftKey: true }); press(minus, { altKey: true });
  assert(deepEq(log, [['p', 10], ['c', 10], ['p', 110], ['c', 110], ['p', 109], ['c', 109]]), JSON.stringify(log));
  f.input.value = '1in'; f.input.dispatchEvent(new Event('input'));
  assert(!f.input.classList.contains('invalid'));
  f.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  near(log.at(-1)[1], 25.4); assert(log.at(-1)[0] === 'c');
  f.input.value = '2+'; f.input.dispatchEvent(new Event('input'));
  assert(f.input.classList.contains('invalid'), 'red outline missing');
  const n = log.length; f.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  assert(log.length === n && f.input.classList.contains('invalid'), 'invalid input must not commit');
  f.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assert(f.input.value === '25.4' && !f.input.classList.contains('invalid'), 'Esc restores: ' + f.input.value);
  setNudgeMm(keep);
});
test('numField: min/max clamp and units refused in non-length fields', () => {
  const log = [];
  const f = numField({ value: 6, kind: 'px', min: 6, max: 8, step: 1, onCommit: (v) => log.push(v) });
  const [minus, plus] = f.querySelectorAll('button');
  const press = (b) => { b.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true })); b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); };
  press(plus); press(plus); press(plus); press(minus);
  assert(deepEq(log, [7, 8, 7]), JSON.stringify(log));
  f.input.value = '2mm'; f.input.dispatchEvent(new Event('input'));
  assert(f.input.classList.contains('invalid'), 'unit accepted in a px field');
});

// ---- misc ----------------------------------------------------------------------------------
test('screenshot file name format', () => {
  const n = shotFileName('my part.step', new Date(2026, 0, 2, 3, 4, 5));
  assert(n === 'my_part_20260102-030405.png', n);
});

// ---- report --------------------------------------------------------------------------------
const out = document.getElementById('out');
for (const r of results) {
  const tr = document.createElement('tr');
  tr.innerHTML = `<td class="${r.ok ? 'pass' : 'fail'}">${r.ok ? 'PASS' : 'FAIL'}</td><td>${r.name}</td><td>${r.msg || ''}</td>`;
  out.append(tr);
}
const failed = results.filter((r) => !r.ok).length;
const sum = document.getElementById('sum');
sum.textContent = `${results.length - failed} / ${results.length} passed`;
sum.className = failed ? 'fail' : 'pass';
/** @type {any} */ (window).testResults = { total: results.length, failed, results };

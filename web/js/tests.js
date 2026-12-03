// Browser unit tests. No framework: test(name, fn) and simple asserts.
import {
  closestLineParamToRay, principalDirection, snapToGlobalAxis, rigidMatch, faceAxisFromNormals, quatToMat3, mat3MulVec,
  cross, length, dot,
} from './geomMath.js';
import { dragOffset, axisFromTwoPoints } from './axisDrag.js';
import { CommandStack, SetPropsCommand, CompositeCommand } from './commands.js';
import { buildModel, storedStep } from './partModel.js';
import { serializeSession, sessionToChanges } from './session.js';
import { shotFileName } from './screenshot.js';
import { encodeGif, frameDelays, quantize } from './gif.js';
import { featureEdges } from './edges.js';
import { parseHex } from './ui/colorField.js';
import { LINE_TYPES } from './partModel.js';
import { regionPoints } from './viewCube.js';
import { DISTINCT, deltaE, bestColor, distinctColors } from './colors.js';
import { weldedNormals } from './edges.js';
import { parseExpr, mmPerUnit } from './expr.js';
import { numField, setLengthUnit, setNudgeMm, getNudgeMm } from './ui/numField.js';
import { bomItems, setOverride, renumber, defaultBom, normalizeBom } from './bom.js';
import { autoPlace, placeAuto, branchJunction } from './annotations.js';
import { PlayRun, playOffset, playValue, playCycle, loadPlaySpeed } from './play.js';
import { videoSegments, videoLength, videoValueAt } from './videoPlan.js';
import { estimateVideoBytes, formatBytes } from './videoSize.js';
import { decodeReport, shapeAxis, dominantAxis, toMotion, normAxis, smoothAxes, migrateSettings, DEFAULTS, MAX_PAN, MAX_ZOOM, MAX_ROT, MAX_DT } from './spacemouse.js';
import { newCallout, snapBox, alignBoxes, distributeBoxes, arrangeBoxes, boxesOverlap } from './callouts.js';

const results = [];
const pending = [];
function test(name, fn) {
  const r = { name, ok: true };
  results.push(r);
  const fail = (e) => { r.ok = false; r.msg = e.message; };
  try { const p = fn(); if (p && p.then) pending.push(p.catch(fail)); } catch (e) { fail(e); }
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
    { kind: 'global', id: '', key: 'colorScheme', value: 'axis' },
    { kind: 'global', id: '', key: 'explode', value: 0.4 },
    { kind: 'calloutObj', id: 'c1', key: '*', value: newCallout('c1', [a.parts[0].id], { text: 'Custom', off: [12, -30], size: 18, targets: [{ part: a.parts[0].id, anchor: [1, 2, 3] }] }) },
    { kind: 'calloutObj', id: 'c2', key: '*', value: newCallout('c2', [a.parts[1].id, a.parts[2].id], { style: 'balloon', leader: 'branch', over: { text: '#ff0000' } }) },
    { kind: 'part', id: a.parts[2].id, key: 'cut', value: false },
    { kind: 'global', id: '', key: 'labels', value: { ...a.globals.labels, show: false, font: 'Arial', end: 'arrow' } },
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
const GROUP = (id, color) => ({ id, name: id === 'g1' ? 'Fasteners' : 'Other', color, axis: { mode: 'z', dir: [0, 0, 1], origin: null, flip: false }, offset: 0, explodeDir: 'auto' });
test('group color colors only its members, in every scheme; part color wins', () => {
  const m = makeModel();
  const [a, b] = [byName(m, 'pin'), byName(m, 'pin (2)')];
  const other = byName(m, 'plate');
  const before = m.displayColor(other);
  m.apply([
    { kind: 'groupObj', id: 'g1', key: '*', value: GROUP('g1', '#ffcc00') },
    { kind: 'part', id: a.id, key: 'group', value: 'g1' }, { kind: 'part', id: b.id, key: 'group', value: 'g1' },
  ]);
  for (const scheme of ['step', 'distinct', 'axis', 'single']) {
    m.apply([{ kind: 'global', id: '', key: 'colorScheme', value: scheme }]);
    assert(m.displayColor(a) === '#ffcc00' && m.displayColor(b) === '#ffcc00', scheme);
  }
  m.apply([{ kind: 'global', id: '', key: 'colorScheme', value: 'step' }]);
  assert(m.displayColor(other) === before, 'other part changed');
  m.apply([{ kind: 'part', id: a.id, key: 'color', value: '#112233' }]);
  assert(m.displayColor(a) === '#112233', 'part color wins');
  assert(m.defaultColor(a) === '#ffcc00', 'default color = group color');
  m.apply([{ kind: 'group', id: 'g1', key: 'color', value: null }]);
  assert(m.displayColor(b) === m.schemeColor(b) && m.defaultColor(a) === m.schemeColor(a), 'group without color: scheme');
});
test('color source: part color, then group color, then scheme (labels)', () => {
  const m = makeModel();
  const [a, b, c] = [byName(m, 'pin'), byName(m, 'pin (2)'), byName(m, 'plate')];
  m.apply([
    { kind: 'groupObj', id: 'g1', key: '*', value: GROUP('g1', '#ffcc00') },
    { kind: 'part', id: a.id, key: 'group', value: 'g1' }, { kind: 'part', id: b.id, key: 'group', value: 'g1' },
    { kind: 'part', id: a.id, key: 'color', value: '#112233' },
    { kind: 'global', id: '', key: 'colorScheme', value: 'distinct' },
  ]);
  const sa = m.colorSource(a.id), sb = m.colorSource(b.id), sc = m.colorSource(c);
  assert(sa.kind === 'part' && sa.label === 'From: part color', JSON.stringify(sa));
  assert(sb.kind === 'group' && sb.name === 'Fasteners' && sb.label === "From: group 'Fasteners'", JSON.stringify(sb));
  assert(sc.kind === 'scheme' && sc.label === 'From: scheme (Distinct)', JSON.stringify(sc));
  m.apply([{ kind: 'group', id: 'g1', key: 'color', value: null }, { kind: 'global', id: '', key: 'colorScheme', value: 'step' }]);
  assert(m.colorSource(b.id).label === 'From: scheme (STEP)', m.colorSource(b.id).label);
  m.apply([{ kind: 'part', id: a.id, key: 'color', value: null }]);
  assert(m.colorSource(a.id).kind === 'scheme');
});

// Version 2 session of the test model: colorMode, groups with paint. g1 (pins) and g2 (block).
function v2ColorSession(mode, paint1, paint2, extra = {}) {
  const a = makeModel();
  const json = JSON.parse(JSON.stringify(serializeSession(a)));
  json.version = 2;
  delete json.globals.colorScheme;
  delete json.globals.colorSameName;
  json.globals.colorMode = mode;
  Object.assign(json.globals, extra);
  json.groups = [{ ...GROUP('g1', '#ffcc00'), paint: paint1 }, { ...GROUP('g2', '#00aa44'), paint: paint2 }];
  for (const p of json.parts) p.group = p.name.startsWith('pin') ? 'g1' : p.name === 'block' ? 'g2' : null;
  return json;
}
const loadSession = (json) => { const m = makeModel(); m.apply(sessionToChanges(m, json).changes); return m; };
test('color migration: By group -> STEP + every group color is an override', () => {
  const m = loadSession(v2ColorSession('group', false, true));
  assert(m.globals.colorScheme === 'step', m.globals.colorScheme);
  assert(m.groups.get('g1').color === '#ffcc00' && m.groups.get('g2').color === '#00aa44', 'group colors');
  assert(!('paint' in m.groups.get('g1')), 'paint flag kept');
  assert(m.displayColor(byName(m, 'pin')) === '#ffcc00' && m.displayColor(byName(m, 'block')) === '#00aa44');
  const plate = byName(m, 'plate');
  assert(m.displayColor(plate) === plate.stepColor && m.colorSource(plate).label === 'From: scheme (STEP)', 'ungrouped part keeps the STEP color');
});
test('color migration: paint true keeps the group color, paint false loses it', () => {
  for (const mode of ['step', 'part', 'axis', 'single']) {
    const m = loadSession(v2ColorSession(mode, true, false));
    assert(m.groups.get('g1').color === '#ffcc00' && m.groups.get('g2').color === null, mode);
    assert(m.displayColor(byName(m, 'pin (2)')) === '#ffcc00', mode + ' painted');
    const blk = byName(m, 'block');
    assert(m.displayColor(blk) === m.schemeColor(blk) && m.colorSource(blk).kind === 'scheme', mode + ' unpainted');
  }
});
test('color migration: By part -> Distinct, same name off unless saved', () => {
  let m = loadSession(v2ColorSession('part', false, false));
  assert(m.globals.colorScheme === 'distinct' && m.globals.colorSameName === false, 'distinct, same name off');
  const plate = byName(m, 'plate');
  for (const n of ['pin', 'pin (2)', 'block']) assert(m.displayColor(byName(m, n)) !== m.displayColor(plate), n);
  m = loadSession(v2ColorSession('part', false, false, { colorSameName: true }));
  assert(m.globals.colorSameName === true && m.displayColor(byName(m, 'pin')) === m.displayColor(byName(m, 'pin (2)')), 'same name kept');
  for (const [mode, scheme] of [['step', 'step'], ['axis', 'axis'], ['single', 'single'], [undefined, 'step']]) {
    assert(loadSession(v2ColorSession(mode, false, false)).globals.colorScheme === scheme, String(mode));
  }
});
test('color session v3: writes old colorMode and paint; round trip keeps overrides', () => {
  const a = makeModel();
  a.apply([
    { kind: 'groupObj', id: 'g1', key: '*', value: GROUP('g1', '#ffcc00') },
    { kind: 'groupObj', id: 'g2', key: '*', value: GROUP('g2', null) },
    { kind: 'part', id: byName(a, 'pin').id, key: 'group', value: 'g1' },
    { kind: 'part', id: byName(a, 'block').id, key: 'group', value: 'g2' },
    { kind: 'global', id: '', key: 'colorScheme', value: 'distinct' },
  ]);
  const json = JSON.parse(JSON.stringify(serializeSession(a)));
  assert(json.globals.colorMode === 'part' && json.globals.colorScheme === 'distinct', 'old colorMode');
  const [g1, g2] = json.groups;
  assert(g1.paint === true && g1.color === '#ffcc00' && g2.paint === false && typeof g2.color === 'string', 'old paint/color');
  const b = loadSession(json);
  assert(b.groups.get('g1').color === '#ffcc00' && b.groups.get('g2').color === null, 'overrides');
  assert(a.parts.every((p, i) => a.displayColor(p) === b.displayColor(b.parts[i])), 'same colors');
  assert(deepEq(serializeSession(a), serializeSession(b)), 'round trip');
});

// ---- labels and reset session -----------------------------------------------------------------
test('callout anchor moves with the part', () => {
  const m = makeModel();
  const p = byName(m, 'block');
  const a0 = m.anchorWorld(p, [1, 2, 3]);
  m.apply([{ kind: 'part', id: p.id, key: 'offset', value: 10 }]);
  const a1 = m.anchorWorld(p, [1, 2, 3]), d = m.displacement(p);
  nearVec([a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]], d, 1e-9);
  nearVec(m.localAnchor(p, a1), [1, 2, 3], 1e-9, 'local anchor');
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
  delete json.globals.callouts;
  for (const p of json.parts) { delete p.label; delete p.cut; }
  const r = sessionToChanges(m, json);
  m.apply(r.changes);
  assert(m.globals.labels.font === 'Tahoma' && m.globals.labels.show === true && !('mode' in m.globals.labels), 'labels merge');
  assert(m.globals.callouts.length === 4, 'mode all: one callout per visible part');
  assert(m.globals.section.planes.length === 3);
});

// ---- callouts ---------------------------------------------------------------------------------
/** Model with a plate and 4 bolts of one source name (like the sample assembly). */
function boltModel() {
  const m = (name, mesh) => ({ name, color: null, position: mesh.position, normal: null, index: mesh.index, brepFaces: [] });
  const meshes = [m('plate', box(100, 60, 5))];
  for (const [x, y] of [[-30, -20], [30, -20], [-30, 20], [30, 20]]) meshes.push(m('bolt_M10×90', box(10, 10, 90, [x, y, 0])));
  return buildModel({ meshes, root: { name: '', meshes: [0, 1, 2, 3, 4], children: [] } }, { fileName: 'bolts.step', units: 'mm' });
}
const bolts = (m) => m.parts.filter((p) => p.srcName === 'bolt_M10×90').map((p) => p.id);

test('callout: default text, placeholders and BOM item numbers', () => {
  const m = boltModel();
  const ids = bolts(m);
  assert(m.calloutText(newCallout('c1', ids)) === '4X bolt_M10×90', m.calloutText(newCallout('c1', ids)));
  assert(m.calloutText(newCallout('c1', [ids[1]])) === 'bolt_M10×90 (2)', 'one part: part name');
  assert(m.calloutText(newCallout('c1', ids, { style: 'balloon' })) === '2', 'balloon: item number');
  assert(m.calloutText(newCallout('c1', [m.parts[0].id], { style: 'balloon' })) === '1');
  assert(m.calloutText(newCallout('c1', ids, { text: 'Item {item}: {qty} x {name}{desc}' })) === 'Item 2: 4 x bolt_M10×90', 'template');
  assert(m.calloutText(newCallout('c1', [m.parts[0].id, ids[0]])) === 'plate, bolt_M10×90', 'mixed names');
  assert(m.calloutText(newCallout('c1', [], { text: 'Free {x}' })) === 'Free {x}', 'unknown placeholder stays');
  assert(deepEq(m.bomInfo('bolt_M10×90'), { item: 2, desc: '', pn: 'bolt_M10×90', qty: 4 }));
});
test('callout: create, edit, delete are undoable; list stays in id order', () => {
  const m = boltModel();
  const st = new CommandStack();
  const ids = bolts(m);
  st.execute(new SetPropsCommand(m, 'new', [{ kind: 'calloutObj', id: 'c2', key: '*', value: newCallout('c2', ids) }]));
  st.execute(new SetPropsCommand(m, 'new', [{ kind: 'calloutObj', id: 'c1', key: '*', value: newCallout('c1', [m.parts[0].id]) }]));
  assert(deepEq(m.globals.callouts.map((c) => c.id), ['c1', 'c2']), 'sorted');
  assert(m.newCalloutId() === 'c3');
  st.execute(new SetPropsCommand(m, 'text', [{ kind: 'callout', id: 'c2', key: 'text', value: 'Bolts' }]));
  st.execute(new SetPropsCommand(m, 'move', [{ kind: 'callout', id: 'c2', key: 'off', value: [10, 20] }]));
  assert(m.calloutText(m.calloutById('c2')) === 'Bolts' && deepEq(m.calloutById('c2').off, [10, 20]));
  assert(m.calloutsOf(ids[0]).length === 1 && m.calloutsOf(m.parts[0].id)[0].id === 'c1');
  st.execute(new SetPropsCommand(m, 'del', [{ kind: 'calloutObj', id: 'c1', key: '*', value: null }]));
  assert(!m.calloutById('c1') && m.globals.callouts.length === 1);
  st.undo();
  assert(deepEq(m.globals.callouts.map((c) => c.id), ['c1', 'c2']), 'undo delete restores the place');
  st.undo(); st.undo();
  const c2 = m.calloutById('c2');
  assert(c2.text === null && c2.off === null, 'undo edits');
  st.undo(); st.undo();
  assert(m.globals.callouts.length === 0, 'undo creates');
  st.redo(); st.redo(); st.redo();
  assert(m.calloutById('c2').text === 'Bolts' && m.globals.callouts.length === 2, 'redo');
});

/** A version 2 session of model m: labels (mode), part labels and notes. */
function v2Session(m, mode, labels, notes = []) {
  const json = JSON.parse(JSON.stringify(serializeSession(m)));
  json.version = 2;
  delete json.globals.callouts;
  json.globals.labels = { mode, font: 'Arial', size: 12, box: 'none' };
  json.globals.notes = notes;
  json.parts.forEach((p, i) => { p.label = { text: null, show: null, dx: null, dy: null, anchor: null, size: null, ...(labels[i] || {}) }; });
  return json;
}
const loadInto = (m, json) => { const r = sessionToChanges(m, json); m.apply(r.changes); return m.globals.callouts; };

test('migration v2: marked labels become callouts (text, anchor, size, offset)', () => {
  const m = makeModel();
  const cs = loadInto(m, v2Session(makeModel(), 'marked', { 0: { show: true, text: 'Base', dx: 10, dy: -20, anchor: [1, 2, 3], size: 16 }, 1: { show: false }, 3: { text: 'Hidden custom' } }));
  assert(cs.length === 2, 'count ' + cs.length);
  const a = cs[0];
  assert(a.show === true && a.text === 'Base' && deepEq(a.off, [10, -20]) && a.size === 16 && a.style === 'text', JSON.stringify(a));
  assert(deepEq(a.targets, [{ part: m.parts[0].id, anchor: [1, 2, 3] }]));
  assert(cs[1].show === false && cs[1].text === 'Hidden custom' && cs[1].targets[0].part === m.parts[3].id, 'custom label kept hidden');
  assert(m.globals.labels.box === 'text' && !('mode' in m.globals.labels) && m.globals.labels.font === 'Arial');
});
test('migration v2: mode all = one callout per visible part (show != false)', () => {
  const m = makeModel();
  const json = v2Session(makeModel(), 'all', { 1: { show: false } });
  json.parts[2].visible = false;
  const cs = loadInto(m, json);
  assert(deepEq(cs.map((c) => c.targets[0].part), [m.parts[0].id, m.parts[3].id]), JSON.stringify(cs.map((c) => c.targets)));
  assert(cs.every((c) => c.show && c.text === null && c.off === null));
});
test('migration v2: mode off keeps custom labels as hidden callouts', () => {
  const m = makeModel();
  const cs = loadInto(m, v2Session(makeModel(), 'off', { 2: { text: 'Pin' }, 3: { dx: 5, dy: 6 } }));
  assert(cs.length === 2 && cs.every((c) => c.show === false), JSON.stringify(cs));
  assert(m.globals.labels.show === true);
});
test('migration v2: notes become callouts with a free place', () => {
  const src = makeModel();
  const m = makeModel();
  const cs = loadInto(m, v2Session(src, 'off', { 1: { anchor: [0, 0, 5] } }, [
    { id: 'n1', text: 'Two pins', parts: [src.parts[1].id, src.parts[2].id], pos: [0.3, 0.2], show: true },
    { id: 'n2', text: 'Free text', parts: [], pos: [0.7, 0.8], show: false },
  ]));
  // The label of part 1 has an anchor (custom), so it gets a hidden callout too.
  const notes = cs.filter((c) => c.free);
  assert(notes.length === 2, 'notes ' + notes.length);
  assert(notes[0].text === 'Two pins' && deepEq(notes[0].free, [0.3, 0.2]) && notes[0].targets.length === 2, JSON.stringify(notes[0]));
  assert(deepEq(notes[0].targets[0].anchor, [0, 0, 5]), 'note leader keeps the label anchor');
  assert(notes[1].targets.length === 0 && notes[1].show === false && notes[1].text === 'Free text');
});
test('session v3: callouts round trip; v2 fields written for old readers', () => {
  const a = boltModel();
  const ids = bolts(a);
  a.apply([
    { kind: 'calloutObj', id: 'c1', key: '*', value: newCallout('c1', [ids[0]], { text: 'B {qty}', off: [5, 6], targets: [{ part: ids[0], anchor: [0, 0, 1] }], size: 14 }) },
    { kind: 'calloutObj', id: 'c3', key: '*', value: newCallout('c3', ids, { style: 'balloon', leader: 'branch' }) },
    { kind: 'calloutObj', id: 'c4', key: '*', value: newCallout('c4', [], { text: 'Note', free: [0.2, 0.4] }) },
  ]);
  const json = JSON.parse(JSON.stringify(serializeSession(a)));
  assert(json.version === 3 && json.globals.labels.mode === 'marked', 'v2 mode');
  assert(deepEq(json.parts[1].label, { text: 'B 1', show: true, dx: 5, dy: 6, anchor: [0, 0, 1], size: 14 }), JSON.stringify(json.parts[1].label));
  assert(json.parts[0].label.text === null && json.parts[0].label.show === null, 'other parts: default label');
  assert(json.globals.notes.length === 1 && json.globals.notes[0].text === 'Note', 'free callouts as notes');
  const b = boltModel();
  b.apply(sessionToChanges(b, json).changes);
  assert(deepEq(serializeSession(a), serializeSession(b)), 'round trip');
  assert(deepEq(b.globals.callouts, a.globals.callouts));
});
test('session v3: a callout whose parts are all missing loads as a free text box', () => {
  const a = boltModel();
  const ids = bolts(a);
  a.apply([
    { kind: 'calloutObj', id: 'c1', key: '*', value: newCallout('c1', [ids[0]], { text: 'Kept', off: [5, 6] }) },
    { kind: 'calloutObj', id: 'c2', key: '*', value: newCallout('c2', [ids[1]], { text: 'Gone', off: [5, 6] }) },
  ]);
  const json = JSON.parse(JSON.stringify(serializeSession(a)));
  json.globals.callouts[1].targets = [{ part: 'p999', anchor: null }]; // a part that is not in this STEP file
  const b = boltModel();
  b.apply(sessionToChanges(b, json).changes);
  const [c1, c2] = b.globals.callouts;
  assert(c1.targets.length === 1 && !c1.free, 'c1 keeps its part');
  assert(c2.targets.length === 0 && deepEq(c2.free, [0.5, 0.12]) && c2.text === 'Gone', JSON.stringify(c2));
});
// ---- BOM ------------------------------------------------------------------------------------
/** Same parts as samples/sample_assembly.step (19 parts, 7 source names), in the same order. */
function sampleLikeModel() {
  const m = (name, mesh) => ({ name, color: null, position: mesh.position, normal: null, index: mesh.index, brepFaces: [] });
  const names = ['base_plate', 'top_plate', 'spacer_tube', 'spacer_tube', 'spacer_tube', 'spacer_tube'];
  for (let i = 0; i < 4; i++) names.push('bolt_M10x90', 'washer_M10', 'nut_M10');
  names.push('shaft');
  const meshes = names.map((n, i) => m(n, box(10, 10, 10, [i * 20, 0, 0])));
  return buildModel({ meshes, root: { name: '', meshes: names.map((n, i) => i), children: [] } }, { fileName: 'sample_assembly.step', units: 'mm' });
}
const bomRows = (m) => m.bomItems().map((it) => [it.no, it.pn, it.qty].join(':')).join(' ');

test('BOM: items by source name in tree order, qty = number of copies (sample numbers)', () => {
  const m = sampleLikeModel();
  assert(m.parts.length === 19, 'parts ' + m.parts.length);
  assert(bomRows(m) === '1:base_plate:1 2:top_plate:1 3:spacer_tube:4 4:bolt_M10x90:4 5:washer_M10:4 6:nut_M10:4 7:shaft:1', bomRows(m));
  const it = m.bomItems()[3];
  assert(it.ids.length === 4 && it.desc === '' && it.auto.no === 4 && Object.keys(it.over).length === 0);
  assert(m.bomInfo('nut_M10').item === 6 && m.bomInfo('nut_M10').qty === 4);
});
test('BOM: qty counts all parts, or visible parts only', () => {
  const m = sampleLikeModel();
  const hide = m.parts.filter((p) => p.srcName === 'bolt_M10x90').slice(0, 3).map((p) => ({ kind: 'part', id: p.id, key: 'visible', value: false }));
  m.apply(hide);
  assert(m.bomItems()[3].qty === 4, 'all parts by default');
  m.apply([{ kind: 'global', id: '', key: 'bom', value: { ...m.globals.bom, visibleOnly: true } }]);
  assert(m.bomItems()[3].qty === 1 && m.bomItems()[2].qty === 4, bomRows(m));
  // Show or hide a part while visibleOnly is on: the cached items update.
  m.apply([{ kind: 'part', id: hide[0].id, key: 'visible', value: true }]);
  assert(m.bomItems()[3].qty === 2 && m.bomInfo('bolt_M10x90').qty === 2, bomRows(m));
});
test('BOM: overrides, auto, undo, and {item} {desc} in callouts', () => {
  const m = sampleLikeModel();
  const st = new CommandStack();
  const set = (src, k, v) => st.execute(new SetPropsCommand(m, 'bom', [{ kind: 'global', id: '', key: 'bom', value: setOverride(m.globals.bom, src, k, v) }]));
  set('bolt_M10x90', 'pn', 'DIN 931');
  set('bolt_M10x90', 'desc', 'Hex bolt');
  set('bolt_M10x90', 'qty', '8');
  set('shaft', 'no', '2');
  const bolt = m.bomItems().find((x) => x.src === 'bolt_M10x90');
  assert(bolt.pn === 'DIN 931' && bolt.desc === 'Hex bolt' && bolt.qty === 8 && bolt.auto.qty === 4 && bolt.auto.pn === 'bolt_M10x90');
  assert(bomRows(m).startsWith('1:base_plate:1 2:top_plate:1 2:shaft:1 3:spacer_tube'), 'sorted by item no, ties keep tree order: ' + bomRows(m));
  const ids = m.parts.filter((p) => p.srcName === 'bolt_M10x90').map((p) => p.id);
  const c = newCallout('c1', ids, { text: '{item}|{qty}|{desc}' });
  assert(m.calloutText(c) === '4|4|Hex bolt', m.calloutText(c) + ' ({qty} stays the number of target parts)');
  assert(m.calloutText(newCallout('c2', [m.parts[18].id], { style: 'balloon' })) === '2', 'balloon shows the override');
  set('bolt_M10x90', 'desc', '');
  assert(m.bomItems().find((x) => x.src === 'bolt_M10x90').desc === '', 'empty value = automatic');
  st.undo(); st.undo();
  const b2 = m.bomItems().find((x) => x.src === 'bolt_M10x90');
  assert(b2.desc === 'Hex bolt' && b2.qty === 8 && m.bomItems().find((x) => x.src === 'shaft').no === 7, 'undo');
  st.undo(); st.undo(); st.undo(); st.undo();
  assert(bomRows(m) === '1:base_plate:1 2:top_plate:1 3:spacer_tube:4 4:bolt_M10x90:4 5:washer_M10:4 6:nut_M10:4 7:shaft:1', 'undo all = automatic');
});
test('BOM: Renumber gives 1..n in table order and keeps the other overrides', () => {
  const m = sampleLikeModel();
  let b = setOverride(m.globals.bom, 'shaft', 'no', 2);
  b = setOverride(b, 'shaft', 'pn', 'SH-1');
  b = setOverride(b, 'nut_M10', 'no', 'A');
  m.apply([{ kind: 'global', id: '', key: 'bom', value: b }]);
  assert(bomRows(m).includes('A:nut_M10:4'), 'text numbers sort last');
  m.apply([{ kind: 'global', id: '', key: 'bom', value: renumber(m.globals.bom, m.bomItems()) }]);
  assert(bomRows(m) === '1:base_plate:1 2:top_plate:1 3:SH-1:1 4:spacer_tube:4 5:bolt_M10x90:4 6:washer_M10:4 7:nut_M10:4', bomRows(m));
  assert(m.bomItems().find((x) => x.src === 'shaft').pn === 'SH-1', 'other overrides stay');
});
test('BOM: session round trip; old sessions get the defaults', () => {
  const a = sampleLikeModel();
  let b = setOverride(a.globals.bom, 'shaft', 'desc', 'Main shaft');
  b = { ...b, show: true, pos: [0.25, 0.5], title: 'PARTS', cols: ['no', 'pn', 'qty'], visibleOnly: true };
  a.apply([{ kind: 'global', id: '', key: 'bom', value: b }]);
  const json = JSON.parse(JSON.stringify(serializeSession(a)));
  assert(deepEq(json.globals.bom, b), 'saved');
  const c = sampleLikeModel();
  c.apply(sessionToChanges(c, json).changes);
  assert(deepEq(c.globals.bom, b), 'loaded');
  delete json.globals.bom;
  c.apply(sessionToChanges(c, json).changes);
  assert(deepEq(c.globals.bom, defaultBom()), 'missing bom = defaults (automatic, table hidden)');
  assert(deepEq(normalizeBom({ show: 1, cols: ['qty', 'x'] }).cols, ['qty']), 'normalize');
});
test('automatic callout place: box outside the model rectangle, deterministic', () => {
  const r = { x0: 300, y0: 200, x1: 700, y1: 500 };
  for (const [gx, gy] of [[500, 350], [320, 300], [690, 480], [500, 210], [400, 360]]) {
    const [cx, cy] = autoPlace(r, gx, gy, 60, 20, 1000, 700);
    const box = { x: cx - 30, y: cy - 10, w: 60, h: 20 };
    assert(!boxesOverlap(box, { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }), `inside the model at ${gx},${gy}: ${cx},${cy}`);
    assert(deepEq(autoPlace(r, gx, gy, 60, 20, 1000, 700), [cx, cy]), 'deterministic');
  }
});
test('placeAuto: free places around the model, user boxes stay, deterministic, tight view falls back', () => {
  const r = { x0: 300, y0: 200, x1: 700, y1: 500 };
  const items = Array.from({ length: 12 }, (_, i) => ({ gx: 320 + i * 30, gy: 250 + (i % 3) * 80, w: 90, h: 20 }));
  const fixed = [{ x: 100, y: 100, w: 90, h: 20 }];
  const a = placeAuto(r, items, fixed, 1000, 700);
  assert(!a.failed && deepEq(a, placeAuto(r, items, fixed, 1000, 700)), 'deterministic');
  const boxes = a.pos.map((p, i) => ({ x: p[0], y: p[1], w: 90, h: 20 }));
  const R = { x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 };
  for (let i = 0; i < boxes.length; i++) {
    assert(!boxesOverlap(boxes[i], R) && !boxesOverlap(boxes[i], fixed[0]), 'clear of model and user box ' + i);
    assert(boxes[i].x >= 0 && boxes[i].y >= 0 && boxes[i].x + 90 <= 1000 && boxes[i].y + 20 <= 700, 'inside the view');
    for (let j = i + 1; j < boxes.length; j++) assert(!boxesOverlap(boxes[i], boxes[j]), `overlap ${i} ${j}`);
  }
  assert(placeAuto({ x0: 5, y0: 5, x1: 995, y1: 695 }, items, [], 1000, 700).failed, 'no room: failed flag');
});
test('callout snap, align and distribute', () => {
  const s1 = snapBox(13, 21, { xs: [], ys: [] }, 8);
  assert(s1.x === 16 && s1.y === 24, JSON.stringify(s1));
  const s2 = snapBox(103, 47, { xs: [100], ys: [60] }, 8);
  assert(s2.x === 100 && s2.y === 48, 'edge snap within 6 px, else grid: ' + JSON.stringify(s2));
  const bx = [{ x: 10, y: 0, w: 20, h: 10 }, { x: 50, y: 30, w: 40, h: 10 }, { x: 200, y: 60, w: 10, h: 10 }];
  assert(deepEq(alignBoxes(bx, 'left').map((p) => p.x), [10, 10, 10]));
  assert(deepEq(alignBoxes(bx, 'right').map((p) => p.x), [190, 170, 200]));
  assert(deepEq(alignBoxes(bx, 'bottom').map((p) => p.y), [60, 60, 60]));
  const d = distributeBoxes(bx, 'h');
  // span 10..210 = 200, boxes 70 wide: gap 65.
  assert(deepEq(d.map((p) => p.x), [10, 95, 200]), JSON.stringify(d));
});
test('callout Arrange: deterministic, removes overlap, fixed boxes stay', () => {
  const boxes = [];
  for (let i = 0; i < 12; i++) boxes.push({ x: 100 + (i % 3) * 7, y: 100 + Math.floor(i / 3) * 5, w: 60, h: 18, movable: i !== 4 });
  const r1 = arrangeBoxes(boxes), r2 = arrangeBoxes(boxes);
  assert(deepEq(r1, r2), 'not deterministic');
  const placed = boxes.map((b, i) => ({ ...b, ...r1[i] }));
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert(!boxesOverlap(placed[i], placed[j]), `overlap ${i} ${j}`);
  assert(r1[4].x === boxes[4].x && r1[4].y === boxes[4].y, 'fixed box moved');
});

test('callout distribute: vertical, unsorted input, fewer than 3 boxes stay', () => {
  const bx = [{ x: 0, y: 100, w: 10, h: 20 }, { x: 5, y: 0, w: 10, h: 10 }, { x: 9, y: 30, w: 10, h: 30 }];
  const d = distributeBoxes(bx, 'v');
  // span 0..120 = 120, heights 60: gap 30. Order by y: box1, box2, box0.
  assert(deepEq(d.map((p) => p.y), [100, 0, 40]), JSON.stringify(d));
  assert(deepEq(d.map((p) => p.x), [0, 5, 9]), 'x kept');
  assert(deepEq(distributeBoxes(bx.slice(0, 2), 'v'), [{ x: 0, y: 100 }, { x: 5, y: 0 }]), 'two boxes stay');
});
test('callout branch leader: junction is 40 % from the anchor centroid toward the box', () => {
  const [jx, jy] = branchJunction(100, 200, 200, 100);
  near(jx, 140); near(jy, 160);
  const [kx, ky] = branchJunction(10, 10, 10, 10);
  assert(kx === 10 && ky === 10, 'box on the centroid');
});

// ---- Play (no DOM): value curve and undo rules ------------------------------------------------
/** Same rules as App.liveEdit, on a bare model and stack. */
function liveEditFor(m, st, label) {
  let before = null;
  return {
    preview: (ch) => { if (!before) before = ch.map((c) => ({ ...c, value: m.read(c) })); m.apply(ch); },
    commit: (ch) => { if (!before) before = ch.map((c) => ({ ...c, value: m.read(c) })); m.apply(ch); st.push(new SetPropsCommand(m, label, ch, before)); before = null; },
    cancel: () => { if (before) m.apply(before); before = null; },
  };
}
test('Play: loop 0 -> 100 -> 0 %, one motion = Speed, starts at the current value on its rising side', () => {
  const sp = 1.5;
  assert(playValue(playOffset(0, sp), 0, sp) === 0 && Math.abs(playValue(0, 1500, sp) - 1) < 1e-12 && Math.abs(playValue(0, 3000, sp)) < 1e-12, 'loop = 2 x Speed');
  assert(playCycle(sp) === 3 && playCycle(sp, 0.25) === 3.5);
  for (const v of [0, 0.25, 0.8, 1]) near(playValue(playOffset(v, sp), 0, sp), v, 1e-12, 'start ' + v);
  assert(playValue(playOffset(0.5, sp), 100, sp) > 0.5, 'rises first');
});
test('Play: pause holds the value at 100 % and at 0 % for the pause time, then moves', () => {
  const sp = 0.5, ps = 0.25, off = playOffset(0, sp, ps); // starts with the hold at 0 %
  const at = (ms) => playValue(off, ms, sp, ps);
  assert(at(0) === 0 && at(240) === 0 && at(300) > 0, 'hold at 0 % first');
  assert(at(250 + 500) === 1 && at(250 + 500 + 240) === 1 && at(250 + 500 + 300) < 1, 'hold at 100 %');
  assert(at(250 + 500 + 250 + 500) === 0 && at(250 + 500 + 250 + 500 + 100) === 0, 'hold at 0 % at the end');
  assert(Math.abs(at(1750) - 0) < 1e-12 && at(1750 + 300) > 0, 'next loop: loop = 2 x 0.5 + 2 x 0.25 = 1.5 s, here shifted by the first hold');
  assert(playCycle(sp, ps) === 1.5);
  near(playValue(playOffset(0.5, sp, ps), 0, sp, ps), 0.5, 1e-12, 'mid start keeps the value');
  assert(playValue(playOffset(1, sp, ps), 0, sp, ps) === 1 && playValue(playOffset(1, sp, ps), 240, sp, ps) === 1, 'start at 100 % holds first');
});
test('Play speed pref: an old full-loop value is halved once, then kept', () => {
  const store = { playSeconds: '3' };
  const rd = (k) => (k in store ? store[k] : null), wr = (k, v) => { store[k] = v; };
  assert(loadPlaySpeed(rd, wr) === 1.5 && store.playSpeed === '1.5', 'halved');
  store.playSeconds = '3'; // the old key stays; the new key wins and is not halved again
  assert(loadPlaySpeed(rd, wr) === 1.5, 'not halved again');
  wr('playSpeed', '0.75');
  assert(loadPlaySpeed(rd, wr) === 0.75, 'new value kept');
  assert(loadPlaySpeed(() => null, () => {}) === 1.5, 'default');
});
test('Video timing: Speed 0.5 s, pause 0.25 s: both 1.75 s, one motion 1.0 s', () => {
  assert(Math.abs(videoLength(videoSegments('both', 0.5, 0.25)) - 1.75) < 1e-12);
  assert(Math.abs(videoLength(videoSegments('out', 0.5, 0.25)) - 1) < 1e-12 && Math.abs(videoLength(videoSegments('in', 0.5, 0.25)) - 1) < 1e-12);
  assert(videoLength(videoSegments('both', 0.5, 0)) === 1 && videoLength(videoSegments('out', 0.5)) === 0.5 && videoLength(videoSegments('in', 0.5)) === 0.5, 'no pause');
  const b = videoSegments('both', 0.5, 0.25);
  assert(b.length === 5 && b[0].from === 0 && b[0].to === 0 && b[2].from === 1 && b[2].to === 1 && b[4].to === 0, 'pauses at start, 100 % and end');
  const o = videoSegments('out', 0.5, 0.25);
  assert(o.length === 3 && o[0].to === 0 && o[2].from === 1, 'out: pause at start and end');
});
test('Video timing: value at a time follows the holds and the motions', () => {
  const b = videoSegments('both', 0.5, 0.25);
  assert(videoValueAt(b, 0) === 0 && videoValueAt(b, 0.2) === 0 && videoValueAt(b, 0.3) > 0, 'start hold');
  assert(videoValueAt(b, 0.75) === 1 && videoValueAt(b, 0.9) === 1 && videoValueAt(b, 1.2) < 1, 'hold at 100 %');
  near(videoValueAt(b, 0.5), 0.5, 1e-12, 'middle of the first motion');
  assert(videoValueAt(b, 1.75) === 0 && videoValueAt(b, 99) === 0, 'end');
  const i = videoSegments('in', 0.5, 0.25);
  assert(videoValueAt(i, 0.1) === 1 && videoValueAt(i, 1.0) === 0, 'assemble only goes 100 -> 0 %');
});
test('Play: no undo step while playing; Pause makes one; undo returns to the value before Play', () => {
  const m = makeModel(), st = new CommandStack();
  m.apply([{ kind: 'global', id: '', key: 'explode', value: 0.2 }]);
  const run = new PlayRun(liveEditFor(m, st, 'Play explode'), 0.2, 3, 1000);
  for (const t of [1100, 1500, 2000]) run.tick(t);
  assert(st.undoList.length === 0 && m.globals.explode !== 0.2, 'preview only');
  run.stop('commit');
  const v = m.globals.explode;
  assert(st.undoList.length === 1 && st.undoList.at(-1).label === 'Play explode' && near(v, run.v, 1e-12) === undefined);
  run.tick(5000); run.stop('commit');
  assert(m.globals.explode === v && st.undoList.length === 1, 'a stopped run ignores ticks and a second stop');
  st.undo();
  near(m.globals.explode, 0.2, 1e-12, 'undo');
});
test('Play: cancel (undo while playing) goes back with no step; drop keeps the shown value with no step', () => {
  const m = makeModel(), st = new CommandStack();
  const a = new PlayRun(liveEditFor(m, st, 'Play explode'), 0, 3, 0);
  a.tick(700); assert(m.globals.explode > 0);
  a.stop('cancel');
  assert(m.globals.explode === 0 && st.undoList.length === 0, 'cancel');
  const b = new PlayRun(liveEditFor(m, st, 'Play explode'), 0, 3, 0);
  b.tick(700); const v = m.globals.explode;
  b.stop('drop');
  assert(m.globals.explode === v && st.undoList.length === 0, 'drop');
});

// ---- Version 1 session: labels, notes and colors ----------------------------------------------
test('migration v1: labels, notes and colors load as callouts and the same colors', () => {
  const src = makeModel();
  const json = v2Session(src, 'marked', { 0: { show: true, text: 'Base', dx: 10, dy: -20 }, 3: { show: true } },
    [{ id: 'n1', text: 'Note', parts: [src.parts[1].id], pos: [0.4, 0.3], show: true }]);
  json.version = 1;
  delete json.globals.colorScheme; delete json.globals.colorSameName;
  json.globals.colorMode = 'group';
  json.groups = [{ ...GROUP('g1', '#ffcc00') }]; // version 1 groups have no paint flag
  json.parts.forEach((p) => { p.group = p.name.startsWith('pin') ? 'g1' : null; });
  json.parts[0].color = '#654321';
  const m = loadSession(json);
  const cs = m.globals.callouts;
  assert(cs.length === 3 && cs[0].text === 'Base' && deepEq(cs[0].off, [10, -20]) && cs[1].show && cs[2].free, JSON.stringify(cs.map((c) => [c.text, c.free])));
  assert(m.globals.colorScheme === 'step', 'By group becomes the STEP scheme');
  assert(m.displayColor(m.parts[0]) === '#654321', 'part color wins');
  assert(m.displayColor(byName(m, 'pin')) === '#ffcc00' && m.displayColor(byName(m, 'pin (2)')) === '#ffcc00', 'group color kept as override');
  const blk = byName(m, 'block');
  assert(m.displayColor(blk) === m.schemeColor(blk) && m.colorSource(blk).kind === 'scheme', 'ungrouped part keeps the scheme color');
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
test('Distinct scheme: touching parts get different colors', () => {
  const m = makeModel();
  m.apply([{ kind: 'global', id: '', key: 'colorScheme', value: 'distinct' }, { kind: 'global', id: '', key: 'colorSameName', value: false }]);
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
  assert(json.version === 3 && json.globals.section.planes.every((p) => typeof p.pos === 'number'), 'pos missing');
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

test('numField: display is rounded to the 0.1 mm grid, the value keeps full precision; mixed shows the placeholder', () => {
  setLengthUnit('mm');
  const log = [];
  const f = numField({ value: -78.0037, kind: 'length', onCommit: (v) => log.push(v) });
  assert(f.input.value === '-78', f.input.value);
  f.input.focus(); f.input.blur();
  assert(log.length === 0, 'leaving an unchanged field must not commit');
  f.setValue(12.3456);
  assert(f.input.value === '12.3', f.input.value);
  const m = numField({ value: null, mixed: true, kind: 'length' });
  assert(m.input.value === '' && m.input.placeholder === '—', m.input.placeholder);
});

// ---- misc ----------------------------------------------------------------------------------
test('screenshot file name format', () => {
  const n = shotFileName('my part.step', new Date(2026, 0, 2, 3, 4, 5));
  assert(n === 'my_part_20260102-030405.png', n);
});


// ---- GIF encoder -----------------------------------------------------------------------------
/** 4x4 RGBA frame of one color; pixel (0,0) can be transparent. */
function solid(r, g, b, clear0) {
  const d = new Uint8ClampedArray(64);
  for (let i = 0; i < 16; i++) d.set([r, g, b, 255], i * 4);
  if (clear0) d[3] = 0;
  return d;
}
test('GIF delays: rounding is accumulated, the sum is exact', () => {
  for (const [n, fps] of [[40, 15], [7, 30], [61, 25], [10, 20]]) {
    const d = frameDelays(n, fps);
    const sum = d.reduce((a, b) => a + b, 0);
    assert(sum === Math.round(n * 100 / fps), `${n}@${fps}: ${sum}`);
    assert(d.every((x) => x >= 3), 'delay too short');
  }
});
test('GIF palette: few colors stay exact', () => {
  const q = quantize([solid(200, 30, 90), solid(10, 220, 40)], 256);
  assert(q.palette.length === 6, 'palette size ' + q.palette.length);
});
test('GIF header, size and loop extension', async () => {
  const bytes = await encodeGif({ width: 4, height: 4, frames: [solid(255, 0, 0), solid(0, 0, 255)], fps: 10 });
  assert(String.fromCharCode(...bytes.slice(0, 6)) === 'GIF89a', 'header');
  assert(bytes[6] === 4 && bytes[8] === 4, 'logical size');
  assert(new TextDecoder('latin1').decode(bytes).includes('NETSCAPE2.0'), 'loop extension');
  assert(bytes[bytes.length - 1] === 0x3b, 'trailer');
});
test('GIF decodes in the browser with the right size and colors', async () => {
  const bytes = await encodeGif({ width: 4, height: 4, frames: [solid(200, 30, 90), solid(10, 220, 40)], fps: 10 });
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/gif' }));
  assert(bmp.width === 4 && bmp.height === 4, `size ${bmp.width}x${bmp.height}`);
  const c = document.createElement('canvas'); c.width = c.height = 4;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
  const p = x.getImageData(2, 2, 1, 1).data;
  assert(Math.abs(p[0] - 200) < 3 && Math.abs(p[1] - 30) < 3 && Math.abs(p[2] - 90) < 3 && p[3] === 255, [...p].join(','));
});
test('GIF transparent pixel decodes with alpha 0', async () => {
  const bytes = await encodeGif({ width: 4, height: 4, frames: [solid(200, 30, 90, true), solid(10, 220, 40)], fps: 10, transparent: true });
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/gif' }));
  const c = document.createElement('canvas'); c.width = c.height = 4;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
  assert(x.getImageData(0, 0, 1, 1).data[3] === 0, 'corner alpha');
  const p = x.getImageData(3, 3, 1, 1).data;
  assert(p[3] === 255 && Math.abs(p[0] - 200) < 3, [...p].join(','));
});

await Promise.all(pending);


test('storedStep: shown step 0, negative, empty and NaN make stored step 0 (step 1)', () => {
  assert(storedStep(1) === 0 && storedStep(2) === 1 && storedStep(100) === 99, 'normal');
  for (const v of [0, -1, -7, 0.4, null, undefined, NaN]) assert(storedStep(/** @type {any} */ (v)) === 0, 'v=' + v);
  assert(storedStep(2.6) === 2, 'rounds');
});

test('GIF: repeated pictures get one longer delay; the sum stays exact', async () => {
  const bytes = await encodeGif({ width: 4, height: 4, frames: [solid(255, 0, 0), solid(0, 0, 255)], fps: 10, counts: [3, 2] });
  const d = []; for (let i = 0; i < bytes.length - 7; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) d.push(bytes[i + 4] | (bytes[i + 5] << 8));
  assert(d.length === 2 && d[0] === 30 && d[1] === 20, JSON.stringify(d));
});
test('GIF: frame by frame with a sample palette gives the same pictures as all frames at once', async () => {
  const fr = [solid(200, 30, 90), solid(10, 220, 40), solid(10, 20, 240)];
  const all = await encodeGif({ width: 4, height: 4, frames: fr, fps: 10 });
  const one = await encodeGif({ width: 4, height: 4, count: 3, samples: fr, getFrame: async (k) => fr[k], fps: 10 });
  assert(all.length === one.length && all.every((b, i) => b === one[i]), 'same bytes');
});

test('Video size estimate: grows with scale, FPS and length; GIF stores pauses once; transparent WebM is bigger', () => {
  const base = { format: 'gif', fps: 10, scale: 1, width: 743, height: 518, seconds: 2 };
  const g = estimateVideoBytes(base);
  assert(g > 200e3 && g < 350e3, 'GIF 1x 10 fps 2 s about 270 kB: ' + g);
  assert(estimateVideoBytes({ ...base, scale: 2 }) > 2 * g && estimateVideoBytes({ ...base, fps: 20 }) > 1.8 * g && estimateVideoBytes({ ...base, seconds: 4 }) > 1.9 * g, 'monotonic');
  assert(estimateVideoBytes({ ...base, seconds: 3, holdSeconds: 1, holds: 2 }) < estimateVideoBytes({ ...base, seconds: 3 }), 'GIF pauses are stored once');
  assert(estimateVideoBytes({ ...base, transparent: true }) < g, 'transparent GIF is a little smaller');
  const w = { ...base, format: 'webm', fps: 30 }, wb = estimateVideoBytes(w);
  assert(wb > 300e3 && wb < 450e3, 'WebM 1x 30 fps 2 s about 375 kB: ' + wb);
  assert(estimateVideoBytes({ ...w, transparent: true }) > 1.3 * wb && estimateVideoBytes({ ...w, scale: 0.5 }) < 0.6 * wb, 'transparent bigger, half scale smaller');
  assert(estimateVideoBytes({ ...w, seconds: 3, holdSeconds: 1, holds: 2 }) < estimateVideoBytes({ ...w, seconds: 3 }), 'WebM pauses cost less');
  assert(Number.isFinite(estimateVideoBytes({ ...w, seconds: 0, width: 0, height: 0 })), 'no NaN for empty input');
});
test('formatBytes: kB and MB', () => {
  assert(formatBytes(120000) === '120 kB' && formatBytes(400000) === '400 kB' && formatBytes(1750000) === '1.8 MB' && formatBytes(25e6) === '25 MB' && formatBytes(10) === '1 kB');
});

// ---- SpaceMouse ----------------------------------------------------------------------------
const dvOf = (...v) => { const d = new DataView(new ArrayBuffer(v.length * 2)); v.forEach((x, i) => d.setInt16(i * 2, x, true)); return d; };
test('SpaceMouse decoder: report 1 with 6 axes (with negative values)', () => {
  const r = decodeReport(1, dvOf(10, -20, 350, -350, 0, 7));
  assert(deepEq(r, { t: [10, -20, 350], r: [-350, 0, 7] }), JSON.stringify(r));
});
test('SpaceMouse decoder: split reports 1 (move) and 2 (turn)', () => {
  assert(deepEq(decodeReport(1, dvOf(1, 2, 3)), { t: [1, 2, 3] }));
  assert(deepEq(decodeReport(2, dvOf(-4, 5, -6)), { r: [-4, 5, -6] }));
});
test('SpaceMouse decoder: buttons report 3 is a bit mask', () => {
  assert(decodeReport(3, new DataView(Uint8Array.from([3, 0, 0, 0]).buffer)).buttons === 3);
  assert(decodeReport(3, new DataView(Uint8Array.from([0x00, 0x01]).buffer)).buttons === 256);
  assert(decodeReport(3, new DataView(Uint8Array.from([2]).buffer)).buttons === 2);
});
test('SpaceMouse decoder: short or unknown reports are ignored', () => {
  assert(decodeReport(1, dvOf(1, 2)) === null && decodeReport(2, dvOf(1)) === null && decodeReport(9, dvOf(1, 2, 3)) === null);
  assert(decodeReport(3, new DataView(new ArrayBuffer(0))) === null && decodeReport(1, new DataView(new ArrayBuffer(5))) === null);
});
test('SpaceMouse response: dead zone, odd, monotonic, range', () => {
  assert(shapeAxis(0) === 0 && shapeAxis(0.05) === 0 && shapeAxis(-0.05) === 0, 'dead zone');
  assert(shapeAxis(0.5) > 0 && shapeAxis(-0.5) < 0 && near(shapeAxis(0.5) + shapeAxis(-0.5), 0) === undefined, 'sign');
  let prev = 0;
  for (let v = 0.01; v <= 1.0001; v += 0.01) { const y = shapeAxis(v); assert(y >= prev, 'monotonic at ' + v); prev = y; }
  near(shapeAxis(1), 1, 1e-9, 'full push'); near(shapeAxis(5), 1, 1e-9, 'clamped');
  assert(shapeAxis(0.5) < 0.5, 'soft at the middle');
  near(normAxis(350), 1); near(normAxis(-700), -1); near(normAxis(175, 350), 0.5); near(normAxis(100, 200), 0.5);
});
test('SpaceMouse: dominant axis keeps only the strongest', () => {
  assert(deepEq(dominantAxis([0.2, -0.9, 0.3, 0, 0.5, 0]), [0, -0.9, 0, 0, 0, 0]));
});
test('SpaceMouse motion: signs, invert, switches, speed', () => {
  const m = toMotion([1, 0, 0, 0, 0, 0], { speed: 1 }, 0.1);
  assert(m.pan[0] < 0 && m.pan[1] === 0 && m.zoom === 0, 'push right: camera goes left');
  assert(toMotion([1, 0, 0, 0, 0, 0], { speed: 1, invert: [true, false, false, false, false, false] }, 0.1).pan[0] > 0, 'invert');
  assert(toMotion([0, 1, 0, 0, 0, 0], { speed: 1 }, 0.1).zoom > 0 && toMotion([0, 0, 1, 0, 0, 0], { speed: 1 }, 0.1).pan[1] > 0, 'pull = zoom in; push down = camera up');
  assert(toMotion([0, 0, 0, 1, 0, 0], { speed: 1 }, 0.1).rot[0] > 0, 'turn');
  assert(!toMotion([0, 0, 0, 1, 1, 1], { speed: 1, rotate: false }, 0.1).active && !toMotion([1, 1, 1, 0, 0, 0], { speed: 1, panzoom: false }, 0.1).active, 'switches');
  assert(!toMotion([0.03, 0, -0.05, 0, 0, 0.02], { speed: 1 }, 0.1).active, 'dead zone = idle');
  near(toMotion([1, 0, 0, 0, 0, 0], { speed: 2 }, 0.1).pan[0], 2 * m.pan[0], 1e-12, 'speed');
  const d = toMotion([0.5, 0.9, 0, 0, 0, 0], { speed: 1, dominant: true }, 0.1);
  assert(d.pan[0] === 0 && d.zoom > 0, 'dominant');
});

test('SpaceMouse: default speed is 20, speed 1 keeps the old rates', () => {
  assert(DEFAULTS.speed === 20);
  near(toMotion([0.5, 0, 0, 0, 0, 0], { speed: 1 }, 0.01).pan[0], toMotion([0.5, 0, 0, 0, 0, 0], { speed: 20 }, 0.01 / 20).pan[0], 1e-12);
});
test('SpaceMouse smoothing: frame-rate independent, decays to zero', () => {
  const t = [1, 0, -0.5, 0, 0.8, 0];
  let a = [0, 0, 0, 0, 0, 0], b = a;
  a = smoothAxes(smoothAxes(a, t, 0.016), t, 0.016);
  b = smoothAxes(b, t, 0.032);
  for (let i = 0; i < 6; i++) near(a[i], b[i], 1e-12, 'axis ' + i);
  assert(a[0] > 0.3 && a[0] < 1, 'rises');
  let f = [1, 0, -0.5, 0, 0.8, 0];
  for (let i = 0; i < 60; i++) f = smoothAxes(f, [0, 0, 0, 0, 0, 0], 0.016);
  assert(f.every((x) => x === 0), 'snaps to zero');
});
test('SpaceMouse: per-frame limits hold at speed 100 and dt 50 ms', () => {
  const m = toMotion([1, 1, 1, 1, 1, 1], { speed: 100 }, MAX_DT);
  assert(Math.abs(m.pan[0]) <= MAX_PAN + 1e-12 && Math.abs(m.pan[1]) <= MAX_PAN + 1e-12, 'pan');
  assert(Math.abs(m.zoom) <= MAX_ZOOM + 1e-12, 'zoom');
  assert(Math.hypot(...m.rot) <= MAX_ROT + 1e-9, 'rot');
  const w = toMotion([0, 0, 0, 1, 0, 0], { speed: 100 }, MAX_DT);
  near(w.rot[0], MAX_ROT, 1e-9, 'clamped to the limit, direction kept');
});
test('SpaceMouse settings: old default speed 1 becomes 20 once', () => {
  assert(migrateSettings({ speed: 1 }).speed === 20 && migrateSettings({ speed: 1 }).version === 2, 'old default');
  assert(migrateSettings({ speed: 3 }).speed === 3 && migrateSettings({ speed: 0.5 }).speed === 0.5, 'others stay');
  assert(migrateSettings({ speed: 1, version: 2 }).speed === 1, 'chosen after the change: stays');
  assert(migrateSettings({}).speed === undefined, 'nothing saved');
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

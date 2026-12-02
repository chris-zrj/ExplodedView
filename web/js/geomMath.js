// Pure geometry math. No three.js, no DOM. Vectors are [x, y, z] arrays.

/** @typedef {[number, number, number]} Vec3 */

/** @param {Vec3} a @param {Vec3} b */
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** @param {Vec3} a @param {number} s @returns {Vec3} */
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {Vec3} a */
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
/** @param {Vec3} a @returns {Vec3} */
export function normalize(a) {
  const l = length(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
}

/**
 * Eigen decomposition of a symmetric n x n matrix (cyclic Jacobi).
 * @param {number[][]} A symmetric matrix (not changed)
 * @returns {{values: number[], vectors: number[][]}} vectors[k] is the k-th eigenvector, sorted by value (largest first)
 */
export function jacobiEigen(A) {
  const n = A.length;
  const a = A.map((r) => r.slice());
  const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const idx = [...Array(n).keys()].sort((i, j) => a[j][j] - a[i][i]);
  return {
    values: idx.map((i) => a[i][i]),
    vectors: idx.map((i) => v.map((row) => row[i])),
  };
}

/**
 * Area-weighted covariance of a triangle mesh surface (exact for flat triangles).
 * Area weights make the result independent of the tessellation density.
 * @param {Float32Array|number[]} pos xyz triplets
 * @param {Uint32Array|number[]|null} index triangle indices (null = non-indexed)
 * @returns {{mean: Vec3, cov: number[][], area: number}}
 */
export function surfaceCovariance(pos, index) {
  const triCount = index ? index.length / 3 : pos.length / 9;
  let area = 0;
  const m = [0, 0, 0];
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const P = (i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
  for (let t = 0; t < triCount; t++) {
    const a = P(index ? index[3 * t] : 3 * t);
    const b = P(index ? index[3 * t + 1] : 3 * t + 1);
    const c = P(index ? index[3 * t + 2] : 3 * t + 2);
    const A = 0.5 * length(cross(sub(b, a), sub(c, a)));
    if (!(A > 0)) continue;
    const g = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    area += A;
    for (let i = 0; i < 3; i++) {
      m[i] += A * g[i];
      for (let j = 0; j < 3; j++) {
        // integral of x_i x_j over the triangle
        S[i][j] += (A / 12) * (9 * g[i] * g[j] + a[i] * a[j] + b[i] * b[j] + c[i] * c[j]);
      }
    }
  }
  if (area <= 0) {
    // No area (bad mesh): use plain vertex covariance.
    return vertexCovariance(pos);
  }
  const mean = /** @type {Vec3} */ (m.map((x) => x / area));
  const cov = S.map((row, i) => row.map((x, j) => x / area - mean[i] * mean[j]));
  return { mean, cov, area };
}

/** Plain covariance of vertex positions. @param {Float32Array|number[]} pos */
export function vertexCovariance(pos) {
  const n = pos.length / 3;
  const mean = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mean[k] += pos[3 * i + k] / n;
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const d = [pos[3 * i] - mean[0], pos[3 * i + 1] - mean[1], pos[3 * i + 2] - mean[2]];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[r][c] += (d[r] * d[c]) / Math.max(1, n);
  }
  return { mean: /** @type {Vec3} */ (mean), cov, area: 0 };
}

/**
 * Longest principal direction of a mesh.
 * @param {Float32Array|number[]} pos @param {Uint32Array|number[]|null} index
 * @returns {Vec3}
 */
export function principalDirection(pos, index) {
  const { cov } = surfaceCovariance(pos, index);
  const { values, vectors } = jacobiEigen(cov);
  // Disk-like part (washer, nut, flange): the two largest values are almost equal, so the
  // "longest" direction is not defined. Then use the symmetry axis (smallest direction).
  const [l1, l2, l3] = values;
  if (l1 > 0 && (l1 - l2) / l1 < 0.1 && l3 < 0.8 * l2) {
    return canonicalSign(normalize(/** @type {Vec3} */ (vectors[2])));
  }
  return canonicalSign(normalize(/** @type {Vec3} */ (vectors[0])));
}

/** Make the largest component positive, so the sign is stable. @param {Vec3} d @returns {Vec3} */
export function canonicalSign(d) {
  let k = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(d[i]) > Math.abs(d[k]) + 1e-9) k = i;
  return d[k] < 0 ? [-d[0], -d[1], -d[2]] : d;
}

/**
 * Snap a direction to the nearest global axis when the angle is small.
 * @param {Vec3} d unit direction @param {number} maxDeg
 * @returns {{dir: Vec3, snapped: string|null}} snapped = 'x' | 'y' | 'z' | null
 */
export function snapToGlobalAxis(d, maxDeg = 5) {
  const names = ['x', 'y', 'z'];
  let k = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(d[i]) > Math.abs(d[k])) k = i;
  const angle = (Math.acos(Math.min(1, Math.abs(d[k]))) * 180) / Math.PI;
  if (angle < maxDeg) {
    const out = /** @type {Vec3} */ ([0, 0, 0]);
    out[k] = d[k] < 0 ? -1 : 1;
    return { dir: canonicalSign(out), snapped: names[k] };
  }
  return { dir: d, snapped: null };
}

/**
 * Best rotation q (quaternion [w,x,y,z]) and translation t so that R*a_i + t = b_i.
 * Horn's closed-form method. Points match by index.
 * @param {Float32Array|number[]} A source xyz @param {Float32Array|number[]} B target xyz
 * @param {number} tol max allowed point error
 * @returns {{q: number[], t: Vec3}|null} null if the sets do not match
 */
export function rigidMatch(A, B, tol) {
  if (A.length !== B.length || A.length < 9) return null;
  const n = A.length / 3;
  const ca = [0, 0, 0], cb = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { ca[k] += A[3 * i + k] / n; cb[k] += B[3 * i + k] / n; }
  let Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0;
  for (let i = 0; i < n; i++) {
    const ax = A[3 * i] - ca[0], ay = A[3 * i + 1] - ca[1], az = A[3 * i + 2] - ca[2];
    const bx = B[3 * i] - cb[0], by = B[3 * i + 1] - cb[1], bz = B[3 * i + 2] - cb[2];
    Sxx += ax * bx; Sxy += ax * by; Sxz += ax * bz;
    Syx += ay * bx; Syy += ay * by; Syz += ay * bz;
    Szx += az * bx; Szy += az * by; Szz += az * bz;
  }
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
  ];
  const q = normalize4(jacobiEigen(N).vectors[0]);
  const R = quatToMat3(q);
  const t = /** @type {Vec3} */ (sub(cb, mat3MulVec(R, /** @type {Vec3} */ (ca))));
  // Check every point.
  const tol2 = tol * tol;
  for (let i = 0; i < n; i++) {
    const p = mat3MulVec(R, [A[3 * i], A[3 * i + 1], A[3 * i + 2]]);
    const dx = p[0] + t[0] - B[3 * i], dy = p[1] + t[1] - B[3 * i + 1], dz = p[2] + t[2] - B[3 * i + 2];
    if (dx * dx + dy * dy + dz * dz > tol2) return null;
  }
  return { q, t };
}

/** @param {number[]} q */
function normalize4(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const r = q.map((x) => x / l);
  return r[0] < 0 ? r.map((x) => -x) : r;
}

/** Quaternion [w,x,y,z] to a row-major 3x3 matrix. @param {number[]} q */
export function quatToMat3(q) {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

/** @param {number[][]} M @param {Vec3} v @returns {Vec3} */
export function mat3MulVec(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ];
}

/**
 * Closest point between an axis line and a ray (the axis-drag math).
 * Line: L(s) = lineOrigin + s * lineDir. Ray: R(t) = rayOrigin + t * rayDir, t >= 0.
 * @param {Vec3} lineOrigin @param {Vec3} lineDir @param {Vec3} rayOrigin @param {Vec3} rayDir
 * @returns {number|null} s of the closest point on the line, or null if the ray is (almost) parallel
 *   to the line or the closest point is behind the ray origin
 */
export function closestLineParamToRay(lineOrigin, lineDir, rayOrigin, rayDir) {
  const w0 = sub(lineOrigin, rayOrigin);
  const a = dot(lineDir, lineDir);
  const b = dot(lineDir, rayDir);
  const c = dot(rayDir, rayDir);
  const d = dot(lineDir, w0);
  const e = dot(rayDir, w0);
  const denom = a * c - b * b;
  // Parallel test: sin^2 of the angle below about 1e-6 (0.06 degrees).
  if (denom <= 1e-6 * a * c) return null;
  const s = (b * e - c * d) / denom;
  const t = (a * e - b * d) / denom;
  if (t < 0) return null;
  return s;
}

/**
 * Classify a face from its unit normals: flat or round.
 * Flat: all normals parallel -> axis = the normal.
 * Round (cylinder/cone): normals lie in a plane -> axis = smallest principal direction of the normals.
 * @param {Vec3[]} normals
 * @returns {{kind: 'flat'|'round'|'other', dir: Vec3}}
 */
export function faceAxisFromNormals(normals) {
  if (!normals.length) return { kind: 'other', dir: [0, 0, 1] };
  let mean = [0, 0, 0];
  for (const n of normals) mean = add(mean, n);
  const meanLen = length(mean) / normals.length;
  if (meanLen > 0.9995) return { kind: 'flat', dir: normalize(/** @type {Vec3} */ (mean)) };
  // Second moment of normals (not centered).
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const n of normals) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += n[i] * n[j] / normals.length;
  const { values, vectors } = jacobiEigen(S);
  // Round: one eigenvalue is near zero (normals have no part along the axis).
  if (values[2] < 0.02) return { kind: 'round', dir: canonicalSign(normalize(/** @type {Vec3} */ (vectors[2]))) };
  return { kind: 'other', dir: canonicalSign(normalize(/** @type {Vec3} */ (vectors[2]))) };
}

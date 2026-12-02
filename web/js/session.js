// Session save/load as JSON. Parts match by tree path, then by name.
import { clone, defaultGlobals } from './partModel.js';

// Version 2: explode distance/step, plane 'at', traces type, hatch, view frame.
// Rules: unknown keys are ignored, missing keys get defaults (older and newer files both load).
export const SESSION_VERSION = 2;

/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('./partModel.js').Change} Change */

/**
 * Make the session object.
 * @param {AssemblyModel} model
 * @param {{camera?: any, bookmarks?: any[]}} [view]
 */
export function serializeSession(model, view = {}) {
  const globals = clone(model.globals);
  // Also write the old plane position (0..1), so version 1 readers place the planes right.
  for (const [i, pl] of globals.section.planes.entries()) {
    const k = { x: 0, y: 1, z: 2 }[pl.axis] ?? i;
    pl.pos = (model.planeAt(k, pl) - (model.center[k] - model.radius)) / (2 * model.radius);
  }
  return {
    app: 'step-explode-viewer',
    version: SESSION_VERSION,
    model: model.fileName,
    units: model.units,
    partCount: model.parts.length,
    globals,
    groups: [...model.groups.values()].map(clone),
    parts: model.parts.map((p) => ({
      treePath: p.treePath,
      srcName: p.srcName,
      name: p.name,
      axis: clone(p.axis),
      offset: p.offset,
      color: p.color,
      opacity: p.opacity,
      visible: p.visible,
      group: p.group,
      explodeDir: p.explodeDir,
      explodeDist: p.explodeDist ?? null,
      explodeStep: p.explodeStep || 0,
      label: clone(p.label),
      cut: p.cut,
      trace: p.trace,
      hatch: clone(p.hatch),
    })),
    camera: view.camera ? clone(view.camera) : null,
    bookmarks: view.bookmarks ? clone(view.bookmarks) : [],
  };
}

const PART_KEYS = ['name', 'axis', 'offset', 'color', 'opacity', 'visible', 'group', 'explodeDir', 'explodeDist', 'explodeStep', 'label', 'cut', 'trace', 'hatch'];

/**
 * Turn a session object into model changes. Does not change the model.
 * @param {AssemblyModel} model
 * @param {any} json
 * @returns {{changes: Change[], matched: number, missing: string[], camera: any, bookmarks: any[], newer: boolean}}
 */
export function sessionToChanges(model, json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.parts)) {
    throw new Error('Not a session file.');
  }
  /** @type {Change[]} */
  const changes = [];
  // Remove current groups, then add the saved ones.
  for (const id of model.groups.keys()) changes.push({ kind: 'groupObj', id, key: '*', value: null });
  for (const g of json.groups || []) {
    if (g && g.id) changes.push({ kind: 'groupObj', id: g.id, key: '*', value: g });
  }
  // Settings: unknown keys are ignored; missing sub-keys (older files) get the defaults.
  const g = json.globals || {};
  const def = defaultGlobals();
  for (const k of Object.keys(def)) {
    if (!(k in g)) continue;
    const v = def[k] && typeof def[k] === 'object' && !Array.isArray(def[k]) ? { ...def[k], ...g[k] } : g[k];
    changes.push({ kind: 'global', id: '', key: k, value: v });
  }

  // Match: exact tree path first, then the n-th part with the same source name.
  const byPath = new Map(model.parts.map((p) => [p.treePath, p]));
  const byName = new Map();
  for (const p of model.parts) {
    const l = byName.get(p.srcName) || [];
    l.push(p);
    byName.set(p.srcName, l);
  }
  const used = new Set();
  const missing = [];
  let matched = 0;
  const pending = [];
  for (const s of json.parts) {
    const p = byPath.get(s.treePath);
    if (p && !used.has(p.id)) { used.add(p.id); pending.push([p, s]); } else pending.push([null, s]);
  }
  for (const pair of pending) {
    if (pair[0]) continue;
    const s = pair[1];
    const cand = (byName.get(s.srcName) || byName.get(s.name) || []).find((p) => !used.has(p.id));
    if (cand) { used.add(cand.id); pair[0] = cand; } else missing.push(s.name || s.treePath);
  }
  for (const [p, s] of pending) {
    if (!p) continue;
    matched++;
    for (const k of PART_KEYS) if (k in s) changes.push({ kind: 'part', id: p.id, key: k, value: s[k] });
  }
  return { changes, matched, missing, camera: json.camera || null, bookmarks: json.bookmarks || [],
    newer: Number(json.version) > SESSION_VERSION };
}

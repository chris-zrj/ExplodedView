// Session save/load as JSON. Parts match by tree path, then by name.
import { clone, defaultGlobals, defaultLabel, DEFAULT_PART_COLOR } from './partModel.js';
import { newCallout, styleFromBox, calloutNum } from './callouts.js';
import { normalizeBom } from './bom.js';

// Version 2: explode distance/step, plane 'at', traces type, hatch, view frame.
// Version 3: callouts (globals.callouts) replace part labels (part.label, globals.labels.mode) and notes (globals.notes).
//   Version 3 files also write the old fields, so a version 2 app still shows most labels.
//   Version 3: colors are one scheme (globals.colorScheme) plus overrides (part color, group color).
//   Version 3 files also write the old globals.colorMode and group.paint, so a version 2 app shows the same colors.
//   globals.bom (BOM overrides and table): missing = automatic, table hidden.
// Rules: unknown keys are ignored, missing keys get defaults (older and newer files both load).
export const SESSION_VERSION = 3;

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
  const old = oldLabelFields(model);
  globals.labels.mode = globals.labels.show === false ? 'off' : 'marked';
  globals.notes = old.notes;
  globals.colorMode = oldColorMode(globals.colorScheme);
  return {
    app: 'step-explode-viewer',
    version: SESSION_VERSION,
    model: model.fileName,
    units: model.units,
    partCount: model.parts.length,
    globals,
    groups: [...model.groups.values()].map(oldGroupFields),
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
      label: old.labels.get(p.id) || defaultLabel(),
      cut: p.cut,
      trace: p.trace,
      hatch: clone(p.hatch),
    })),
    camera: view.camera ? clone(view.camera) : null,
    bookmarks: view.bookmarks ? clone(view.bookmarks) : [],
  };
}

/** Version 2 color mode for a scheme (written for old readers). @param {string} scheme */
export function oldColorMode(scheme) {
  return scheme === 'distinct' ? 'part' : scheme || 'step';
}

/** Scheme for a version 1/2 color mode. 'By part' is Distinct; 'By group' is STEP plus group overrides. @param {string} mode */
export function schemeFromMode(mode) {
  return mode === 'part' ? 'distinct' : mode === 'axis' || mode === 'single' ? mode : 'step';
}

/**
 * A group for the session: version 2 readers need a color string and the paint flag (paint = has a color override).
 * @param {import('./partModel.js').Group} g
 */
function oldGroupFields(g) {
  const o = /** @type {any} */ (clone(g));
  o.paint = !!g.color;
  o.color = g.color || DEFAULT_PART_COLOR;
  return o;
}

/**
 * The group color override from a saved group.
 * Version 3 (with a colorScheme): the paint flag tells if the color is an override.
 * Version 1/2: a painted group kept its color in every mode; in the "By group" mode every group did.
 * @param {any} grp saved group @param {any} g saved globals
 * @returns {string|null}
 */
export function groupColorFrom(grp, g) {
  const color = typeof grp.color === 'string' ? grp.color : null;
  if ('colorScheme' in g) return !('paint' in grp) || grp.paint ? color : null;
  return grp.paint || g.colorMode === 'group' ? color : null;
}

const PART_KEYS = ['name', 'axis', 'offset', 'color', 'opacity', 'visible', 'group', 'explodeDir', 'explodeDist', 'explodeStep', 'cut', 'trace', 'hatch'];

/**
 * Version 2 fields for old readers: part.label for single-target callouts (the first one of a part),
 * and notes for the other callouts that have a free place.
 * @param {AssemblyModel} model
 */
function oldLabelFields(model) {
  /** @type {Map<string, any>} */
  const labels = new Map();
  const notes = [];
  for (const c of model.globals.callouts || []) {
    const t = c.targets[0];
    if (c.targets.length === 1 && !labels.has(t.part) && !c.free) {
      const text = c.text === null || c.text === undefined ? null : model.calloutText(c);
      labels.set(t.part, { text, show: c.show !== false, dx: c.off ? c.off[0] : null, dy: c.off ? c.off[1] : null,
        anchor: t.anchor ? [...t.anchor] : null, size: c.size ?? null });
    } else if (c.free) {
      notes.push({ id: c.id, text: model.calloutText(c), parts: c.targets.map((x) => x.part), pos: [...c.free], show: c.show !== false });
    }
  }
  return { labels, notes };
}

/**
 * Callouts from a version 1 or 2 session: part labels (by the label mode) and notes.
 * mode 'marked': parts with show = true. 'all': visible parts with show != false. 'off': none shown.
 * Parts with their own text, place, anchor or size always get a callout (hidden if the mode did not show it).
 * @param {any} g saved globals @param {[any, any][]} pairs [model part, saved part] (model part null = not found)
 * @param {(oldId: string) => string|null} mapId old part id to the new part id
 * @returns {import('./callouts.js').Callout[]}
 */
export function migrateLabels(g, pairs, mapId) {
  const L = g.labels || {};
  const mode = L.mode || 'off';
  const style = styleFromBox(L.box);
  const out = [];
  let n = 0;
  for (const [p, s] of pairs) {
    if (!p) continue;
    const lb = { ...defaultLabel(), ...(s.label || {}) };
    const custom = lb.text !== null || lb.dx !== null || lb.dy !== null || lb.anchor !== null || lb.size !== null;
    let show = false, make = custom;
    if (mode === 'marked') { show = lb.show === true; make = make || show; }
    else if (mode === 'all') { show = lb.show !== false; make = make || (show && s.visible !== false); }
    else make = make || lb.show === true;
    if (!make) continue;
    out.push(newCallout('c' + ++n, [p.id], {
      text: lb.text, style, show,
      off: lb.dx !== null && lb.dy !== null ? [lb.dx, lb.dy] : null,
      size: lb.size, targets: [{ part: p.id, anchor: lb.anchor ? [...lb.anchor] : null }],
    }));
  }
  // Notes: leaders went to the part label anchors.
  const anchorOf = new Map(pairs.filter((x) => x[0]).map(([p, s]) => [p.id, s.label && s.label.anchor ? [...s.label.anchor] : null]));
  for (const note of Array.isArray(g.notes) ? g.notes : []) {
    if (!note) continue;
    const ids = (note.parts || []).map(mapId).filter(Boolean);
    const pos = Array.isArray(note.pos) ? [...note.pos] : [0.5, 0.12];
    out.push(newCallout('c' + ++n, [], {
      text: String(note.text ?? ''), style, show: note.show !== false, free: pos,
      targets: ids.map((id) => ({ part: id, anchor: anchorOf.get(id) ?? null })),
    }));
  }
  return out;
}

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
  const g = json.globals || {};
  for (const grp of json.groups || []) {
    if (!grp || !grp.id) continue;
    const value = { ...grp, color: groupColorFrom(grp, g) };
    delete value.paint; // version 2 field (written for old readers only)
    changes.push({ kind: 'groupObj', id: grp.id, key: '*', value });
  }
  // Settings: unknown keys are ignored; missing sub-keys (older files) get the defaults.
  const def = defaultGlobals();
  for (const k of Object.keys(def)) {
    if (k === 'bom') { changes.push({ kind: 'global', id: '', key: k, value: normalizeBom(g.bom) }); continue; }
    if (!(k in g) || k === 'callouts') continue;
    const v = def[k] && typeof def[k] === 'object' && !Array.isArray(def[k]) ? { ...def[k], ...g[k] } : g[k];
    if (k === 'labels') {
      delete v.mode; // version 2 field (written for old readers only)
      v.box = styleFromBox(v.box);
    }
    changes.push({ kind: 'global', id: '', key: k, value: v });
  }
  if (!('colorScheme' in g)) {
    // Version 1/2: colorMode to the scheme. "Same name, same color" was off by default then.
    changes.push({ kind: 'global', id: '', key: 'colorScheme', value: schemeFromMode(g.colorMode) });
    if (!('colorSameName' in g)) changes.push({ kind: 'global', id: '', key: 'colorSameName', value: false });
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
  // Callouts point to part ids. Saved part i had the id 'p' + i.
  const idMap = new Map(pending.map(([p], i) => ['p' + i, p ? p.id : null]));
  const mapId = (/** @type {string} */ id) => idMap.get(id) ?? null;
  /** @type {any[]} */
  let callouts;
  if (Array.isArray(g.callouts)) {
    callouts = g.callouts.filter((c) => c && c.id).map((c) => ({
      ...newCallout(c.id, []), ...clone(c),
      targets: (c.targets || []).map((t) => ({ part: mapId(t.part), anchor: t.anchor ?? null })).filter((t) => t.part),
    })).map((c) => (c.targets.length || c.free ? c : { ...c, free: [0.5, 0.12] })) // all parts gone: a free text box
      .sort((a, b) => calloutNum(a.id) - calloutNum(b.id));
  } else {
    callouts = migrateLabels(g, pending, mapId);
  }
  changes.push({ kind: 'global', id: '', key: 'callouts', value: callouts });
  return { changes, matched, missing, camera: json.camera || null, bookmarks: json.bookmarks || [],
    newer: Number(json.version) > SESSION_VERSION };
}

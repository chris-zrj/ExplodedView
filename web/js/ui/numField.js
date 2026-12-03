// Number field: [-] [input] [+] [unit]. Math and units in the input (see ../expr.js).
// Shift = x10, Alt = x0.1, hold the button to repeat. All repeats are one undo step (preview, then one commit).
import { h, fmt } from './dom.js';
import { parseExpr, mmPerUnit } from '../expr.js';

/** Default step per kind. 'length' uses the global nudge step. */
const KIND_STEP = { angle: 15, percent: 5, int: 1, px: 0.5, ratio: 0.1, dpi: 10 };
const KIND_UNIT = { angle: '°', percent: '%', px: 'px' };
/** Digits shown after the point (display only; the value keeps its full precision). Length: the 0.1 mm grid. */
const KIND_DIGITS = { angle: 2, percent: 1, int: 0, px: 2, ratio: 3, dpi: 0 };
export const NUDGE_CHOICES = [1, 5, 10, 25, 50, 100];

let nudgeMm = 10;
let modelUnit = 'mm';
try {
  const v = Number(localStorage.getItem('sev.nudge'));
  if (NUDGE_CHOICES.includes(v)) nudgeMm = v;
} catch { /* storage off */ }

/** Global nudge step in mm. */
export const getNudgeMm = () => nudgeMm;
/** @param {number} mm */
export function setNudgeMm(mm) {
  if (!(mm > 0)) return;
  nudgeMm = mm;
  try { localStorage.setItem('sev.nudge', String(mm)); } catch { /* storage off */ }
}
/** Length unit of the open model (label such as 'mm', 'in'). @param {string} [label] */
export function setLengthUnit(label) { modelUnit = (label || 'mm').split(/\s+/)[0]; }
export const getLengthUnit = () => modelUnit;
/** Nudge step in model units. */
export const nudgeInModelUnits = () => nudgeMm / mmPerUnit(modelUnit);

/**
 * @typedef {object} NumFieldOpts
 * @property {number|null} [value] null = empty (needs allowEmpty)
 * @property {'length'|'angle'|'percent'|'int'|'px'|'ratio'|'dpi'} [kind]
 * @property {number} [min] @property {number} [max]
 * @property {number|(() => number)} [step] overrides the kind step
 * @property {string} [unit] overrides the unit text
 * @property {string} [placeholder] @property {string} [title]
 * @property {number} [digits] digits after the point in the display (default: length 0.1 mm grid, others by kind)
 * @property {boolean} [mixed] the selected items differ: empty field with the placeholder "—" (typing sets all)
 * @property {boolean} [allowEmpty] empty input commits null
 * @property {(v: number|null) => void} [onPreview] while the button repeats
 * @property {(v: number|null) => void} [onCommit]
 * @property {(d: number) => void} [onPreviewDelta] mixed field: [-]/[+] step each item by d from its own value (needs mixed)
 * @property {(d: number) => void} [onCommitDelta]
 * @property {() => void} [onCancel] go back after a preview
 */

/**
 * @param {NumFieldOpts} o
 * @returns {HTMLElement & {setValue: (v: number|null) => void, input: HTMLInputElement}}
 */
export function numField(o) {
  const kind = o.kind || 'length';
  const isLen = kind === 'length';
  const stepOf = () => (typeof o.step === 'function' ? o.step() : o.step ?? (isLen ? nudgeInModelUnits() : KIND_STEP[kind] ?? 1));
  const unitText = o.unit ?? (isLen ? modelUnit : KIND_UNIT[kind] ?? '');
  const unitOpt = isLen ? { unit: modelUnit } : {};
  const baseTitle = o.title ?? (isLen ? 'Number or expression. Units: mm cm m in ft. Example: 25.4*2' : 'Number or expression. Example: 2*(3+4)');
  /** @type {number|null} */ let cur = o.value ?? null;
  const digits = () => o.digits ?? (isLen ? Math.max(0, Math.ceil(-Math.log10(0.1 / mmPerUnit(modelUnit)) - 1e-9)) : KIND_DIGITS[kind] ?? 3);
  const show = (v) => (v === null || v === undefined ? '' : fmt(v, digits()));
  const input = /** @type {HTMLInputElement} */ (h('input', { type: 'text', inputMode: 'decimal', spellcheck: false, autocomplete: 'off',
    value: show(cur), placeholder: o.mixed ? '—' : o.placeholder ?? '', title: baseTitle }));
  input.defaultValue = input.value;
  const clamp = (v) => Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v));
  const round = (v) => Number(v.toPrecision(10));
  const sync = () => { input.value = show(cur); input.defaultValue = input.value; input.classList.remove('invalid'); input.title = baseTitle; };

  let previewing = false;
  /** Apply a typed value. @param {number|null} v */
  const commit = (v) => {
    const changed = v !== cur;
    cur = v;
    sync();
    if (changed) o.onCommit?.(v);
  };

  /** Read the text. Returns undefined if invalid. @returns {number|null|undefined} */
  const read = () => {
    const t = input.value.trim();
    if (t === '') return o.allowEmpty ? null : undefined;
    const r = parseExpr(t, unitOpt);
    return r.ok ? clamp(round(r.value)) : undefined;
  };
  const mark = () => {
    const t = input.value.trim();
    const r = t ? parseExpr(t, unitOpt) : { ok: !!o.allowEmpty, error: 'Empty' };
    input.classList.toggle('invalid', !r.ok);
    input.title = r.ok ? baseTitle : /** @type {any} */ (r).error;
    return r.ok;
  };
  input.addEventListener('input', mark);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // no app hotkeys while you type
    if (e.key === 'Enter') {
      if (!mark()) return; // red outline, value kept
      commit(/** @type {number|null} */ (read()));
    } else if (e.key === 'Escape') {
      sync();
      input.blur();
    }
  });
  input.addEventListener('blur', () => {
    if (input.value === input.defaultValue) return;
    const v = read();
    if (v === undefined) { sync(); return; } // invalid: keep the old value
    commit(v);
  });

  // ---- buttons
  let startCur = cur;
  let deltaAcc = 0;
  /** Mixed field with delta handlers and nothing typed: the buttons step each item from its own value. */
  const deltaMode = () => !!o.mixed && cur === null && !!o.onPreviewDelta && input.value === input.defaultValue;
  let inDelta = false;
  /** @param {number} dir @param {MouseEvent|PointerEvent} e */
  const nudge = (dir, e) => {
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    if (deltaMode()) {
      inDelta = true;
      deltaAcc = round(deltaAcc + dir * stepOf() * mult);
      previewing = true;
      o.onPreviewDelta?.(deltaAcc);
      return;
    }
    inDelta = false;
    const typed = input.value !== input.defaultValue ? read() : cur;
    const from = typed ?? 0;
    cur = clamp(round(from + dir * stepOf() * mult));
    sync();
    previewing = true;
    o.onPreview?.(cur);
  };
  const mkBtn = (dir, text, title) => {
    const b = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'nf-btn', tabindex: -1, title, 'aria-label': title }, text));
    /** @type {any} */ let t1 = null, t2 = null;
    const stop = () => {
      clearTimeout(t1); clearInterval(t2); t1 = t2 = null;
      if (!previewing) return;
      previewing = false;
      if (inDelta) { if (deltaAcc !== 0) o.onCommitDelta?.(deltaAcc); else o.onCancel?.(); } else if (cur !== startCur) o.onCommit?.(cur); else o.onCancel?.();
    };
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { b.setPointerCapture(e.pointerId); } catch { /* no capture */ }
      startCur = cur; deltaAcc = 0;
      nudge(dir, e);
      t1 = setTimeout(() => { t2 = setInterval(() => nudge(dir, e), 80); }, 400);
    });
    b.addEventListener('pointerup', stop);
    b.addEventListener('pointercancel', stop);
    b.addEventListener('lostpointercapture', stop);
    // Keyboard (Enter or Space on the button): one step, one undo step.
    b.addEventListener('click', (e) => { if (e.detail === 0) { startCur = cur; deltaAcc = 0; nudge(dir, e); stop(); } });
    return b;
  };
  const el = /** @type {any} */ (h('span', { class: 'numfield' },
    mkBtn(-1, '−', 'Smaller. Shift = x10, Alt = x0.1'), input, mkBtn(1, '+', 'Larger. Shift = x10, Alt = x0.1'),
    unitText ? h('span', { class: 'nf-unit' }, unitText) : null));
  el.input = input;
  /** Set the value from outside (no callbacks). Not while you type in it. */
  el.setValue = (v) => { if (document.activeElement === input) return; cur = v; sync(); };
  return el;
}

/**
 * Number field wired to an undoable live edit: preview while the button repeats, one command at the end.
 * @param {import('../main.js').App} app
 * @param {string} label undo label
 * @param {(v: number|null) => any[]} make changes for a value
 * @param {NumFieldOpts} o
 * @param {(d: number) => any[]} [makeDelta] mixed fields: changes that step each item by d from its own value
 */
export function liveNum(app, label, make, o, makeDelta) {
  const le = app.liveEdit(label);
  return numField({ ...o, onPreview: (v) => le.preview(make(v)), onCommit: (v) => le.commit(make(v)), onCancel: le.cancel,
    ...(makeDelta ? { onPreviewDelta: (d) => le.preview(makeDelta(d)), onCommitDelta: (d) => le.commit(makeDelta(d)) } : {}) });
}

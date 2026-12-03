// Small DOM helpers.

/**
 * Make an element.
 * @param {string} tag
 * @param {Record<string, any>} [props] attributes; on* keys are listeners
 * @param {...(Node|string|null|undefined|false)} children
 * @returns {HTMLElement}
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') /** @type {any} */ (el)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** @param {string} id @returns {any} */
export const $ = (id) => document.getElementById(id);

/** A labelled row for the right panel. @param {string} label @param {...Node} ctl */
export function field(label, ...ctl) {
  return h('div', { class: 'field' }, h('label', {}, label), h('div', { class: 'ctl' }, ...ctl));
}

/** Marker for "the selected items differ" (see `common`). */
export const MIXED = Symbol('mixed');

/**
 * The value that all items share, or MIXED.
 * @template T @param {T[]} vals @returns {T|typeof MIXED}
 */
export function common(vals) {
  if (!vals.length) return MIXED;
  const a = vals[0];
  return vals.every((v) => v === a || (typeof v === 'number' && typeof a === 'number' && Math.abs(v - a) < 1e-9)) ? a : MIXED;
}

/**
 * Select with a hidden "—" entry that shows while the value is MIXED.
 * @param {[string, string][]} opts @param {string|typeof MIXED} value @param {Record<string, any>} [props]
 * @returns {HTMLSelectElement}
 */
export function mixedSelect(opts, value, props = {}) {
  return /** @type {HTMLSelectElement} */ (h('select', props,
    ...(value === MIXED ? [h('option', { value: '', selected: true, disabled: true, hidden: true }, '—')] : []),
    ...opts.map(([v, t]) => h('option', { value: v, selected: value === v }, t))));
}

/** Format a number for the UI. @param {number} v @param {number} [d] */
export function fmt(v, d = 3) {
  if (!isFinite(v)) return '0';
  return String(Number(v.toFixed(d)));
}

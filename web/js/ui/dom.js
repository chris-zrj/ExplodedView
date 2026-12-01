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

/** Format a number for the UI. @param {number} v @param {number} [d] */
export function fmt(v, d = 3) {
  if (!isFinite(v)) return '0';
  return String(Number(v.toFixed(d)));
}

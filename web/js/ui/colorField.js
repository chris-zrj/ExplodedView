// Color control: a swatch (system picker) plus a hex text field (#RRGGBB, RRGGBB or #RGB).
import { h } from './dom.js';

/** Normal form "#rrggbb" or null if the text is not a color. @param {string} t */
export function parseHex(t) {
  let s = String(t || '').trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/.test(s) ? '#' + s : null;
}

/**
 * @param {string} value start color
 * @param {{preview?: (hex: string) => void, commit: (hex: string) => void, title?: string}} cb
 *   preview: while the system picker is open. commit: final value.
 * @returns {HTMLElement & {setValue(v: string): void}}
 */
export function colorField(value, cb) {
  const sw = /** @type {HTMLInputElement} */ (h('input', { type: 'color', value: parseHex(value) || '#000000', title: cb.title || 'Pick a color' }));
  const tx = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: (parseHex(value) || '#000000').toUpperCase(),
    maxlength: 7, spellcheck: false, title: 'Hex color, for example #FF8800' }));
  sw.addEventListener('input', () => { tx.value = sw.value.toUpperCase(); cb.preview?.(sw.value); });
  sw.addEventListener('change', () => { tx.value = sw.value.toUpperCase(); cb.commit(sw.value); });
  const apply = () => {
    const v = parseHex(tx.value);
    if (!v) { tx.classList.add('bad'); return; }
    tx.classList.remove('bad');
    tx.value = v.toUpperCase();
    if (v !== sw.value) { sw.value = v; cb.commit(v); }
  };
  tx.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') apply();
    if (e.key === 'Escape') { tx.value = sw.value.toUpperCase(); tx.classList.remove('bad'); }
  });
  tx.addEventListener('change', apply);
  const el = /** @type {any} */ (h('span', { class: 'color-field' }, sw, tx));
  el.setValue = (v) => { const x = parseHex(v); if (x) { sw.value = x; tx.value = x.toUpperCase(); tx.classList.remove('bad'); } };
  return el;
}

// Color control in the style of a classic Office color button:
// [swatch  #RRGGBB  v]  ->  drop-down with Automatic, a standard palette, recent colors, a hex box, More colors.
// Moving the pointer over a color shows it at once; a click keeps it; Esc or a click outside goes back.
import { h } from './dom.js';
import { DISTINCT } from '../colors.js';

/** Normal form "#rrggbb" or null if the text is not a color. @param {string} t */
export function parseHex(t) {
  let s = String(t || '').trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('');
  return /^[0-9a-f]{6}$/.test(s) ? '#' + s : null;
}

// 10 x 6 standard colors: grays, strong colors, metals, light and dark tints.
// Sections of the palette. Distinct colors first: they are easy to tell apart on parts.
const SECTIONS = [
  ['Distinct colors', DISTINCT],
  ['Metals', ['#8a9097', '#b4b9be', '#d0d3d6', '#c9a64a', '#b87333', '#8c6a32', '#d4af37', '#5f6b73', '#3b444b', '#9fb4c7']],
  ['Grays', ['#000000', '#262626', '#404040', '#595959', '#7f7f7f', '#a5a5a5', '#bfbfbf', '#d9d9d9', '#f2f2f2', '#ffffff']],
  ['Light and dark', ['#f4cccc', '#fce5cd', '#fff2cc', '#d9ead3', '#d0e0e3', '#cfe2f3', '#d9d2e9', '#ead1dc', '#e6e6e6', '#fafafa',
    '#990000', '#b45f06', '#bf9000', '#38761d', '#134f5c', '#0b5394', '#351c75', '#741b47', '#1a1a1a', '#333333']],
];
const METALS = { '#8a9097': 'Steel', '#b4b9be': 'Aluminum', '#d0d3d6': 'Chrome', '#c9a64a': 'Brass', '#b87333': 'Copper',
  '#8c6a32': 'Bronze', '#d4af37': 'Gold', '#5f6b73': 'Cast iron', '#3b444b': 'Black oxide', '#9fb4c7': 'Anodized blue' };

function recent() { try { return JSON.parse(localStorage.getItem('sev.recentColors') || '[]'); } catch { return []; } }
function addRecent(c) {
  try { localStorage.setItem('sev.recentColors', JSON.stringify([c, ...recent().filter((x) => x !== c)].slice(0, 10))); } catch { /* off */ }
}

/** @type {HTMLElement|null} */ let openPopup = null;

/**
 * @param {string} value start color
 * @param {{preview?: (hex: string) => void, commit: (hex: string) => void, cancel?: () => void, title?: string,
 *   auto?: {label?: string, text?: string, color: string, active: boolean, pick: () => void},
 *   distinct?: () => string, distinctPick?: () => void}} cb
 *   distinct: gives a color unlike the nearby parts (the "Auto distinct" choice).
 *   preview: shows a color for a moment. commit: final value. cancel: undo the preview.
 *   auto: an "Automatic" choice, the first row (for example: no part color, use the group or the scheme).
 *     text: the button text while it is active (default "Auto").
 *   The distinct choice is the second row.
 * @returns {HTMLElement & {setValue(v: string): void}}
 */
export function colorField(value, cb) {
  let cur = parseHex(value) || '#000000';
  const sw = h('span', { class: 'cf-swatch' });
  const tx = h('span', { class: 'cf-text num' });
  const btn = /** @type {HTMLButtonElement} */ (h('button', { class: 'cf-button', type: 'button', title: cb.title || 'Color' },
    sw, tx, h('span', { class: 'cf-arrow' }, '▾')));
  const show = (c, isAuto) => {
    sw.style.background = c;
    tx.textContent = isAuto ? cb.auto?.text || 'Auto' : c.toUpperCase();
  };
  show(cur, cb.auto && cb.auto.active);
  let previewing = false;
  const preview = (c) => { previewing = true; show(c, false); cb.preview?.(c); };
  const revert = () => {
    if (!previewing) return;
    previewing = false;
    show(cur, cb.auto && cb.auto.active);
    if (cb.cancel) cb.cancel(); else cb.preview?.(cur);
  };
  const commit = (c) => {
    previewing = false;
    cur = c;
    addRecent(c);
    show(c, false);
    close();
    cb.commit(c);
  };

  /** @type {HTMLElement|null} */ let pop = null;
  const close = () => {
    if (!pop) return;
    pop.remove();
    pop = null;
    openPopup = null;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', key, true);
  };
  const outside = (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) { revert(); close(); } };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); revert(); close(); btn.focus(); } };

  const cell = (c) => {
    const d = h('div', { class: 'cf-cell' + (c === cur ? ' on' : ''), title: (METALS[c] ? METALS[c] + ' ' : '') + c.toUpperCase(), style: { background: c } });
    d.addEventListener('mouseenter', () => preview(c));
    d.addEventListener('click', () => commit(c));
    return d;
  };

  const open = () => {
    if (openPopup) openPopup.dispatchEvent(new Event('close'));
    pop = h('div', { class: 'cf-pop window', role: 'dialog' });
    pop.addEventListener('close', () => { revert(); close(); });
    if (cb.auto) {
      const a = h('div', { class: 'cf-auto' + (cb.auto.active ? ' on' : '') },
        h('span', { class: 'cf-swatch', style: { background: cb.auto.color } }), cb.auto.label || 'Automatic');
      a.addEventListener('mouseenter', () => preview(cb.auto?.color || cur));
      a.addEventListener('click', () => {
        revert(); // end the hover preview first (no undo step), then apply Automatic as one step
        cur = cb.auto?.color || cur;
        show(cur, true);
        close();
        cb.auto?.pick();
      });
      pop.append(a);
    }
    if (cb.distinct) {
      const dc = cb.distinct();
      const a = h('div', { class: 'cf-auto cf-distinct', title: 'A color that is different from the parts near this one' },
        h('span', { class: 'cf-swatch', style: { background: dc } }), 'Auto: distinct from nearby parts');
      a.addEventListener('mouseenter', () => preview(dc));
      a.addEventListener('click', () => {
        if (cb.distinctPick) { revert(); close(); cb.distinctPick(); } else commit(dc);
      });
      pop.append(a);
    }
    for (const [title, colors] of SECTIONS) {
      pop.append(h('div', { class: 'cf-head' }, title));
      const grid = h('div', { class: 'cf-grid' }, ...colors.map(cell));
      grid.addEventListener('mouseleave', revert);
      pop.append(grid);
    }
    const rc = recent();
    if (rc.length) {
      pop.append(h('div', { class: 'cf-head' }, 'Recent colors'));
      const rg = h('div', { class: 'cf-grid' }, ...rc.map(cell));
      rg.addEventListener('mouseleave', revert);
      pop.append(rg);
    }
    // Hex box: type, see it at once, Enter or OK to keep.
    const hex = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: cur.toUpperCase(), maxlength: 7, spellcheck: false, class: 'num' }));
    hex.addEventListener('input', () => { const v = parseHex(hex.value); hex.classList.toggle('bad', !v); if (v) preview(v); });
    hex.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { const v = parseHex(hex.value); if (v) commit(v); }
      if (e.key === 'Escape') { revert(); close(); btn.focus(); }
    });
    const ok = h('button', { type: 'button', onclick: () => { const v = parseHex(hex.value); if (v) commit(v); else hex.classList.add('bad'); } }, 'OK');
    pop.append(h('div', { class: 'cf-hex' }, h('label', {}, 'Hex'), hex, ok));
    // System picker for any other color.
    const native = /** @type {HTMLInputElement} */ (h('input', { type: 'color', value: cur, class: 'cf-native' }));
    native.addEventListener('input', () => preview(native.value));
    native.addEventListener('change', () => commit(native.value));
    pop.append(h('div', { class: 'cf-more' }, h('button', { type: 'button', onclick: () => native.click() }, 'More colors…'), native));

    document.body.append(pop);
    const r = btn.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    pop.style.left = Math.max(2, Math.min(window.innerWidth - pw - 2, r.left)) + 'px';
    pop.style.top = (r.bottom + ph + 2 < window.innerHeight ? r.bottom + 1 : Math.max(2, r.top - ph - 1)) + 'px';
    openPopup = pop;
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', key, true);
    hex.focus();
    hex.select();
  };
  btn.addEventListener('click', () => (pop ? (revert(), close()) : open()));

  const el = /** @type {any} */ (h('span', { class: 'color-field' }, btn));
  el.setValue = (v) => { const x = parseHex(v); if (x) { cur = x; show(x, false); } };
  return el;
}

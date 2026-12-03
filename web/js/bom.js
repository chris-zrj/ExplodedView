// BOM (parts list): pure functions, no DOM. Parts are grouped by source name (part.srcName) into items.
// The user can override the item number, part number, description and quantity of each item.
// Settings live in globals.bom and change as one undoable 'global' change (key 'bom').

/**
 * BOM settings (globals.bom). An empty over = everything automatic.
 * over: per source name {no, pn, desc, qty}; a missing key = automatic.
 * show: table in the view. pos: top-left corner as a fraction of the view [fx, fy] (null = bottom right).
 * cols: shown columns. title: text above the table (empty = none). visibleOnly: qty counts visible parts only.
 * @typedef {{over: Record<string, {no?: number|string, pn?: string, desc?: string, qty?: number|string}>,
 *   show: boolean, pos: number[]|null, cols: string[], title: string, visibleOnly: boolean}} BomSettings
 */

/**
 * One BOM item (a row of the table). auto = the automatic values, over = the user's own values.
 * @typedef {{src: string, ids: string[], no: number|string, pn: string, desc: string, qty: number|string,
 *   auto: {no: number, pn: string, desc: string, qty: number}, over: Record<string, any>}} BomItem
 */

export const BOM_COLS = [['no', 'ITEM NO.'], ['pn', 'PART NUMBER'], ['desc', 'DESCRIPTION'], ['qty', 'QTY']];
export const BOM_KEYS = BOM_COLS.map((c) => c[0]);

/** @returns {BomSettings} */
export const defaultBom = () => ({ over: {}, show: false, pos: null, cols: [...BOM_KEYS], title: '', visibleOnly: false });

/** Bring loaded or partial settings to the full shape (missing keys get defaults). @param {any} b @returns {BomSettings} */
export function normalizeBom(b) {
  const d = defaultBom();
  if (!b || typeof b !== 'object') return d;
  const cols = Array.isArray(b.cols) ? BOM_KEYS.filter((k) => b.cols.includes(k)) : d.cols;
  return {
    over: b.over && typeof b.over === 'object' ? JSON.parse(JSON.stringify(b.over)) : {},
    show: !!b.show, pos: Array.isArray(b.pos) && b.pos.length === 2 ? [Number(b.pos[0]), Number(b.pos[1])] : null,
    cols: cols.length ? cols : d.cols, title: typeof b.title === 'string' ? b.title : '', visibleOnly: !!b.visibleOnly,
  };
}

/** Number if the text is a plain number, else the text. @param {any} v */
export function numOrText(v) {
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
}

/**
 * The BOM items, sorted by item number (numbers first; ties and text keep the tree order).
 * @param {{id: string, srcName: string, visible: boolean}[]} parts in tree order
 * @param {BomSettings|null|undefined} bom
 * @returns {BomItem[]}
 */
export function bomItems(parts, bom) {
  const b = bom || defaultBom();
  /** @type {Map<string, {ids: string[], vis: number}>} */
  const groups = new Map();
  for (const p of parts) {
    const g = groups.get(p.srcName) || { ids: [], vis: 0 };
    g.ids.push(p.id);
    if (p.visible) g.vis++;
    groups.set(p.srcName, g);
  }
  /** @type {BomItem[]} */
  const items = [];
  for (const [src, g] of groups) {
    const o = (b.over && b.over[src]) || {};
    const auto = { no: items.length + 1, pn: src, desc: '', qty: b.visibleOnly ? g.vis : g.ids.length };
    items.push({ src, ids: g.ids, auto, over: o,
      no: o.no ?? auto.no, pn: o.pn ?? auto.pn, desc: o.desc ?? auto.desc, qty: o.qty ?? auto.qty });
  }
  // Stable sort: numbers by value, then text; same value keeps the tree order.
  const order = items.map((it, i) => i);
  const key = (it) => (typeof it.no === 'number' ? [0, it.no, ''] : [1, 0, String(it.no)]);
  order.sort((a, c) => {
    const x = key(items[a]), y = key(items[c]);
    return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0) || a - c;
  });
  return order.map((i) => items[i]);
}

/**
 * New settings with one value changed. An empty value (or null) clears the override (automatic).
 * @param {BomSettings} bom @param {string} src @param {'no'|'pn'|'desc'|'qty'} key @param {any} value @returns {BomSettings}
 */
export function setOverride(bom, src, key, value) {
  const out = normalizeBom(bom);
  const o = { ...(out.over[src] || {}) };
  const empty = value === null || value === undefined || String(value).trim() === '';
  if (empty) delete o[key];
  else o[key] = key === 'no' || key === 'qty' ? numOrText(value) : String(value);
  if (Object.keys(o).length) out.over[src] = o; else delete out.over[src];
  return out;
}

/**
 * Renumber: item numbers become 1..n in the current table order. Numbers equal to the automatic ones are
 * stored as automatic (no override). All other overrides stay.
 * @param {BomSettings} bom @param {BomItem[]} items in table order @returns {BomSettings}
 */
export function renumber(bom, items) {
  let out = normalizeBom(bom);
  items.forEach((it, i) => { out = setOverride(out, it.src, 'no', it.auto.no === i + 1 ? null : i + 1); });
  return out;
}

/** Text of one table cell. @param {BomItem} it @param {string} key */
export const cellText = (it, key) => String(it[key] ?? '');

// Left panel: assembly tree with one row per part.
import { h } from './dom.js';

/** @typedef {import('../partModel.js').AssemblyModel} AssemblyModel */
/** @typedef {import('../partModel.js').TreeNode} TreeNode */

export class PartTree {
  /**
   * @param {HTMLElement} el
   * @param {import('../selection.js').Selection} selection
   * @param {{setVisible(ids: string[], v: boolean): void, rename(id: string, name: string): void,
   *   focusPart(id: string): void}} actions
   */
  constructor(el, selection, actions) {
    this.el = el;
    this.selection = selection;
    this.actions = actions;
    /** @type {AssemblyModel|null} */ this.model = null;
    /** @type {Map<string, HTMLElement>} part id -> row */ this.rows = new Map();
    /** @type {Map<string, {row: HTMLElement, box: HTMLInputElement, node: TreeNode}>} */ this.nodeRows = new Map();
    this.filterText = '';
  }

  /** @param {AssemblyModel|null} model */
  setModel(model) {
    this.model = model;
    this.el.replaceChildren();
    this.rows.clear();
    this.nodeRows.clear();
    if (!model || !model.tree) return;
    this.el.append(this._node(model.tree, 0));
    this.refreshAll();
  }

  /** @param {TreeNode} node @param {number} depth */
  _node(node, depth) {
    const model = /** @type {AssemblyModel} */ (this.model);
    const wrap = h('div', { class: 'tnode' });
    const box = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', title: 'Show / hide' }));
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => this.actions.setVisible(model.partsUnder(node), box.checked));
    const twist = h('span', { class: 'twist', title: 'Open / close' }, '▾');
    twist.addEventListener('click', (e) => {
      e.stopPropagation();
      wrap.classList.toggle('collapsed');
      twist.textContent = wrap.classList.contains('collapsed') ? '▸' : '▾';
    });
    const row = h('div', { class: 'trow', style: { paddingLeft: depth * 14 + 'px' }, title: node.path },
      twist, box, h('span', { class: 'name asm' }, node.name));
    row.addEventListener('click', (e) => {
      const ids = model.partsUnder(node);
      if (e.ctrlKey || e.metaKey) this.selection.add(ids); else this.selection.set(ids);
    });
    this.nodeRows.set(node.id, { row, box, node });
    const kids = h('div', { class: 'tchildren' });
    // Same order as model.parts: own parts first, then sub-assemblies.
    for (const pid of node.partIds) kids.append(this._partRow(pid, depth + 1));
    for (const c of node.children) kids.append(this._node(c, depth + 1));
    wrap.append(row, kids);
    return wrap;
  }

  /** @param {string} id @param {number} depth */
  _partRow(id, depth) {
    const model = /** @type {AssemblyModel} */ (this.model);
    const p = /** @type {any} */ (model.partById.get(id));
    const box = h('input', { type: 'checkbox', title: 'Show / hide' });
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => this.actions.setVisible([id], /** @type {HTMLInputElement} */ (box).checked));
    const name = h('span', { class: 'name' });
    name.addEventListener('dblclick', (e) => { e.stopPropagation(); this._rename(id, row, name); });
    const row = h('div', { class: 'trow part', style: { paddingLeft: depth * 14 + 14 + 'px' }, 'data-id': id, title: p.treePath },
      box, h('span', { class: 'swatch' }), name, h('span', { class: 'tag', hidden: true }), h('span', { class: 'axis' }));
    row.addEventListener('click', (e) => this._click(id, e));
    row.addEventListener('dblclick', () => this.actions.focusPart(id));
    this.rows.set(id, row);
    return h('div', { class: 'tnode' }, row);
  }

  /** Click with Ctrl (toggle) or Shift (range). @param {string} id @param {MouseEvent} e */
  _click(id, e) {
    const sel = this.selection;
    if (e.shiftKey && sel.anchor) {
      const order = this._visibleOrder();
      const a = order.indexOf(sel.anchor), b = order.indexOf(id);
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
        const anchor = sel.anchor;
        if (e.ctrlKey || e.metaKey) sel.add(range); else sel.set(range, id);
        sel.anchor = anchor;
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) sel.toggle(id);
    else sel.set([id], id);
  }

  /** Part ids in list order (only rows that the filter shows). */
  _visibleOrder() {
    return [...this.rows.entries()].filter(([, r]) => r.parentElement && r.parentElement.style.display !== 'none').map(([id]) => id);
  }

  /** @param {string} id @param {HTMLElement} row @param {HTMLElement} nameEl */
  _rename(id, row, nameEl) {
    const model = /** @type {AssemblyModel} */ (this.model);
    const p = model.partById.get(id);
    if (!p) return;
    const inp = /** @type {HTMLInputElement} */ (h('input', { type: 'text', class: 'rename', value: p.name }));
    nameEl.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      inp.replaceWith(nameEl);
      const v = inp.value.trim();
      if (ok && v && v !== p.name) this.actions.rename(id, v);
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('click', (e) => e.stopPropagation());
    void row;
  }

  refreshAll() {
    if (!this.model) return;
    this.refreshRows(this.rows.keys());
  }

  /** Update rows of these parts and the assembly check boxes. @param {Iterable<string>} ids */
  refreshRows(ids) {
    const model = this.model;
    if (!model) return;
    for (const id of ids) {
      const row = this.rows.get(id);
      const p = model.partById.get(id);
      if (!row || !p) continue;
      const [box, sw, name, tag, axis] = /** @type {any[]} */ ([...row.children]);
      box.checked = p.visible;
      sw.style.background = model.displayColor(p);
      // Corner mark: own part color (top right) or group color (bottom right).
      const src = model.colorSource(p);
      sw.classList.toggle('own', src.kind === 'part');
      sw.classList.toggle('grp', src.kind === 'group');
      sw.title = src.label;
      if (name.classList.contains('name')) name.textContent = p.name;
      const g = p.group ? model.groups.get(p.group) : null;
      tag.hidden = !g;
      if (g) { tag.textContent = g.name; tag.style.borderColor = g.color || ''; }
      axis.textContent = axisLabel(model, p);
      row.classList.toggle('hidden-part', !p.visible);
      row.classList.toggle('selected', this.selection.has(id));
    }
    // Assembly boxes: on if any part shows; mixed state if some are hidden.
    for (const { box, node } of this.nodeRows.values()) {
      const all = model.partsUnder(node).map((i) => model.partById.get(i));
      const on = all.filter((p) => p && p.visible).length;
      box.checked = on > 0;
      box.indeterminate = on > 0 && on < all.length;
    }
  }

  syncSelection() {
    for (const [id, row] of this.rows) row.classList.toggle('selected', this.selection.has(id));
    // Scroll the primary row into view.
    const pr = this.selection.primary && this.rows.get(this.selection.primary);
    if (pr) pr.scrollIntoView({ block: 'nearest' });
  }

  /** Show only rows whose name contains the text. @param {string} text */
  filter(text) {
    this.filterText = text.trim().toLowerCase();
    const model = this.model;
    if (!model) return;
    for (const [id, row] of this.rows) {
      const p = model.partById.get(id);
      const show = !this.filterText || (p && p.name.toLowerCase().includes(this.filterText));
      /** @type {HTMLElement} */ (row.parentElement).style.display = show ? '' : 'none';
    }
  }
}

/** Short axis text for a row. */
function axisLabel(model, p) {
  const u = model.unitOf(p);
  const a = u.axis;
  let t = a.mode === 'auto' ? 'auto' + (('autoSnapped' in u && u.autoSnapped) ? '·' + u.autoSnapped.toUpperCase() : '')
    : a.mode === 'custom' ? 'cust' : a.mode.toUpperCase();
  if (a.flip) t = '−' + t;
  return t;
}

// BOM panel: an editable parts list (one row per source name). Renders into any container.
// Grey values are automatic. Typing a value sets an override. The "auto" button clears the overrides of the row.
import { h, field } from './dom.js';
import { BOM_COLS, setOverride } from '../bom.js';

/** @typedef {import('../main.js').App} App */

export class BomPanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.el = el;
    this.app = app;
  }

  render() {
    const app = this.app, m = app.model;
    this.el.replaceChildren();
    if (!m) { this.el.append(h('div', { class: 'empty' }, 'No model.')); return; }
    const b = m.globals.bom;
    const items = m.bomItems();

    const fs = h('fieldset', {}, h('legend', {}, 'Parts list (BOM)'));
    fs.append(h('div', { class: 'note' }, 'One item for each source name. Quantity is the number of parts with that name. Grey values are automatic. Type a value to set your own. Click "auto" to go back to the automatic values.'));
    fs.append(h('div', { class: 'btn-row' },
      h('button', { 'aria-pressed': String(b.show), title: 'Draw the table in the view and in screenshots. Drag it to move it.',
        onclick: () => app.setBom(b.show ? 'Hide BOM table' : 'Show BOM table', { show: !b.show }) }, b.show ? 'Hide table in view' : 'Show table in view'),
      h('button', { title: 'Item numbers become 1, 2, 3... in the order of the table', onclick: () => app.renumberBom() }, 'Renumber'),
      h('button', { title: 'One balloon with the item number for each item', onclick: () => app.balloonAllItems() }, 'Balloon all items')));
    this.el.append(fs);

    // ---- Table
    const fsT = h('fieldset', {}, h('legend', {}, `Items (${items.length})`));
    const table = h('table', { class: 'bom-table' });
    table.append(h('tr', {}, ...BOM_COLS.map(([k, t]) => h('th', { class: 'c-' + k }, t)), h('th', { class: 'c-act' }, '')));
    for (const it of items) {
      const tr = h('tr', { 'data-src': it.src });
      for (const [k] of BOM_COLS) {
        const own = it.over[k] !== undefined;
        const inp = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: String(it[k]), class: own ? '' : 'auto', 'data-key': k,
          title: own ? 'Your value. Automatic: ' + it.auto[k] : 'Automatic value' }));
        const done = () => {
          if (inp.value === String(it[k])) return;
          app.setBom('BOM ' + k, setOverride(m.globals.bom, it.src, /** @type {any} */ (k), inp.value));
        };
        inp.addEventListener('change', done);
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') inp.blur();
          else if (e.key === 'Escape') { inp.value = String(it[k]); inp.blur(); }
        });
        tr.append(h('td', {}, inp));
      }
      const has = Object.keys(it.over).length > 0;
      tr.append(h('td', {}, h('button', { class: 'small', disabled: !has, title: 'Use the automatic values',
        onclick: () => {
          let nb = m.globals.bom;
          for (const k of Object.keys(it.over)) nb = setOverride(nb, it.src, /** @type {any} */ (k), null);
          app.setBom('BOM auto', nb);
        } }, 'auto')));
      tr.addEventListener('click', () => app.selection.set(it.ids));
      table.append(tr);
    }
    fsT.append(table);
    this.el.append(fsT);

    // ---- Options
    const fsO = h('fieldset', {}, h('legend', {}, 'Table'));
    const title = /** @type {HTMLInputElement} */ (h('input', { type: 'text', value: b.title, placeholder: 'No title' }));
    title.addEventListener('change', () => app.setBom('BOM title', { title: title.value }));
    fsO.append(field('Title', title));
    const cols = h('div', { class: 'ctl', style: { flexWrap: 'wrap' } });
    for (const [k, t] of BOM_COLS) {
      const cb = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: b.cols.includes(k), 'data-col': k }));
      cb.addEventListener('change', () => {
        const next = BOM_COLS.map((c) => c[0]).filter((x) => (x === k ? cb.checked : b.cols.includes(x)));
        if (!next.length) { cb.checked = true; return; }
        app.setBom('BOM columns', { cols: next });
      });
      cols.append(h('label', { class: 'inline' }, cb, t));
    }
    fsO.append(h('div', { class: 'field' }, h('label', {}, 'Columns'), cols));
    const vis = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: b.visibleOnly }));
    vis.addEventListener('change', () => app.setBom('BOM quantity', { visibleOnly: vis.checked }));
    fsO.append(field('Quantity', h('label', { class: 'inline' }, vis, 'Count visible parts only')));
    fsO.append(h('div', { class: 'btn-row' }, h('button', { disabled: !b.pos, title: 'Put the table at the bottom right again',
      onclick: () => app.setBom('Reset BOM place', { pos: null }) }, 'Reset place')));
    fsO.append(h('div', { class: 'note' }, 'The table uses the callout font (Callouts tab). Drag the table in the view to move it.'));
    this.el.append(fsO);
  }
}

// Callouts: the list with its commands and the global style (CalloutPanel, renders into any container),
// the Callout box (one callout, at the top of the Part tab) and "Callouts on this part".
import { h, field } from './dom.js';
import { FONT_NAMES, fontStack } from '../fonts.js';
import { liveNum } from './numField.js';
import { CALLOUT_STYLES, LEADER_MODES } from '../callouts.js';

/** @typedef {import('../main.js').App} App */
/** @typedef {import('../callouts.js').Callout} Callout */

const ENDS = [['dot', 'Dot'], ['arrow', 'Arrow'], ['none', 'None']];

/** @param {[string, string][]} opts @param {string} value @param {(v: string) => void} onChange @param {Record<string, any>} [props] */
function select(opts, value, onChange, props = {}) {
  const s = /** @type {HTMLSelectElement} */ (h('select', props, ...opts.map(([v, t]) => h('option', { value: v, selected: value === v }, t))));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

/** First line of the callout text, for lists. @param {any} m @param {Callout} c */
function shortText(m, c) {
  const t = m.calloutText(c).split('\n')[0].trim();
  return t || '(no text)';
}

/** Font select with the font names (and the current one if it is not in the list). @param {string} value @param {(v: string) => void} onChange @param {string} [def] */
function fontSelect(value, onChange, def) {
  const opts = /** @type {[string, string][]} */ ([...(def !== undefined ? [['', `Default (${def})`]] : []), ...FONT_NAMES.map((f) => [f, f])]);
  if (value && !FONT_NAMES.includes(value)) opts.push([value, value]);
  const s = select(opts, value, onChange);
  for (const o of s.options) if (o.value) o.style.fontFamily = fontStack(o.value);
  return s;
}

export class CalloutPanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.el = el;
    this.app = app;
    /** @type {'part'|'item'} */ this.per = 'part';
  }

  render() {
    const app = this.app;
    const m = app.model;
    this.el.replaceChildren();
    if (!m) { this.el.append(h('div', { class: 'empty' }, 'No model.')); return; }
    const G = m.globals.labels;
    const list = m.globals.callouts || [];
    const nSel = app.selection.ids.size, nCo = app.calloutSel.size;

    // ---- Commands
    const fsC = h('fieldset', {}, h('legend', {}, 'Callouts'));
    fsC.append(h('div', { class: 'note' }, 'A callout is a text box or a balloon with leader lines to its parts. Select parts, then click "Label selected". Click a callout in the view to edit it. Drag it to move it.'));
    const per = select([['part', 'one per part'], ['item', 'one per item']], this.per, (v) => { this.per = /** @type {any} */ (v); });
    fsC.append(h('div', { class: 'btn-row' },
      h('button', { disabled: !nSel, title: 'One callout for the selected parts. Balloon style: one balloon per item.', onclick: () => app.labelSelected() }, 'Label selected'),
      h('button', { onclick: () => app.setGlobal(G.show === false ? 'Show callouts' : 'Hide callouts', 'labels', { show: G.show === false }) },
        G.show === false ? 'Show all' : 'Hide all')));
    fsC.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Parts that have a callout get no new one', onclick: () => app.addCalloutsForVisible(this.per) }, 'Add callouts for all visible parts'), per));
    this.el.append(fsC);

    // ---- Place
    const fsP = h('fieldset', {}, h('legend', {}, 'Place'));
    const b = (t, title, fn, dis) => h('button', { class: 'small', title, disabled: dis, onclick: fn }, t);
    fsP.append(field('Align', b('Left', 'Align the left edges', () => app.alignCallouts('left'), nCo < 2), b('Right', 'Align the right edges', () => app.alignCallouts('right'), nCo < 2),
      b('Top', 'Align the top edges', () => app.alignCallouts('top'), nCo < 2), b('Bottom', 'Align the bottom edges', () => app.alignCallouts('bottom'), nCo < 2)));
    fsP.append(field('Distribute', b('Horizontal', 'Equal gaps from left to right', () => app.distributeCallouts('h'), nCo < 3),
      b('Vertical', 'Equal gaps from top to bottom', () => app.distributeCallouts('v'), nCo < 3)));
    fsP.append(h('div', { class: 'btn-row' }, h('button', { title: 'Move callouts apart so that they do not overlap', onclick: () => app.arrangeCallouts() },
      nCo ? 'Arrange selected' : 'Arrange automatic')));
    const snap = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: G.snap !== false }));
    snap.addEventListener('change', () => app.setGlobal(snap.checked ? 'Snap on' : 'Snap off', 'labels', { snap: snap.checked }));
    const grid = liveNum(app, 'Snap grid', (v) => [{ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, grid: v ?? 8 } }],
      { kind: 'px', value: G.grid ?? 8, min: 1, max: 100, step: 1 });
    fsP.append(field('Snap', h('label', { class: 'inline' }, snap, 'On'), grid));
    fsP.append(h('div', { class: 'note' }, 'Ctrl+click callouts to select more than one. Align needs 2, Distribute needs 3. Arrange moves the selected callouts, or else all callouts with an automatic place. Snap: to the grid and to the left and top edges of other callouts. Hold Alt while you drag for no snap.'));

    // ---- List
    const fsL = h('fieldset', {}, h('legend', {}, `List (${list.length})`));
    if (!list.length) fsL.append(h('div', { class: 'note' }, 'No callouts.'));
    const box = h('div', { class: 'callout-list' });
    for (const c of list) {
      const show = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: c.show !== false, title: 'Show' }));
      show.addEventListener('change', () => app.setCallout(c.id, 'show', show.checked, show.checked ? 'Show callout' : 'Hide callout'));
      const name = h('span', { class: 'name', title: 'Click: select. Ctrl+click: add to the selection. Double-click: edit.' }, shortText(m, c));
      name.addEventListener('click', (e) => app.selectCallout(c.id, { add: e.ctrlKey || e.metaKey }));
      name.addEventListener('dblclick', () => app.selectCallout(c.id, { focus: 'select' }));
      const row = h('div', { class: 'grow-item' + (app.calloutSel.has(c.id) ? ' selected' : '') }, show, name,
        h('span', { class: 'count', title: 'Number of parts' }, String(c.targets.length)),
        h('button', { class: 'small', title: 'Select the parts of this callout', disabled: !c.targets.length,
          onclick: () => app.selection.set(c.targets.map((t) => t.part)) }, 'Select parts'),
        h('button', { class: 'small', title: 'Delete', onclick: () => app.deleteCallouts([c.id]) }, 'X'));
      row.dataset.callout = c.id;
      box.append(row);
    }
    fsL.append(box);
    this.el.append(fsL, fsP);

    // ---- Global style
    const set = (label, patch) => app.setGlobal(label, 'labels', patch);
    const color = (label, key) => app.colorEdit(label, G[key], (x) => [{ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, [key]: x } }]);
    const gnum = (label, key, o) => liveNum(app, label, (v) => [{ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, [key]: v ?? o.value } }], o);

    const fsN = h('fieldset', {}, h('legend', {}, 'New callouts'));
    fsN.append(field('Style', select(/** @type {any} */ (CALLOUT_STYLES), G.box, (v) => set('Callout style', { box: v }))));
    const qty = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: G.balloonQty !== false }));
    qty.addEventListener('change', () => set('Balloon quantity', { balloonQty: qty.checked }));
    fsN.append(field('Balloons', h('label', { class: 'inline' }, qty, 'Show qty ("4X") next to balloons')));
    fsN.append(h('div', { class: 'note' }, 'A balloon shows the item number. "Label selected" with the balloon style makes one balloon per item.'));
    this.el.append(fsN);

    const fsT = h('fieldset', {}, h('legend', {}, 'Text'));
    fsT.append(field('Font', fontSelect(G.font, (v) => set('Callout font', { font: v }))));
    const bold = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: G.bold }));
    bold.addEventListener('change', () => set('Callout bold', { bold: bold.checked }));
    fsT.append(field('Size', gnum('Callout size', 'size', { kind: 'px', value: G.size, min: 6, max: 96, step: 1 }), h('label', { class: 'inline' }, bold, 'Bold')));
    fsT.append(field('Color', color('Callout text color', 'text')));
    this.el.append(fsT);

    const fsB = h('fieldset', {}, h('legend', {}, 'Box'));
    const bgOn = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: G.bgOn }));
    bgOn.addEventListener('change', () => set('Callout fill', { bgOn: bgOn.checked }));
    fsB.append(field('Fill', h('label', { class: 'inline' }, bgOn, 'On'), color('Callout fill', 'bg')));
    fsB.append(field('Border', color('Callout border', 'border')));
    fsB.append(field('Line weight', gnum('Callout border width', 'borderWidth', { kind: 'px', value: G.borderWidth ?? 1, min: 0, max: 8 }), h('span', { class: 'note' }, '(0 = none)')));
    this.el.append(fsB);

    const fsLd = h('fieldset', {}, h('legend', {}, 'Leader line'));
    fsLd.append(field('Color', color('Leader color', 'leader')));
    fsLd.append(field('Width', gnum('Leader width', 'leaderWidth', { kind: 'px', value: G.leaderWidth, min: 0.5, max: 8 })));
    fsLd.append(field('End', select(/** @type {any} */ (ENDS), G.end, (v) => set('Leader end', { end: v }))));
    this.el.append(fsLd);

    // A callout that you clicked in the view: show its row in the list.
    const reveal = app._revealCallout;
    app._revealCallout = null;
    if (reveal) /** @type {HTMLElement|null} */ (this.el.querySelector(`.grow-item[data-callout="${reveal}"]`))?.scrollIntoView({ block: 'nearest' });
  }
}

/**
 * The Callout box: one callout (top of the Part tab).
 * @param {App} app @param {Callout} c
 * @returns {{el: HTMLElement, text: HTMLTextAreaElement}}
 */
export function calloutBox(app, c) {
  const m = /** @type {import('../partModel.js').AssemblyModel} */ (app.model);
  const G = m.globals.labels;
  const fs = h('fieldset', { id: 'calloutBox' }, h('legend', {}, 'Callout'));
  const set = (key, value, label) => app.setCallout(c.id, key, value, label);

  // Text: live preview while typing, one undo step when you leave the box.
  const def = m.calloutTemplate({ ...c, text: null });
  const txt = /** @type {HTMLTextAreaElement} */ (h('textarea', { rows: 3, placeholder: (def || 'Text') + ' (default)' }, c.text ?? ''));
  const le = app.liveEdit('Callout text');
  const mk = () => [{ kind: 'callout', id: c.id, key: 'text', value: txt.value === '' ? null : txt.value }];
  txt.addEventListener('input', () => le.preview(mk()));
  txt.addEventListener('change', () => { txt.defaultValue = txt.value; le.commit(mk()); });
  txt.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { le.cancel(); txt.value = txt.defaultValue; txt.blur(); } });
  fs.append(field('Text', txt));
  fs.append(h('div', { class: 'note' }, 'Empty = default text. Enter = new line. Placeholders: {name} {qty} {item} {desc}.'));
  fs.append(field('Style', select(/** @type {any} */ (CALLOUT_STYLES), c.style, (v) => set('style', v, 'Callout style'))));
  fs.append(field('Leader', select(/** @type {any} */ (LEADER_MODES), c.leader, (v) => set('leader', v, 'Callout leader'))));
  fs.append(field('Size', liveNum(app, 'Callout size', (v) => [{ kind: 'callout', id: c.id, key: 'size', value: v }],
    { kind: 'px', value: c.size ?? null, min: 6, max: 96, step: 1, allowEmpty: true, placeholder: String(G.size) }), h('span', { class: 'note' }, '(empty = default)')));

  // Targets
  const tl = h('div', { class: 'callout-targets' });
  for (const t of c.targets) {
    const p = m.partById.get(t.part);
    tl.append(h('span', { class: 'chip' }, p ? p.name : t.part,
      h('button', { class: 'small', title: 'Remove this part from the callout', onclick: () => app.removeCalloutTargets(c.id, [t.part]) }, 'x')));
  }
  if (!c.targets.length) tl.append(h('span', { class: 'note' }, 'No parts (free text).'));
  fs.append(field(`Parts (${c.targets.length})`, tl));
  const sel = [...app.selection.ids];
  const have = new Set(c.targets.map((t) => t.part));
  fs.append(h('div', { class: 'btn-row' },
    h('button', { disabled: !sel.some((id) => !have.has(id)), onclick: () => app.addCalloutTargets(c.id, sel) }, 'Add selected parts'),
    h('button', { disabled: !sel.some((id) => have.has(id)), onclick: () => app.removeCalloutTargets(c.id, sel) }, 'Remove selected parts')));
  fs.append(h('div', { class: 'btn-row' },
    h('button', { title: 'Automatic place', onclick: () => app.change('Reset callout place', c.targets.length
      ? [{ kind: 'callout', id: c.id, key: 'off', value: null }, { kind: 'callout', id: c.id, key: 'free', value: null }]
      : [{ kind: 'callout', id: c.id, key: 'free', value: [0.5, 0.12] }]) }, 'Reset place'),
    h('button', { title: 'Anchors at the part centers', disabled: !c.targets.some((t) => t.anchor),
      onclick: () => set('targets', c.targets.map((t) => ({ ...t, anchor: null })), 'Center anchors') }, 'Center anchors'),
    h('button', { onclick: () => app.deleteCallouts([c.id]) }, 'Delete')));

  // Own style (folded)
  const own = c.over || {};
  const setOwn = (k, v, label) => {
    const o = { ...own };
    if (v === null || v === undefined || v === '') delete o[k]; else o[k] = v;
    set('over', o, label);
  };
  const det = /** @type {HTMLDetailsElement} */ (h('details', { open: Object.keys(own).length > 0 }, h('summary', {}, 'Own style')));
  const ownColor = (k, label) => app.colorEdit(label, own[k] ?? G[k], (x) => [{ kind: 'callout', id: c.id, key: 'over', value: { ...own, [k]: x } }],
    { label: 'Default', color: G[k], active: own[k] === undefined, pick: () => setOwn(k, null, label) });
  const ownBool = (k, label) => select([['', `Default (${G[k] ? 'on' : 'off'})`], ['1', 'On'], ['0', 'Off']],
    own[k] === undefined ? '' : own[k] ? '1' : '0', (v) => setOwn(k, v === '' ? null : v === '1', label));
  const ownNum = (k, label, o) => liveNum(app, label, (v) => {
    const x = { ...own };
    if (v === null) delete x[k]; else x[k] = v;
    return [{ kind: 'callout', id: c.id, key: 'over', value: x }];
  }, { kind: 'px', value: own[k] ?? null, allowEmpty: true, placeholder: String(G[k]), ...o });
  det.append(field('Font', fontSelect(own.font ?? '', (v) => setOwn('font', v, 'Callout font'), G.font)));
  det.append(field('Bold', ownBool('bold', 'Callout bold')));
  det.append(field('Text color', ownColor('text', 'Callout text color')));
  det.append(field('Fill', ownBool('bgOn', 'Callout fill'), ownColor('bg', 'Callout fill color')));
  det.append(field('Border', ownColor('border', 'Callout border')));
  det.append(field('Line weight', ownNum('borderWidth', 'Callout border width', { min: 0, max: 8 })));
  det.append(field('Leader', ownColor('leader', 'Leader color')));
  det.append(field('Leader width', ownNum('leaderWidth', 'Leader width', { min: 0.5, max: 8 })));
  det.append(field('Leader end', select([['', `Default (${G.end})`], ...ENDS], own.end ?? '', (v) => setOwn('end', v, 'Leader end'))));
  det.append(h('div', { class: 'btn-row' }, h('button', { disabled: !Object.keys(own).length, onclick: () => set('over', {}, 'Clear own style') }, 'Clear own style')));
  det.append(h('div', { class: 'note' }, 'Empty values use the global style (Callouts tab).'));
  fs.append(det);
  return { el: fs, text: txt };
}

/**
 * "Callouts on this part": its callouts (click to edit) and "Add callout".
 * @param {App} app @param {string} partId
 */
export function partCallouts(app, partId) {
  const m = /** @type {import('../partModel.js').AssemblyModel} */ (app.model);
  const fs = h('fieldset', { id: 'partCallouts' }, h('legend', {}, 'Callouts on this part'));
  const list = m.calloutsOf(partId);
  for (const c of list) {
    const name = h('span', { class: 'name', title: 'Click: edit this callout' }, shortText(m, c));
    name.addEventListener('click', () => app.selectCallout(c.id, { focus: 'show' }));
    fs.append(h('div', { class: 'grow-item' + (app.calloutSel.has(c.id) ? ' selected' : '') }, name,
      h('span', { class: 'count', title: 'Number of parts' }, String(c.targets.length))));
  }
  if (!list.length) fs.append(h('div', { class: 'note' }, 'No callouts.'));
  fs.append(h('div', { class: 'btn-row' }, h('button', { title: 'One callout for the selected parts', onclick: () => app.labelSelected({ focus: true }) }, 'Add callout')));
  return fs;
}

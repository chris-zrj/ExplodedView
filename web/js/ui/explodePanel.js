// Explode tab: explode value (the same as the toolbar), Play, auto gap, the sequence table and video recording.
import { h, field } from './dom.js';
import { numField, liveNum } from './numField.js';
import { timingView } from './timing.js';
import { storedStep } from '../partModel.js';

/** @typedef {import('../main.js').App} App */

const MODES = /** @type {[string, string][]} */ ([['auto', 'Auto'], ['+', 'Auto +'], ['-', 'Auto −'], ['dist', 'Distance'], ['none', 'None']]);

export class ExplodePanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.el = el;
    this.app = app;
    /** @type {HTMLInputElement|null} */ this.slider = null;
    /** @type {any} */ this.pctField = null;
    /** @type {ReturnType<typeof timingView>|null} */ this.timing = null;
  }

  /** Follow the toolbar value (called when the model changes). @param {number} pct */
  sync(pct) {
    if (this.slider) this.slider.value = String(pct);
    if (this.pctField) this.pctField.setValue(pct);
  }

  render() {
    const app = this.app, m = app.model;
    const el = this.el;
    el.replaceChildren();
    this.slider = null;
    this.pctField = null;
    if (!m) { el.append(h('div', { class: 'empty' }, 'No model.')); return; }
    const pct = Math.min(100, Math.round((m.globals.explode || 0) * 100));

    // ---- Explode value (the same value as the toolbar slider)
    const fsE = h('fieldset', {}, h('legend', {}, 'Explode'));
    const mkExplode = (/** @type {number|null} */ v) => [{ kind: 'global', id: '', key: 'explode', value: (v ?? 0) / 100 }];
    const le = app.liveEdit('Explode');
    const num = numField({ kind: 'percent', value: pct, min: 0, max: 100, step: 5, title: 'Explode in percent',
      onPreview: (v) => { app._stopPlay('commit'); le.preview(mkExplode(v)); },
      onCommit: (v) => { app._stopPlay('commit'); le.commit(mkExplode(v)); },
      onCancel: le.cancel });
    const slider = /** @type {HTMLInputElement} */ (h('input', { type: 'range', min: 0, max: 100, step: 1, value: pct, 'aria-label': 'Explode', 'data-role': 'explode-slider' }));
    slider.addEventListener('input', () => { app._stopPlay('commit'); num.setValue(Number(slider.value)); });
    app.live(slider, 'Explode', () => mkExplode(Number(slider.value)));
    this.slider = slider;
    this.pctField = num;
    fsE.append(field('Explode', num), h('div', { class: 'field wide' }, slider));
    const play = h('button', { 'data-role': 'play', 'aria-pressed': String(!!app._play), title: 'Explode 0 to 100 to 0 % in a loop. Speed is the time of one motion (K)', onclick: () => app.togglePlay() }, app._play ? 'Pause' : 'Play');
    this.timing?.dispose();
    this.timing = timingView(app, { speedLabel: 'Speed' });
    fsE.append(field('Play', play), ...this.timing.fields);
    fsE.append(h('div', { class: 'note' }, 'Speed is the time for one motion, 0 to 100 %. One Play loop takes 2 x Speed, plus the pauses. Video uses the same Speed and pause.'));
    fsE.append(field('Auto gap', liveNum(app, 'Explode gap', (x) => [{ kind: 'global', id: '', key: 'explodeGap', value: Math.max(0, x || 0) / m.radius }],
      { kind: 'length', min: 0, value: m.globals.explodeGap * m.radius, title: 'Gap between parts that move by the automatic distance' })));
    fsE.append(h('div', { class: 'note' }, `Steps: ${m.explodeSteps()}. Set distance and step per part in the Part tab, or in the table below.`));
    fsE.append(h('div', { class: 'btn-row' },
      h('button', { title: 'Drag parts to their exploded places, then click: all moved parts keep these places as their exploded places',
        onclick: () => app.setExplodeFromCurrent(null) }, 'Set moved parts as exploded'),
      h('button', { title: 'All parts: automatic distance, step 1', onclick: () => app.change('Explode all auto', m.parts.flatMap((p) => {
        const u = m.unitOf(p); const ref = { kind: 'center' in u ? 'part' : 'group', id: u.id };
        return [{ ...ref, key: 'explodeDir', value: 'auto' }, { ...ref, key: 'explodeDist', value: null }, { ...ref, key: 'explodeStep', value: 0 }];
      })) }, 'All auto')));
    el.append(fsE);

    // ---- Video (made by the Output panel code), then the sequence
    el.append(app.capture.videoEl);

    // ---- Sequence: the units that have their own explode settings, in step order
    const all = new Set(m.parts.map((p) => m.unitOf(p)));
    const own = [...all].filter((u) => u.explodeDir !== 'auto' || u.explodeDist != null || (u.explodeStep || 0) > 0 || Math.abs(u.offset) > 1e-9);
    const nameOf = (/** @type {any} */ u) => u.name;
    own.sort((a, b) => (a.explodeStep || 0) - (b.explodeStep || 0) || nameOf(a).localeCompare(nameOf(b)));
    const idsOf = (/** @type {any} */ u) => ('center' in u ? [u.id] : m.membersOf(u.id).map((p) => p.id));
    // With a selection, only the rows of the selected parts and groups show.
    const filtered = app.selection.ids.size > 0;
    const shown = filtered ? own.filter((u) => idsOf(u).some((id) => app.selection.has(id))) : own;
    const fsS = h('fieldset', { 'data-role': 'sequence' }, h('legend', {}, filtered ? `Sequence (${shown.length} of ${own.length})` : `Sequence (${own.length})`));
    fsS.append(h('div', { class: 'note' }, 'Parts and groups that you moved or set up, in step order. Click a row to select it. Step 1 moves first.'));
    if (filtered) fsS.append(h('div', { class: 'note', 'data-role': 'seq-filter' }, 'Only the selected parts and groups show. Clear the selection to see all rows.'));
    const list = h('div', { class: 'seq-list', role: 'table' });
    for (const u of shown) {
      const part = 'center' in u;
      const ref = /** @type {{kind: 'part'|'group', id: string}} */ ({ kind: part ? 'part' : 'group', id: u.id });
      const ids = idsOf(u);
      // The step is shown from 1 and stored from 0. A typed 0 (or less) is step 1.
      const step = liveNum(app, 'Explode step', (v) => [{ ...ref, key: 'explodeStep', value: storedStep(v) }],
        { kind: 'int', value: (u.explodeStep || 0) + 1, min: 1, max: 100, title: 'Step: 1 moves first' });
      const mode = /** @type {HTMLSelectElement} */ (h('select', { title: 'Where the part goes when you explode', 'data-role': 'seq-mode' },
        ...MODES.map(([v, t]) => h('option', { value: v, selected: u.explodeDir === v }, t))));
      mode.addEventListener('change', () => app.setExplodeMode([u], mode.value));
      const dist = liveNum(app, 'Explode distance', (v) => [{ ...ref, key: 'explodeDir', value: 'dist' }, { ...ref, key: 'explodeDist', value: v }],
        { kind: 'length', value: m.explodeTarget(u), title: 'Signed distance along the axis at Explode 100 %' });
      const sel = ids.length > 0 && ids.every((id) => app.selection.has(id));
      const row = h('div', { class: 'seq-row' + (sel ? ' selected' : ''), role: 'row', 'data-unit': u.id, title: part ? u.treePath : 'Group' },
        h('span', { class: 'name' }, part ? u.name : `${u.name} (group)`), step, mode, dist);
      row.addEventListener('click', (e) => {
        if (/** @type {HTMLElement} */ (e.target).closest('input, button, select')) return;
        app.selection.set(ids, ids[0]);
      });
      list.append(row);
    }
    if (!shown.length) list.append(h('div', { class: 'note' }, filtered ? 'The selected parts have no own settings yet.' : 'No parts set up yet. Drag a part, or set its mode or step in the Part tab.'));
    fsS.append(list);
    el.append(fsS);
  }
}

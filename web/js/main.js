// App wiring: model + viewer + commands + UI.
import { buildModel, clone, defaultAxis } from './partModel.js';
import { Viewer } from './scene.js';
import { Annotations } from './annotations.js';
import { ViewCube } from './viewCube.js';
import { colorField } from './ui/colorField.js';
import { getNudgeMm, setNudgeMm, setLengthUnit } from './ui/numField.js';
import { distinctColors } from './colors.js';
import { CommandStack, SetPropsCommand } from './commands.js';
import { AxisDragController, axisFromFace, axisFromTwoPoints } from './axisDrag.js';
import { serializeSession, sessionToChanges } from './session.js';
import { Selection } from './selection.js';
import { SpaceMouse } from './spacemouse.js';
import { PartTree } from './ui/partTree.js';
import { PropsPanel } from './ui/propsPanel.js';
import { DisplayPanel } from './ui/displayPanel.js';
import { PlayRun, loadPlaySpeed } from './play.js';
import { SectionPanel } from './ui/sectionPanel.js';
import { CalloutPanel } from './ui/calloutPanel.js';
import { ExplodePanel } from './ui/explodePanel.js';
import { initFolds } from './ui/fold.js';
import { BomPanel } from './ui/bomPanel.js';
import { normalizeBom, renumber } from './bom.js';
import { newCallout, snapBox, alignBoxes, distributeBoxes, arrangeBoxes, calloutNum } from './callouts.js';
import { CapturePanel } from './ui/capturePanel.js';
import { SessionPanel } from './ui/sessionPanel.js';
import { GroupList } from './ui/groupList.js';
import { MenuBar } from './ui/menuBar.js';
import { UpdateDialog } from './ui/updateDialog.js';
import { $, h } from './ui/dom.js';
import { initSplitters } from './ui/splitters.js';
import { sub } from './geomMath.js';
import { THEMES, THEME_BG } from './themes.js';

/** @typedef {import('./partModel.js').Change} Change */
/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */


export class App {
  constructor() {
    /** @type {AssemblyModel|null} */ this.model = null;
    this.viewer = new Viewer($('viewport'));
    this.stack = new CommandStack();
    this.selection = new Selection();
    /** Selected callout (the one in the Callout box). @type {string|null} */ this.callout = null;
    /** Selected callouts (Ctrl+click adds; for align and distribute). @type {Set<string>} */ this.calloutSel = new Set();
    this.annotations = new Annotations(this.viewer, () => this.model, () => this.selection.ids, () => ({ primary: this.callout, ids: this.calloutSel }));
    /** @type {{kind: 'points'|'face', points: number[][]}|null} */ this.pick = null;
    this._liveEditing = false;
    this._dragging = false;
    this._loadId = 0;
    /** Play and video: seconds for ONE motion (0 -> 100 % or back). One Play loop takes 2 x this. Old pref `playSeconds` was a full loop. */
    this.playSeconds = loadPlaySpeed(readPref, writePref);
    /** Pause at 0 % and 100 % (Play and video): on/off and seconds. */
    this.pauseOn = readPref('pauseOn') === '1';
    const pq = Number(readPref('pauseSecs'));
    this.pauseSecs = readPref('pauseSecs') !== null && pq >= 0 ? pq : 0.5;
    /** Views of these time settings (Explode tab, Video box). They show the same values. @type {Set<{sync: () => void}>} */
    this.timingViews = new Set();
    /** @type {{run: PlayRun, raf: number}|null} */ this._play = null;
    /** @type {{file?: File, url?: string, name: string}|null} */ this.lastSource = null;
    /** @type {'draft'|'normal'|'fine'} */ this.meshQuality = /** @type {any} */ (readPref('meshQuality')) || 'normal';
    this.viewBg = readPref('viewBg') || '';
    const vo = readPref('viewOptions');
    if (vo) try { Object.assign(this.viewer.options, JSON.parse(vo)); } catch { /* ignore */ }
    this.viewer._resize();
    this.viewer.setProjection(/** @type {any} */ (this.viewer.options.projection));
    this.viewCube = new ViewCube(this.viewer, $('viewport'), (w) => this.viewer.setView(w));
    this.viewCube.setVisible(readPref('viewCube') !== '0');
    this.annotations.showTriad = readPref('triad') !== '0';

    this.tree = new PartTree($('tree'), this.selection, {
      setVisible: (ids, v) => this.setVisible(ids, v),
      rename: (id, name) => this.change('Rename', [{ kind: 'part', id, key: 'name', value: name }]),
      focusPart: (id) => this.viewer.fit([id]),
    });
    this.props = new PropsPanel($('props'), this);
    this.spacemouse = new SpaceMouse({
      onMotion: (m) => { if (this.model) this.viewer.spaceMove(m, this.viewer.pivotOf(this.selection.ids.size ? [...this.selection.ids] : null)); },
      onButton: (n) => this.spaceButton(n),
    });
    this.spacemouse.autoReconnect();
    // 3DxWare also sends wheel events to the browser. Ignore them while the cap moves.
    window.addEventListener('wheel', (e) => {
      if (!this.spacemouse.wheelBlocked()) return;
      if (e.ctrlKey) e.preventDefault(); // browser page zoom
      const box = this.viewer.renderer.domElement.parentElement;
      if (box && box.contains(/** @type {Node} */ (e.target))) { e.preventDefault(); e.stopPropagation(); }
    }, { capture: true, passive: false });
    this.display = new DisplayPanel($('display'), $('camera'), this);
    this.explodePanel = new ExplodePanel($('explodePanel'), this);
    this.sectionPanel = new SectionPanel($('sectionPanel'), this);
    this.calloutPanel = new CalloutPanel($('calloutPanel'), this);
    this.bomPanel = new BomPanel($('bomPanel'), this);
    this.capture = new CapturePanel($('capture'), this);
    this.sessionPanel = new SessionPanel($('session'), this);
    this.groupList = new GroupList($('groupList'), this);

    this.drag = new AxisDragController({
      viewer: this.viewer,
      getModel: () => this.model,
      getSelection: () => this.selection.ids,
      isPickMode: () => !!this.pick,
      overlayDown: (e) => this._calloutDown(e),
      onClick: (hit, e) => this._click3d(hit, e),
      onDragStart: (id) => { this._dragging = true; if (!this.selection.has(id)) this.selection.set([id], id); },
      onDragEnd: (before, after) => {
        this._dragging = false;
        if (this.model) this.stack.push(new SetPropsCommand(this.model, 'Move', after, before));
        this._schedulePanels();
      },
    });

    this.selection.addEventListener('change', () => {
      this.viewer.setSelection(this.selection.ids, this.selection.primary);
      this.tree.syncSelection();
      this._schedulePanels();
      this._updateStatus();
    });
    this.stack.addEventListener('change', () => {
      $('btnUndo').disabled = !this.stack.canUndo;
      $('btnRedo').disabled = !this.stack.canRedo;
      const u = this.stack.undoList[this.stack.undoList.length - 1];
      const r = this.stack.redoList[this.stack.redoList.length - 1];
      $('btnUndo').title = 'Undo' + (u ? ': ' + u.label : '') + ' (Ctrl+Z)';
      $('btnRedo').title = 'Redo' + (r ? ': ' + r.label : '') + ' (Ctrl+Shift+Z)';
    });

    this._buildMenus();
    this._wireTabs();
    this._wireToolbar();
    this._wireDrop();
    this._wireKeys();
    this._wireCalloutEditing();
    initSplitters();
    initFolds($('left'), $('right'));
    this._startHeartbeat();
    this.applyTheme(readPref('theme') || 'classic');
    this._renderPanels();
    this.capture.renderStrip();
    this.updates = new UpdateDialog(this);
    setTimeout(() => this.updates.autoCheck(), 3000);
    this._syncToolbar();
    setInterval(() => { $('stFps').textContent = this.viewer.fps ? this.viewer.fps + ' fps' : ''; }, 500);
  }

  // ------------------------------------------------------------ loading

  /** Ask before a new file replaces a model with edits. */
  _confirmReplace(action = 'Replace') {
    if (!this.model || !this.stack.canUndo) return true;
    return confirm(`${action} "${this.model.fileName}"?\n\nYour changes will be lost. (Output > Save session keeps them.)`);
  }

  /** @param {File} file */
  async loadFile(file) {
    if (!/\.(step|stp)$/i.test(file.name)) {
      this._showError(`"${file.name}" is not a .step or .stp file.`);
      return;
    }
    if (!this._confirmReplace()) return;
    this.lastSource = { file, name: file.name };
    this._progress(true, 'Reading file…', 3);
    let buf;
    try {
      buf = await file.arrayBuffer();
    } catch (e) {
      this._progress(false);
      this._showError('Could not read the file: ' + /** @type {any} */ (e).message);
      return;
    }
    this._loadBuffer(buf, file.name);
  }

  async loadSample() {
    if (!this._confirmReplace()) return;
    this.lastSource = { url: 'samples/sample_assembly.step', name: 'sample_assembly.step' };
    this._progress(true, 'Reading sample…', 3);
    try {
      const r = await fetch(this.lastSource.url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      this._loadBuffer(await r.arrayBuffer(), this.lastSource.name);
    } catch (e) {
      this._progress(false);
      this._showError('Sample not found: ' + /** @type {any} */ (e).message);
    }
  }

  canReload() { return !!this.lastSource; }

  /** Read the same file again (for example with a new mesh quality). The edits stay. */
  async reload() {
    const src = this.lastSource;
    if (!src) return;
    const keep = this.model ? { session: this.saveSession(), stack: true } : null;
    this._progress(true, 'Reading file…', 3);
    try {
      const buf = src.file ? await src.file.arrayBuffer() : await (await fetch(/** @type {string} */ (src.url))).arrayBuffer();
      this._loadBuffer(buf, src.name, keep ? keep.session : null);
    } catch (e) {
      this._progress(false);
      this._showError('Could not read the file again: ' + /** @type {any} */ (e).message);
    }
  }

  /** @param {'draft'|'normal'|'fine'} q */
  setMeshQuality(q) {
    this.meshQuality = q;
    writePref('meshQuality', q);
    this.status(`Mesh quality: ${q}. ` + (this.model ? 'Use Reload to apply it to this model.' : 'It applies to the next file.'));
  }

  /** Parse in the worker. The page stays responsive. @param {ArrayBuffer} buf @param {string} name @param {any} [session] */
  _loadBuffer(buf, name, session = null) {
    this._stopPlay('drop');
    const id = ++this._loadId;
    this._pendingSession = session;
    if (!this.worker) {
      this.worker = new Worker('js/stepLoader.worker.js'); // classic worker (importScripts)
      this.worker.addEventListener('error', (e) => {
        this._progress(false);
        this._showError('The STEP reader stopped: ' + (e.message || 'unknown error (maybe out of memory)'));
        this.worker?.terminate();
        this.worker = null;
      });
      this.worker.addEventListener('message', (e) => this._workerMsg(e.data));
    }
    const sizeMb = (buf.byteLength / 1048576).toFixed(1);
    this._loadStart = performance.now();
    this._progress(true, `Sending ${name} (${sizeMb} MB)…`, 6);
    this.worker.postMessage({ id, buffer: buf, fileName: name, quality: this.meshQuality }, [buf]);
  }

  /** Stop the running load. The old model stays. */
  cancelLoad() {
    this._loadId++;
    this.worker?.terminate(); // the next load starts a new worker
    this.worker = null;
    this._progress(false);
    this.status('Loading cancelled.');
  }

  /** @param {any} msg */
  _workerMsg(msg) {
    if (msg.id !== this._loadId) return; // an older load
    if (msg.type === 'progress') this._progress(true, msg.stage, msg.pct);
    else if (msg.type === 'error') { this._progress(false); this._showError(msg.message); }
    else if (msg.type === 'done') {
      this._progress(true, 'Building scene…', 92);
      // Let the progress box paint, then build.
      setTimeout(() => {
        if (msg.id !== this._loadId) return;
        try {
          const keep = this._pendingSession;
          this._setModel(buildModel(msg, { fileName: msg.fileName, units: msg.units }));
          if (keep && this.model) {
            const r = sessionToChanges(this.model, keep);
            this.model.apply(r.changes);
            if (r.camera) this.viewer.setCameraState(r.camera);
            this.display.bookmarks = r.bookmarks;
            this.display.renderBookmarks();
          }
          const secs = ((performance.now() - this._loadStart) / 1000).toFixed(1);
          const tris = this.model ? this.model.geometries.reduce((s, g) => s + g.triangles.length / 3 * g.users, 0) : 0;
          this.status(`Loaded ${msg.fileName} in ${secs} s (${(tris / 1000).toFixed(0)}k triangles, ${this.meshQuality} mesh).`);
        } catch (e) {
          console.error(e);
          this._showError('Could not build the model: ' + /** @type {any} */ (e).message);
        } finally {
          this._progress(false);
        }
      }, 30);
    }
  }

  /** @param {AssemblyModel|null} model */
  _setModel(model) {
    this._cancelPick();
    this.model = model;
    setLengthUnit(model?.units);
    this.stack.clear();
    this.callout = null;
    this.calloutSel = new Set();
    this.selection.ids.clear();
    this.selection.primary = null;
    if (model) {
      model.addEventListener('change', (e) => this._modelChanged(/** @type {CustomEvent} */ (e).detail.changes));
      this.viewer.setModel(model); // disposes the old geometry and materials
    } else {
      this.viewer.clear();
    }
    this.tree.setModel(model);
    this.tree.filter($('treeFilter').value);
    this.display.bookmarks = [];
    this.display.renderBookmarks();
    $('dropHint').hidden = !!model;
    $('stFile').textContent = model ? model.fileName : 'No file';
    $('stUnits').textContent = model ? 'Units: ' + model.units : '';
    $('stParts').textContent = model ? `${model.parts.length} parts, ${model.geometries.length} shapes` : '';
    this.selection.set([]);
    this._renderPanels();
    this._syncToolbar();
  }

  /** File > Close: back to the empty window. */
  closeModel() {
    if (!this.model) return;
    if (!this._confirmReplace('Close')) return;
    this._setModel(null);
    this.lastSource = null;
    this.status('Model closed.');
  }

  /** @param {Change[]} changes */
  _modelChanged(changes) {
    const onlyCallouts = changes.every((c) => c.kind === 'callout' || c.kind === 'calloutObj' || (c.kind === 'global' && (c.key === 'callouts' || c.key === 'labels' || c.key === 'bom')));
    const global = changes.some((c) => c.kind !== 'part');
    if (changes.some((c) => c.kind === 'calloutObj' || c.key === 'callouts')) this._pruneCalloutSel();
    if (onlyCallouts) {
      this.viewer.requestRender(); // callouts are on the overlay only
    } else if (global) {
      this.viewer.updateAll();
      this.tree.refreshAll();
      this.groupList.render();
    } else {
      const ids = new Set(changes.map((c) => c.id));
      this.viewer.updateParts(ids);
      this.tree.refreshRows(ids);
    }
    this._syncToolbar();
    if (this._dragging) this.props.syncOffset(); // fast path: no panel rebuild during a drag
    else if (!this._liveEditing) this._schedulePanels();
  }

  _schedulePanels() {
    if (this._panelsPending) return;
    this._panelsPending = true;
    requestAnimationFrame(() => {
      this._panelsPending = false;
      this._renderPanels();
    });
  }

  /** Rebuild the visible tab of each pane. Not while the user types in it. */
  _renderPanels() {
    /** Is there typed text, not yet applied, in this tab? @param {string} tab */
    const typing = (tab) => {
      const el = $('tab-' + tab);
      const a = /** @type {any} */ (document.activeElement);
      return !!(a && el.contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /text|number|search/.test(a.type))) && a.value !== a.defaultValue);
    };
    const tab = this.tab || 'part';
    if (!typing(tab)) {
      if (tab === 'part') this.props.render();
      else if (tab === 'explode') this.explodePanel.render();
      else if (tab === 'display') this.display.render();
      else if (tab === 'camera') this.display.renderCamera();
      else if (tab === 'section') this.sectionPanel.render();
    }
    const lt = this.leftTab || 'parts';
    if (!typing(lt)) {
      if (lt === 'callouts') this.calloutPanel.render();
      else if (lt === 'bom') this.bomPanel.render();
    }
    this.groupList.render();
  }

  // ------------------------------------------------------------ editing helpers

  /** Do a property change as one undoable command. @param {string} label @param {Change[]} changes */
  change(label, changes) {
    if (!this.model || !changes.length) return;
    this._stopPlay('commit');
    this.stack.execute(new SetPropsCommand(this.model, label, changes));
  }

  /**
   * Live edit: preview many times, then commit one command.
   * @param {string} label
   */
  liveEdit(label) {
    /** @type {Change[]|null} */ let before = null;
    return {
      /** @param {Change[]} changes */
      preview: (changes) => {
        if (!this.model) return;
        if (!before) { before = changes.map((c) => ({ ...c, value: this.model?.read(c) })); this._liveEditing = true; }
        this.model.apply(changes);
      },
      /** @param {Change[]} changes */
      commit: (changes) => {
        if (!this.model) return;
        if (!before) before = changes.map((c) => ({ ...c, value: this.model?.read(c) }));
        this.model.apply(changes);
        this.stack.push(new SetPropsCommand(this.model, label, changes, before));
        before = null;
        this._liveEditing = false;
        this._schedulePanels();
      },
      /** Go back to the values before the preview (no undo step). */
      cancel: () => {
        if (this.model && before) this.model.apply(before);
        before = null;
        this._liveEditing = false;
        this._schedulePanels();
      },
    };
  }

  /**
   * Color button wired to an undoable model change.
   * @param {string} label @param {string} value @param {(hex: string) => Change[]} make
   * @param {any} [auto] see colorField
   */
  colorEdit(label, value, make, auto, distinct) {
    const le = this.liveEdit(label);
    return colorField(value, { preview: (x) => le.preview(make(x)), commit: (x) => le.commit(make(x)), cancel: le.cancel, auto, ...(distinct || {}) });
  }

  /**
   * Set the explode mode of units. Distance mode starts from the automatic distance, so the part does not jump.
   * @param {any[]} units @param {string} mode
   */
  setExplodeMode(units, mode) {
    const m = this.model;
    if (!m) return;
    this.change('Explode mode', units.flatMap((x) => {
      const ref = { kind: /** @type {any} */ ('center' in x ? 'part' : 'group'), id: x.id };
      return [{ ...ref, key: 'explodeDir', value: mode },
        ...(mode === 'dist' && (x.explodeDist === null || x.explodeDist === undefined) ? [{ ...ref, key: 'explodeDist', value: m.explodeTarget(x) }] : [])];
    }));
  }

  /**
   * Make the current places the exploded places: drag parts where you want them, then use this.
   * The move goes into the explode distance (offset becomes 0), so Explode 0 % is assembled and
   * the slider moves the parts to these places.
   * @param {any[]|null} units null = all units that are moved now
   */
  setExplodeFromCurrent(units = null) {
    const m = this.model;
    if (!m) return;
    const all = new Set(m.parts.map((p) => m.unitOf(p)));
    const list = units || [...all].filter((u) => Math.abs(u.offset + m.explodeOffset(u)) > 1e-9);
    if (!list.length) { this.status('No moved parts. Drag parts to their exploded places first.'); return; }
    let toFull = false;
    /** @type {Change[]} */
    const ch = [];
    for (const u of list) {
      const ref = { kind: /** @type {any} */ ('center' in u ? 'part' : 'group'), id: u.id };
      const t = m.explodeT(u);
      const total = u.offset + m.explodeOffset(u);
      const dist = t > 1e-3 ? total / t : u.offset;
      if (t <= 1e-3) toFull = true;
      ch.push({ ...ref, key: 'explodeDir', value: 'dist' }, { ...ref, key: 'explodeDist', value: dist }, { ...ref, key: 'offset', value: 0 });
    }
    this.change(list.length > 1 ? 'Set exploded places' : 'Set exploded place', ch);
    this.status(`${list.length} exploded place${list.length > 1 ? 's' : ''} set.` + (toFull ? ' Explode 100 % shows them; 0 % is assembled.' : ''));
  }

  /** Give parts colors that differ from the parts near them (one undo step). @param {string[]} ids */
  autoColor(ids) {
    const m = this.model;
    if (!m || !ids.length) return;
    const cols = distinctColors(m, ids);
    this.change(ids.length > 1 ? 'Auto colors' : 'Auto color', ids.map((id, i) => ({ kind: 'part', id, key: 'color', value: cols[i] })));
  }

  /** Slider/picker: preview on 'input', one command on 'change'. @param {HTMLInputElement} input @param {string} label @param {() => Change[]} make */
  live(input, label, make) {
    const le = this.liveEdit(label);
    input.addEventListener('input', () => le.preview(make()));
    input.addEventListener('change', () => le.commit(make()));
  }

  /** Change part of a settings object (labels, section, traces). @param {string} label @param {string} key @param {object} patch */
  setGlobal(label, key, patch) {
    if (!this.model) return;
    this.change(label, [{ kind: 'global', id: '', key, value: { ...clone(this.model.globals[key]), ...patch } }]);
  }

  /** View options (edges, quality) are not undoable; they are kept for the next start. */
  setViewOption(o) {
    this.viewer.setOptions(o);
    const vo = this.viewer.options;
    const keep = {};
    for (const k of ['edges', 'tangentEdges', 'edgeWidth', 'edgeColor', 'helpers', 'supersample', 'projection', 'showPlanes', 'fixedScale', 'scaleA', 'scaleB', 'dpi']) keep[k] = vo[k];
    writePref('viewOptions', JSON.stringify(keep));
    this._syncToolbar();
    this._schedulePanels();
  }

  /** @param {string} css '' = theme default */
  setViewBackground(css) {
    this.viewBg = css;
    writePref('viewBg', css);
    this.viewer.setBackground(css || THEME_BG[document.documentElement.dataset.theme || 'classic']);
    this._schedulePanels();
  }

  /** Unique moving units (parts or groups) of the selection. */
  selectedUnits() {
    const m = this.model;
    if (!m) return [];
    const out = new Set();
    for (const id of this.selection.ids) { const p = m.partById.get(id); if (p) out.add(m.unitOf(p)); }
    return [...out];
  }

  /** @param {string[]} ids @param {boolean} v */
  setVisible(ids, v) {
    this.change(v ? 'Show' : 'Hide', ids.map((id) => ({ kind: 'part', id, key: 'visible', value: v })));
  }

  isolate() {
    const m = this.model;
    if (!m || !this.selection.ids.size) return;
    this.change('Isolate', m.parts.map((p) => ({ kind: 'part', id: p.id, key: 'visible', value: this.selection.has(p.id) })));
  }

  showAll() {
    const m = this.model;
    if (m) this.change('Show all', m.parts.map((p) => ({ kind: 'part', id: p.id, key: 'visible', value: true })));
  }

  resetSelected() {
    const m = this.model;
    if (m && this.selection.ids.size) this.change('Reset selected', m.resetChanges([...this.selection.ids]));
  }

  resetAll() {
    const m = this.model;
    if (m) this.change('Reset all', m.resetAllChanges());
  }

  /** All edits back to the state after loading (one undo step). */
  resetSession() {
    const m = this.model;
    if (!m) return;
    this.change('Reset session', m.resetSessionChanges());
    this.status('Session reset. Undo (Ctrl+Z) brings the edits back.');
  }

  /** Part colors, group colors and the scheme back to the defaults (one undo step). */
  resetColors() {
    const m = this.model;
    if (!m) return;
    this.change('Reset colors', [
      ...m.parts.map((p) => /** @type {Change} */ ({ kind: 'part', id: p.id, key: 'color', value: null })),
      ...[...m.groups.keys()].map((g) => /** @type {Change} */ ({ kind: 'group', id: g, key: 'color', value: null })),
      { kind: 'global', id: '', key: 'colorScheme', value: 'step' },
    ]);
  }

  /** Remove the own color of these parts (null = all parts); they use the group color or the scheme. @param {string[]|null} ids */
  clearPartColors(ids = null) {
    const m = this.model;
    if (!m) return;
    const list = (ids ? ids.map((id) => m.partById.get(id)) : m.parts).filter((p) => p && p.color);
    if (!list.length) { this.status('No part colors to clear.'); return; }
    this.change(ids ? 'Clear part colors' : 'Clear all part colors',
      list.map((p) => /** @type {Change} */ ({ kind: 'part', id: /** @type {any} */ (p).id, key: 'color', value: null })));
    this.status(`${list.length} part color${list.length > 1 ? 's' : ''} cleared.`);
  }

  /** @param {string[]} ids @param {boolean} value @param {string[]|null} [onlyThese] if given: these true, the others false */
  setCut(ids, value, onlyThese = null) {
    const set = onlyThese ? new Set(onlyThese) : null;
    this.change('Section parts', ids.map((id) => ({ kind: 'part', id, key: 'cut', value: set ? set.has(id) : value })));
  }

  /** Section on/off (S): remembers which planes were on. */
  toggleSection() {
    const m = this.model;
    if (!m) return;
    const s = m.globals.section;
    if (s.planes.some((p) => p.on)) {
      this._lastPlanes = s.planes.map((p) => p.on);
      this.setGlobal('Section off', 'section', { planes: s.planes.map((p) => ({ ...p, on: false })) });
    } else {
      const on = this._lastPlanes || [false, false, true];
      this.setGlobal('Section on', 'section', { planes: s.planes.map((p, i) => ({ ...p, on: on[i] })) });
    }
  }

  /** Show or hide all callouts (toolbar Labels, L). */
  toggleLabels() {
    const m = this.model;
    if (!m) return;
    this.setGlobal(m.globals.labels.show === false ? 'Show callouts' : 'Hide callouts', 'labels', { show: m.globals.labels.show === false });
  }

  createGroup() {
    const m = this.model;
    if (!m || !this.selection.ids.size) { this.status('Select parts first.'); return; }
    const ids = [...this.selection.ids];
    const id = m.newGroupId();
    const first = m.partById.get(this.selection.primary || ids[0]);
    const n = m.groups.size + 1;
    const group = {
      id, name: 'Group ' + n, color: null,
      axis: first ? clone(m.unitOf(first).axis) : defaultAxis(),
      offset: 0, explodeDir: 'auto', explodeDist: null, explodeStep: 0,
    };
    // A group axis 'auto' uses the first member's PCA axis.
    this.change('Make group', [
      { kind: 'groupObj', id, key: '*', value: group },
      ...ids.map((pid) => /** @type {Change} */ ({ kind: 'part', id: pid, key: 'group', value: id })),
    ]);
  }

  /** @param {string} gid */
  removeGroup(gid) {
    const m = this.model;
    if (!m) return;
    this.change('Remove group', [
      ...m.membersOf(gid).map((p) => /** @type {Change} */ ({ kind: 'part', id: p.id, key: 'group', value: null })),
      { kind: 'groupObj', id: gid, key: '*', value: null },
    ]);
  }

  /** @param {string[]} ids @param {string|null} gid */
  setGroup(ids, gid) {
    this.change(gid ? 'Add to group' : 'Remove from group', ids.map((id) => ({ kind: 'part', id, key: 'group', value: gid })));
  }

  saveSession() {
    return serializeSession(/** @type {AssemblyModel} */ (this.model), {
      camera: this.viewer.getCameraState(), bookmarks: this.display.bookmarks,
    });
  }

  /** @param {any} json */
  loadSession(json) {
    const m = this.model;
    if (!m) { this.status('Open the model first, then load its session.'); return; }
    const r = sessionToChanges(m, json);
    this.change('Load session', r.changes);
    if (r.camera) this.viewer.setCameraState(r.camera);
    this.display.bookmarks = r.bookmarks;
    this.display.renderBookmarks();
    const warn = json.model && json.model !== m.fileName ? ` (saved for "${json.model}")` : '';
    this.status(`Session loaded${warn}: ${r.matched} parts matched` + (r.missing.length ? `, ${r.missing.length} not found` : '') + '.'
      + (r.newer ? ' The file is from a newer version: settings this version does not know were skipped.' : ''));
  }

  // ------------------------------------------------------------ 3D picking

  /** @param {any} hit @param {PointerEvent} e */
  _click3d(hit, e) {
    if (this.pick) { this._handlePick(hit); return; }
    if (!e.ctrlKey && !e.metaKey) this.clearCallout();
    if (!hit) { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) this.selection.clear(); return; }
    if (e.ctrlKey || e.metaKey) this.selection.toggle(hit.partId);
    else if (e.shiftKey) this.selection.add([hit.partId]);
    else this.selection.set([hit.partId], hit.partId);
  }

  /** @param {'points'|'face'|'normal'} kind */
  startPick(kind) {
    if (kind !== 'normal' && !this.selection.ids.size) { this.status('Select a part first.'); return; }
    if (!this.model) return;
    this.pick = { kind, points: [] };
    this._pickHint(kind === 'points' ? 'Click the first point (Esc: cancel)'
      : kind === 'normal' ? 'Normal To: click a flat face (or a round face for its axis). Esc: cancel'
        : 'Click a flat or round face (Esc: cancel)');
  }

  /** Model frame: up axis and front direction for standard views and the view cube. @param {number[]} up @param {number[]} front */
  setFrame(up, front) {
    this.change('View frame', [{ kind: 'global', id: '', key: 'viewFrame', value: { up, front } }]);
    this.viewer.setView('iso');
  }

  /** Use the current view direction as Front (projected normal to up, snapped if near an axis). */
  frameFrontFromView() {
    const m = this.model;
    if (!m) return;
    const up = m.globals.viewFrame.up;
    const d = this.viewer.viewDir().toArray();
    const dot = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
    let f = [d[0] - dot * up[0], d[1] - dot * up[1], d[2] - dot * up[2]];
    const l = Math.hypot(...f);
    if (l < 1e-6) { this.status('Look from the side first (not from the top).'); return; }
    f = f.map((v) => v / l);
    const k = f.map(Math.abs).indexOf(Math.max(...f.map(Math.abs)));
    if (Math.abs(f[k]) > Math.cos((5 * Math.PI) / 180)) f = f.map((v, i) => (i === k ? Math.sign(v) : 0));
    this.setFrame(up, f);
  }

  _cancelPick() { this.pick = null; $('pickHint').hidden = true; }

  /** @param {string} t */
  _pickHint(t) { $('pickHint').textContent = t; $('pickHint').hidden = false; }

  /** @param {any} hit */
  _handlePick(hit) {
    const m = this.model;
    if (!m || !this.pick || !hit) return;
    const part = m.partById.get(hit.partId);
    if (!part) return;
    let dir = null;
    if (this.pick.kind === 'normal') {
      if (hit.faceIndex < 0) { this.status('Click a face of a part.'); return; }
      const r = axisFromFace(m.geometries[part.geometry], part.quat, hit.faceIndex);
      this._cancelPick();
      if (!r) return;
      this.viewer.lookAlong(r.dir);
      this.status(`Normal to ${r.kind} face.`);
      return;
    }
    if (this.pick.kind === 'points') {
      // Rest positions: the axis does not depend on current moves.
      const p = sub(hit.point.toArray(), m.displacement(part));
      this.pick.points.push(p);
      if (this.pick.points.length < 2) { this._pickHint('Click the second point'); return; }
      const ax = axisFromTwoPoints(/** @type {any} */ (this.pick.points[0]), /** @type {any} */ (this.pick.points[1]));
      if (!ax) { this.status('The two points are the same. Try again.'); this.pick.points = []; return; }
      dir = ax.dir;
    } else {
      if (hit.faceIndex < 0) { this.status('Click a face of a part (not a section cap).'); return; }
      const r = axisFromFace(m.geometries[part.geometry], part.quat, hit.faceIndex);
      if (!r || r.kind === 'other') { this.status('Face is not flat or round. Pick another face.'); return; }
      dir = r.dir;
      this.status(`Axis from ${r.kind} face.`);
    }
    this._cancelPick();
    const units = this.selectedUnits();
    this.change('Custom axis', units.map((u) => ({
      kind: /** @type {any} */ ('center' in u ? 'part' : 'group'), id: u.id, key: 'axis',
      value: { mode: 'custom', dir, origin: null, flip: false },
    })));
  }

  // ------------------------------------------------------------ callouts

  /**
   * Select a callout. Its parts get selected too (they glow).
   * @param {string|null} id
   * @param {{add?: boolean, focus?: 'show'|'select'|null}} [o] add: Ctrl+click (add or remove);
   *   focus: open the Callout box in the Part tab with the text box focused
   */
  selectCallout(id, o = {}) {
    const m = this.model;
    const c = id && m ? m.calloutById(id) : null;
    if (!m || !c || !id) { this.clearCallout(); return; }
    if (o.add) {
      if (this.calloutSel.has(id)) {
        this.calloutSel.delete(id);
        if (this.callout === id) this.callout = [...this.calloutSel].pop() ?? null;
      } else { this.calloutSel.add(id); this.callout = id; }
    } else {
      this.calloutSel = new Set([id]);
      this.callout = id;
    }
    const ids = [...this.calloutSel].flatMap((x) => m.calloutById(x)?.targets.map((t) => t.part) || []);
    this.selection.set([...new Set(ids)]);
    if (o.focus) {
      this._focusCallout = o.focus;
      this._revealCallout = id; // the Callouts list scrolls to its row
      this.showTab('part', false);
      this.showTab('callouts', false);
    }
    this._schedulePanels();
    this.viewer.requestRender();
  }

  /** Select a list of callouts (no tab change). @param {string[]} ids */
  selectCallouts(ids) {
    this.calloutSel = new Set(ids);
    this.callout = ids[0] ?? null;
    this._schedulePanels();
    this.viewer.requestRender();
  }

  clearCallout() {
    if (!this.callout && !this.calloutSel.size) return;
    this.callout = null;
    this.calloutSel = new Set();
    this._schedulePanels();
    this.viewer.requestRender();
  }

  /** Drop deleted callouts from the callout selection (after undo, for example). */
  _pruneCalloutSel() {
    const m = this.model;
    if (!m) return;
    for (const id of [...this.calloutSel]) if (!m.calloutById(id)) this.calloutSel.delete(id);
    if (this.callout && !m.calloutById(this.callout)) this.callout = [...this.calloutSel].pop() ?? null;
  }

  /** n new callout ids. @param {number} n */
  _newCalloutIds(n) {
    const m = /** @type {AssemblyModel} */ (this.model);
    const base = calloutNum(m.newCalloutId());
    return Array.from({ length: n }, (_, i) => 'c' + (base + i));
  }

  /**
   * Add callouts in one undo step (callouts are turned on if they were off).
   * @param {string} label @param {import('./callouts.js').Callout[]} list
   */
  addCallouts(label, list) {
    const m = this.model;
    if (!m || !list.length) return;
    /** @type {Change[]} */
    const ch = list.map((c) => ({ kind: 'calloutObj', id: c.id, key: '*', value: c }));
    if (m.globals.labels.show === false) ch.push({ kind: 'global', id: '', key: 'labels', value: { ...m.globals.labels, show: true } });
    this.change(label, ch);
  }

  /** Part ids grouped by source name (BOM item), in tree order. @param {string[]} ids @returns {string[][]} */
  _byItem(ids) {
    const m = /** @type {AssemblyModel} */ (this.model);
    const set = new Set(ids);
    /** @type {Map<string, string[]>} */
    const g = new Map();
    for (const p of m.parts) if (set.has(p.id)) { const l = g.get(p.srcName) || []; l.push(p.id); g.set(p.srcName, l); }
    return [...g.values()];
  }

  /**
   * One callout for the selected parts. Balloon style: one balloon per BOM item.
   * @param {{focus?: boolean}} [o]
   */
  labelSelected(o = {}) {
    const m = this.model;
    if (!m) return;
    const ids = [...this.selection.ids];
    if (!ids.length) { this.status('Select parts first.'); return; }
    const style = m.globals.labels.box || 'box';
    const groups = style === 'balloon' ? this._byItem(ids) : [m.parts.filter((p) => this.selection.has(p.id)).map((p) => p.id)];
    const newIds = this._newCalloutIds(groups.length);
    const list = groups.map((g, i) => newCallout(newIds[i], g, { style }));
    this.addCallouts(list.length > 1 ? `Label selected (${list.length} balloons)` : 'Label selected', list);
    this.selectCallouts(newIds);
    if (o.focus) { this._focusCallout = 'select'; this._revealCallout = this.callout; this.showTab('part', false); this.showTab('callouts', false); }
  }

  /** Callouts for all visible parts that have none. @param {'part'|'item'} per */
  addCalloutsForVisible(per) {
    const m = this.model;
    if (!m) return;
    const ids = m.parts.filter((p) => p.visible && !m.calloutsOf(p.id).length).map((p) => p.id);
    if (!ids.length) { this.status('All visible parts have a callout.'); return; }
    const groups = per === 'item' ? this._byItem(ids) : ids.map((id) => [id]);
    const style = m.globals.labels.box || 'box';
    const newIds = this._newCalloutIds(groups.length);
    this.addCallouts(per === 'item' ? 'Callouts per item' : 'Callouts per part', groups.map((g, i) => newCallout(newIds[i], g, { style })));
    this.status(`${groups.length} callout${groups.length > 1 ? 's' : ''} added.`);
  }

  /** Change BOM settings as one undo step. @param {string} label @param {Partial<import('./bom.js').BomSettings>} patch */
  setBom(label, patch) {
    const m = this.model;
    if (m) this.change(label, [{ kind: 'global', id: '', key: 'bom', value: normalizeBom({ ...m.globals.bom, ...patch }) }]);
  }

  /** Item numbers 1..n in the table order (other overrides stay). */
  renumberBom() {
    const m = this.model;
    if (!m) return;
    this.setBom('Renumber BOM', renumber(m.globals.bom, m.bomItems()));
  }

  /** One balloon per BOM item (items that have a balloon already get no new one). */
  balloonAllItems() {
    const m = this.model;
    if (!m) return;
    const has = new Set((m.globals.callouts || []).filter((c) => c.style === 'balloon').flatMap((c) => c.targets.map((t) => t.part)));
    const groups = this._byItem(m.parts.map((p) => p.id)).filter((g) => !g.some((id) => has.has(id)));
    if (!groups.length) { this.status('Every item has a balloon.'); return; }
    const newIds = this._newCalloutIds(groups.length);
    this.addCallouts('Balloon all items', groups.map((g, i) => newCallout(newIds[i], g, { style: 'balloon' })));
    this.status(`${groups.length} balloon${groups.length > 1 ? 's' : ''} added.`);
  }

  /** @param {string[]} ids */
  deleteCallouts(ids) {
    const m = this.model;
    if (!m || !ids.length) return;
    this.change(ids.length > 1 ? 'Delete callouts' : 'Delete callout', ids.map((id) => ({ kind: 'calloutObj', id, key: '*', value: null })));
  }

  /** @param {string} id @param {string} key @param {any} value @param {string} label */
  setCallout(id, key, value, label) {
    this.change(label, [{ kind: 'callout', id, key, value }]);
  }

  /** @param {string} id @param {string[]} partIds */
  addCalloutTargets(id, partIds) {
    const c = this.model?.calloutById(id);
    if (!c) return;
    const have = new Set(c.targets.map((t) => t.part));
    const add = partIds.filter((p) => !have.has(p)).map((part) => ({ part, anchor: null }));
    if (add.length) this.setCallout(id, 'targets', [...c.targets, ...add], 'Add callout parts');
  }

  /** @param {string} id @param {string[]} partIds */
  removeCalloutTargets(id, partIds) {
    const c = this.model?.calloutById(id);
    if (!c) return;
    const del = new Set(partIds);
    const keep = c.targets.filter((t) => !del.has(t.part));
    if (keep.length === c.targets.length) return;
    /** @type {Change[]} */
    const ch = [{ kind: 'callout', id, key: 'targets', value: keep }];
    // A callout without parts keeps its place as a free text box.
    if (!keep.length && !c.free) {
      const it = this.annotations.layout().find((x) => x.id === id);
      const { w, h } = this.annotations.size();
      ch.push({ kind: 'callout', id, key: 'free', value: it ? [it.cx / w, it.cy / h] : [0.5, 0.12] });
    }
    this.change('Remove callout parts', ch);
  }

  /** Change that puts a laid-out callout box center at (cx, cy). @param {import('./annotations.js').CalloutItem} it @param {number} cx @param {number} cy @returns {Change} */
  _centerChange(it, cx, cy) {
    if (it.free) {
      const { w, h } = this.annotations.size();
      return { kind: 'callout', id: it.id, key: 'free', value: [cx / Math.max(1, w), cy / Math.max(1, h)] };
    }
    return { kind: 'callout', id: it.id, key: 'off', value: [cx - it.gx, cy - it.gy] };
  }

  /** Laid-out boxes of the selected callouts. */
  _selectedItems() {
    return this.annotations.layout().filter((it) => this.calloutSel.has(it.id));
  }

  /** @param {'left'|'right'|'top'|'bottom'} side */
  alignCallouts(side) {
    const items = this._selectedItems();
    if (items.length < 2) { this.status('Select 2 or more callouts (Ctrl+click).'); return; }
    const pos = alignBoxes(items, side);
    this.change('Align callouts', items.map((it, i) => this._centerChange(it, pos[i].x + it.w / 2, pos[i].y + it.h / 2)));
  }

  /** @param {'h'|'v'} axis */
  distributeCallouts(axis) {
    const items = this._selectedItems();
    if (items.length < 3) { this.status('Select 3 or more callouts (Ctrl+click).'); return; }
    const pos = distributeBoxes(items, axis);
    this.change('Distribute callouts', items.map((it, i) => this._centerChange(it, pos[i].x + it.w / 2, pos[i].y + it.h / 2)));
  }

  /** Move the selected callouts (or else all automatic ones) apart so the boxes do not overlap. */
  arrangeCallouts() {
    const items = this.annotations.layout();
    const sel = this.calloutSel.size > 0;
    const boxes = items.map((it) => ({ x: it.x, y: it.y, w: it.w + it.qw, h: it.h, movable: sel ? this.calloutSel.has(it.id) : !it.c.off && !it.free }));
    const pos = arrangeBoxes(boxes);
    /** @type {Change[]} */
    const ch = [];
    items.forEach((it, i) => {
      if (boxes[i].movable && (Math.abs(pos[i].x - it.x) > 0.01 || Math.abs(pos[i].y - it.y) > 0.01)) ch.push(this._centerChange(it, pos[i].x + it.w / 2, pos[i].y + it.h / 2));
    });
    if (!ch.length) { this.status('No overlap.'); return; }
    this.change('Arrange callouts', ch);
  }

  /** Pointer down on a callout or an anchor handle. Returns true if a callout took the pointer. @param {PointerEvent} e */
  _calloutDown(e) {
    const m = this.model;
    if (!m) return false;
    const hit = this.annotations.hit(e.clientX, e.clientY);
    if (!hit) return false;
    if (hit.kind === 'bom') return this._bomDown(e, hit.box);
    const it = hit.item;
    const id = it.id;
    const c0 = clone(m.calloutById(id));
    if (!c0) return false;
    const el = this.viewer.renderer.domElement;
    el.setPointerCapture(e.pointerId);
    let moved = false;
    const others = this.annotations.items.filter((x) => x.id !== id);
    const edges = { xs: others.map((o) => o.x), ys: others.map((o) => o.y) };
    const keys = hit.kind === 'label' ? [it.free ? 'free' : 'off'] : ['targets', 'off'];
    const move = (/** @type {PointerEvent} */ ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      this._liveEditing = true; // no panel rebuild on every move (one at the end)
      if (hit.kind === 'label') {
        let x = it.x + dx, y = it.y + dy;
        const G = m.globals.labels;
        // Snap to the grid and to other callouts' left/top edges. Alt: free.
        if (G.snap !== false && !ev.altKey) ({ x, y } = snapBox(x, y, edges, G.grid ?? 8));
        m.apply([this._centerChange(it, x + it.w / 2, y + it.h / 2)]);
      } else {
        const a = /** @type {any} */ (hit.anchor);
        const p = m.partById.get(a.partId);
        const pt = p && this.viewer.pickOnPart(a.partId, ev.clientX, ev.clientY);
        if (!p || !pt) return;
        const targets = c0.targets.map((t, i) => (i === a.i ? { ...t, anchor: m.localAnchor(p, [pt.x, pt.y, pt.z]) } : t));
        /** @type {Change[]} */
        const ch = [{ kind: 'callout', id, key: 'targets', value: targets }];
        if (!c0.free) {
          // The box stays where it is on the screen: the anchor centroid moves.
          const a2 = this.viewer.project([pt.x, pt.y, pt.z]);
          const n = it.anchors.length;
          ch.push({ kind: 'callout', id, key: 'off', value: [it.cx - (it.gx + (a2.x - a.ax) / n), it.cy - (it.gy + (a2.y - a.ay) / n)] });
        }
        m.apply(ch);
      }
    };
    const up = (/** @type {PointerEvent} */ ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const before = keys.map((key) => ({ kind: /** @type {const} */ ('callout'), id, key, value: clone(c0[key]) }));
      if (moved) this._liveEditing = false;
      if (moved) {
        if (ev.type === 'pointercancel') { m.apply(before); return; }
        const now = /** @type {any} */ (m.calloutById(id));
        this.stack.push(new SetPropsCommand(m, hit.kind === 'label' ? 'Move callout' : 'Move callout anchor',
          keys.map((key) => ({ kind: 'callout', id, key, value: clone(now[key]) })), before));
        this._schedulePanels();
      } else if (ev.ctrlKey || ev.metaKey) this.selectCallout(id, { add: true });
      else this.selectCallout(id, { focus: 'show' });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return true;
  }

  /** Drag the BOM table in the view (one undo step). @param {PointerEvent} e @param {{x: number, y: number}} box */
  _bomDown(e, box) {
    const m = /** @type {AssemblyModel} */ (this.model);
    const before = [{ kind: /** @type {const} */ ('global'), id: '', key: 'bom', value: clone(m.globals.bom) }];
    const el = this.viewer.renderer.domElement;
    el.setPointerCapture(e.pointerId);
    const { w: W, h: H } = this.annotations.size();
    let moved = false;
    const move = (/** @type {PointerEvent} */ ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      this._liveEditing = true;
      m.apply([{ kind: 'global', id: '', key: 'bom', value: { ...clone(m.globals.bom), pos: [(box.x + dx) / W, (box.y + dy) / H] } }]);
    };
    const up = (/** @type {PointerEvent} */ ev) => {
      if (ev.pointerId !== e.pointerId) return;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (!moved) return;
      this._liveEditing = false;
      if (ev.type === 'pointercancel') { m.apply(before); return; }
      this.stack.push(new SetPropsCommand(m, 'Move BOM table', [{ kind: 'global', id: '', key: 'bom', value: clone(m.globals.bom) }], before));
      this._schedulePanels();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return true;
  }

  _wireCalloutEditing() {
    const el = this.viewer.renderer.domElement;
    // Cursor: move over callouts, crosshair over anchor handles.
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      const hit = this.model && (this.annotations.items.length || this.annotations.bomBox) ? this.annotations.hit(e.clientX, e.clientY) : null;
      el.style.cursor = hit ? (hit.kind === 'anchor' ? 'crosshair' : 'move') : '';
    });
    // Double-click a callout: edit its text with all text selected.
    el.addEventListener('dblclick', (e) => {
      const hit = this.annotations.hit(e.clientX, e.clientY);
      if (hit && hit.kind === 'label') this.selectCallout(hit.item.id, { focus: 'select' });
    });
  }

  // ------------------------------------------------------------ UI wiring

  _buildMenus() {
    const has = () => !!this.model;
    const sel = () => !!this.model && this.selection.ids.size > 0;
    const vo = this.viewer.options;
    const plane = (i, n) => ({ label: `Plane ${n}`, enabled: has, checked: () => !!this.model && this.model.globals.section.planes[i].on,
      action: () => { const ps = clone(/** @type {any} */ (this.model).globals.section.planes); ps[i].on = !ps[i].on; this.setGlobal(`Section ${n}`, 'section', { planes: ps }); } });
    const q = (val, t) => ({ label: 'Mesh: ' + t, checked: () => this.meshQuality === val, action: () => this.setMeshQuality(/** @type {any} */ (val)) });
    new MenuBar($('menubar'), [
      { title: 'File', items: [
        { label: 'Open STEP…', key: 'Ctrl+O', action: () => $('fileInput').click() },
        { label: 'Load sample assembly', action: () => this.loadSample() },
        { label: 'Reload file', enabled: () => this.canReload(), action: () => this.reload() },
        q('draft', 'draft (fast)'), q('normal', 'normal'), q('fine', 'fine (smooth fillets)'),
        { label: 'Close model', enabled: has, action: () => this.closeModel() },
        '-',
        { label: 'Save session…', key: 'Ctrl+S', enabled: has, action: () => this.sessionPanel.save() },
        { label: 'Load session…', enabled: has, action: () => this.sessionPanel.input.click() },
        { label: 'Reset session (undo all edits)', enabled: has, action: () => this.resetSession() },
        '-',
        { label: 'Capture screenshot', key: 'P', enabled: has, action: () => this.capture.capture() },
        { label: 'Download all screenshots (ZIP)', enabled: () => this.capture.shots.length > 0, action: () => this.capture.downloadZip() },
        { label: 'Record explode video', enabled: has, action: () => this.capture.record() },
        '-',
        { label: 'Exit', action: () => this.quit() },
      ] },
      { title: 'Edit', items: [
        { label: 'Undo', key: 'Ctrl+Z', enabled: () => this.stack.canUndo, action: () => this.stack.undo() },
        { label: 'Redo', key: 'Ctrl+Y', enabled: () => this.stack.canRedo, action: () => this.stack.redo() },
        '-',
        { label: 'Select all', key: 'Ctrl+A', enabled: has, action: () => this.model && this.selection.set(this.model.parts.map((p) => p.id)) },
        { label: 'Select none', key: 'Esc', enabled: sel, action: () => this.selection.clear() },
        { label: 'Invert selection', enabled: has, action: () => this.model && this.selection.set(this.model.parts.filter((p) => !this.selection.has(p.id)).map((p) => p.id)) },
        '-',
        { label: 'Hide selected', key: 'H', enabled: sel, action: () => this.setVisible([...this.selection.ids], false) },
        { label: 'Show all', key: 'Shift+H', enabled: has, action: () => this.showAll() },
        { label: 'Isolate selected', key: 'I', enabled: sel, action: () => this.isolate() },
        { label: 'Group selected', enabled: sel, action: () => this.createGroup() },
        '-',
        { label: 'Reset selected positions', enabled: sel, action: () => this.resetSelected() },
        { label: 'Reset all positions', enabled: has, action: () => this.resetAll() },
        { label: 'Auto color selected (distinct)', enabled: sel, action: () => this.autoColor([...this.selection.ids]) },
        { label: 'Auto color all parts (distinct)', enabled: has, action: () => this.model && this.autoColor(this.model.parts.map((p) => p.id)) },
        { label: 'Clear part colors (selected)', enabled: sel, action: () => this.clearPartColors([...this.selection.ids]) },
        { label: 'Clear all part colors', enabled: has, action: () => this.clearPartColors() },
        { label: 'Reset all colors', enabled: has, action: () => this.resetColors() },
      ] },
      { title: 'View', items: [
        { label: 'View selector cube', key: 'Space', enabled: has, action: () => this.viewCube.toggle() },
        { label: 'Fit', key: 'F', enabled: has, action: () => $('btnFit').click() },
        { label: 'Normal to face…', enabled: has, action: () => this.startPick('normal') },
        { label: 'Perspective', checked: () => vo.projection === 'persp' && !vo.fixedScale, action: () => this.setViewOption({ projection: 'persp', fixedScale: false }) },
        { label: 'Orthographic', checked: () => vo.projection === 'ortho' || vo.fixedScale, action: () => this.setViewOption({ projection: 'ortho' }) },
        { label: 'Fixed image scale', checked: () => vo.fixedScale, action: () => this.setViewOption({ fixedScale: !vo.fixedScale, projection: 'ortho' }) },
        '-',
        ...['Front', 'Back', 'Left', 'Right', 'Top', 'Bottom', 'Iso'].map((v) => ({ label: v + ' view', enabled: has, action: () => this.viewer.setView(/** @type {any} */ (v.toLowerCase())) })),
        '-',
        { label: 'Edges', key: 'E', checked: () => vo.edges, action: () => this.setViewOption({ edges: !vo.edges }) },
        { label: 'Tangent edges', checked: () => vo.tangentEdges, action: () => this.setViewOption({ tangentEdges: !vo.tangentEdges }) },
        { label: 'Axis arrows', checked: () => vo.helpers, action: () => this.setViewOption({ helpers: !vo.helpers }) },
        { label: 'Trace lines', enabled: has, checked: () => !!this.model && this.model.globals.traces.show,
          action: () => this.setGlobal('Traces', 'traces', { show: !this.model?.globals.traces.show }) },
        { label: 'Ghost others', key: 'G', checked: () => this.viewer.ghost, action: () => this._toggleGhost() },
        { label: 'Callouts', key: 'L', enabled: has, checked: () => !!this.model && this.model.globals.labels.show !== false, action: () => this.toggleLabels() },
        '-',
        { label: 'Supersample (smoother)', checked: () => vo.supersample, action: () => this.setViewOption({ supersample: !vo.supersample }) },
        { label: 'Small view cube', checked: () => !!this.viewCube.visible, action: () => this.setCubeVisible(!this.viewCube.visible) },
        { label: 'Axis indicator', checked: () => this.annotations.showTriad, action: () => this.setTriad(!this.annotations.showTriad) },
        { label: 'Show section planes', checked: () => vo.showPlanes, action: () => this.setViewOption({ showPlanes: !vo.showPlanes }) },
        ...THEMES.map((t) => ({ label: 'Theme: ' + t.name, checked: () => document.documentElement.dataset.theme === t.id, action: () => this.applyTheme(t.id) })),
      ] },
      { title: 'Section', items: [
        { label: 'Section on/off', key: 'S', enabled: has, checked: () => !!this.model && this.model.globals.section.planes.some((p) => p.on), action: () => this.toggleSection() },
        plane(0, 'X'), plane(1, 'Y'), plane(2, 'Z'),
        '-',
        { label: 'Mode: slice', enabled: has, checked: () => this.model?.globals.section.mode === 'slice', action: () => this.setGlobal('Section mode', 'section', { mode: 'slice' }) },
        { label: 'Mode: cutaway (corner)', enabled: has, checked: () => this.model?.globals.section.mode === 'cutaway', action: () => this.setGlobal('Section mode', 'section', { mode: 'cutaway' }) },
        { label: 'Solid caps', enabled: has, checked: () => !!this.model?.globals.section.caps, action: () => this.setGlobal('Section caps', 'section', { caps: !this.model?.globals.section.caps }) },
        '-',
        { label: 'Cut selected parts only', enabled: sel, action: () => this.model && this.setCut(this.model.parts.map((p) => p.id), false, [...this.selection.ids]) },
        { label: 'Cut all parts', enabled: has, action: () => this.model && this.setCut(this.model.parts.map((p) => p.id), true) },
        { label: 'Section settings…', action: () => this.showTab('section') },
      ] },
      { title: 'Help', items: [
        { label: 'Controls…', action: () => $('helpDlg').showModal() },
        { label: 'Unit tests', action: () => window.open('tests.html', '_blank') },
        '-',
        { label: 'Check for updates…', action: () => this.updates.open() },
      ] },
    ]);
  }

  _wireTabs() {
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => this.showTab(/** @type {any} */ (t).dataset.tab)));
    const lt = readPref('ltab');
    this.showTab(LEFT_TABS.includes(/** @type {any} */ (lt)) ? /** @type {string} */ (lt) : 'parts', false);
    const t = readPref('tab');
    this.showTab(t === 'view' ? 'display' : RIGHT_TABS.includes(/** @type {any} */ (t)) ? /** @type {string} */ (t) : 'part', false);
  }

  /**
   * Show a tab. The name says the pane: parts, groups, callouts, bom = left; the others = right.
   * @param {string} tab @param {boolean} [render]
   */
  showTab(tab, render = true) {
    if (tab === 'view') tab = 'display';
    const left = LEFT_TABS.includes(tab);
    if (left) { this.leftTab = tab; writePref('ltab', tab); } else { this.tab = tab; writePref('tab', tab); }
    const names = left ? LEFT_TABS : RIGHT_TABS;
    document.querySelectorAll('.tab').forEach((t) => {
      const n = /** @type {any} */ (t).dataset.tab;
      if (names.includes(n)) t.setAttribute('aria-selected', String(n === tab));
    });
    for (const n of names) { const p = $('tab-' + n); if (p) p.hidden = n !== tab; }
    if (render) this._renderPanels();
  }

  _wireToolbar() {
    const fileInput = h('input', { id: 'fileInput', type: 'file', accept: '.step,.stp,.STEP,.STP', hidden: true });
    document.body.append(fileInput);
    $('btnOpen').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const f = /** @type {HTMLInputElement} */ (fileInput).files?.[0];
      /** @type {HTMLInputElement} */ (fileInput).value = '';
      if (f) this.loadFile(f);
    });
    $('btnSample').addEventListener('click', () => this.loadSample());
    $('btnUndo').addEventListener('click', () => this.stack.undo());
    $('btnRedo').addEventListener('click', () => this.stack.redo());
    $('btnResetAll').addEventListener('click', () => this.resetAll());
    $('btnFit').addEventListener('click', () => this.viewer.fit(this.selection.ids.size ? [...this.selection.ids] : null));
    document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => this.viewer.setView(/** @type {any} */ (b).dataset.view)));
    const sl = $('explode'), num = /** @type {HTMLInputElement} */ ($('explodeNum'));
    // A user move of the slider or the % field stops Play at the value shown (one undo step).
    sl.addEventListener('input', () => this._stopPlay('commit'));
    // A text field (not type=number): the mouse wheel must not change the value.
    num.addEventListener('input', () => {
      if (num.value.trim() === '' || !isFinite(Number(num.value))) return;
      this._stopPlay('commit');
      sl.value = String(Math.min(100, Math.max(0, Math.round(Number(num.value)))));
      sl.dispatchEvent(new Event('input'));
    });
    num.addEventListener('change', () => { sl.dispatchEvent(new Event('change')); num.value = sl.value; });
    num.addEventListener('keydown', (e) => { if (e.key === 'Enter') num.blur(); else if (e.key === 'Escape') { num.value = sl.value; num.blur(); } });
    this.live(sl, 'Explode', () => [{ kind: 'global', id: '', key: 'explode', value: Number(sl.value) / 100 }]);
    $('btnPlay').addEventListener('click', () => this.togglePlay());
    // Undo and redo stop Play first; the value goes back to the one before Play (no extra step).
    for (const name of /** @type {const} */ (['undo', 'redo'])) {
      const run = this.stack[name].bind(this.stack);
      this.stack[name] = () => { this._stopPlay('cancel'); return run(); };
    }
    $('btnCapture').addEventListener('click', () => this.capture.capture());
    $('tbEdges').addEventListener('click', () => this.setViewOption({ edges: !this.viewer.options.edges }));
    $('tbLabels').addEventListener('click', () => this.toggleLabels());
    $('tbSection').addEventListener('click', () => this.toggleSection());
    $('btnErrClose').addEventListener('click', () => { $('errorBox').hidden = true; });
    $('btnCancelLoad').addEventListener('click', () => this.cancelLoad());
    $('btnShowAll').addEventListener('click', () => this.showAll());
    $('btnHide').addEventListener('click', () => this.setVisible([...this.selection.ids], false));
    $('btnIsolate').addEventListener('click', () => this.isolate());
    $('btnGhost').addEventListener('click', () => this._toggleGhost());
    $('nudge').value = String(getNudgeMm());
    $('nudge').addEventListener('change', () => { setNudgeMm(Number($('nudge').value)); this._schedulePanels(); });
    $('btnGroup').addEventListener('click', () => this.createGroup());
    $('treeFilter').addEventListener('input', () => this.tree.filter($('treeFilter').value));
  }

  _syncToolbar() {
    const m = this.model;
    // Old sessions can hold more than 100 %; the UI shows at most 100.
    const pct = String(Math.min(100, Math.round((m?.globals.explode || 0) * 100)));
    $('explode').value = pct;
    $('explodeNum').value = pct;
    $('btnPlay').disabled = !m;
    this.explodePanel.sync(Number(pct));
    $('tbEdges').setAttribute('aria-pressed', String(this.viewer.options.edges));
    $('tbLabels').setAttribute('aria-pressed', String(!!m && m.globals.labels.show !== false));
    $('tbSection').setAttribute('aria-pressed', String(!!m && m.globals.section.planes.some((p) => p.on)));
    $('btnGhost').setAttribute('aria-pressed', String(this.viewer.ghost));
  }

  /** Seconds for one motion (Play and video). Kept per browser. @param {number} s */
  setPlaySeconds(s) {
    if (!(s > 0)) return;
    this.playSeconds = s;
    writePref('playSpeed', String(s));
    this._syncTiming();
  }

  /** Pause at 0 % and 100 % (Play and video). Kept per browser. @param {{on?: boolean, secs?: number}} p */
  setPause(p) {
    if (p.on !== undefined) { this.pauseOn = !!p.on; writePref('pauseOn', this.pauseOn ? '1' : '0'); }
    if (p.secs !== undefined && p.secs >= 0) { this.pauseSecs = p.secs; writePref('pauseSecs', String(p.secs)); }
    this._syncTiming();
  }

  /** Seconds of each pause now (0 when the pause is off). */
  pauseSeconds() { return this.pauseOn ? this.pauseSecs : 0; }

  _syncTiming() { for (const v of this.timingViews) v.sync(); }

  /** Play / Pause (button or K). */
  togglePlay() {
    if (this._play) this._stopPlay('commit');
    else this._startPlay();
  }

  /**
   * Drive the explode value 0 -> 100 -> 0 % with a cosine curve, one motion = playSeconds, plus the pauses when they are on.
   * The values go through a live edit, so Play makes no undo step until it stops.
   */
  _startPlay() {
    if (!this.model) return;
    const v0 = Math.min(1, Math.max(0, this.model.globals.explode || 0));
    // Start the loop at the current value (on its rising side).
    const st = { run: new PlayRun(this.liveEdit('Play explode'), v0, this.playSeconds, performance.now(), this.pauseSeconds()), raf: 0 };
    this._play = st;
    this._setPlayUi(true);
    const tick = (/** @type {number} */ now) => {
      if (this._play !== st) return;
      if (!this.model) { this._stopPlay('drop'); return; }
      st.run.tick(now);
      st.raf = requestAnimationFrame(tick);
    };
    st.raf = requestAnimationFrame(tick);
  }

  /** @param {'commit'|'cancel'|'drop'} how commit: keep the value, one undo step; cancel: back to the value before Play; drop: only stop */
  _stopPlay(how = 'commit') {
    const st = this._play;
    if (!st) return;
    this._play = null;
    cancelAnimationFrame(st.raf);
    st.run.stop(how);
    this._setPlayUi(false);
  }

  /** @param {boolean} on */
  _setPlayUi(on) {
    document.querySelectorAll('#btnPlay, [data-role=play]').forEach((b) => {
      b.textContent = on ? 'Pause' : 'Play';
      b.setAttribute('aria-pressed', String(on));
    });
  }

  /** @param {boolean} on */
  setCubeVisible(on) { this.viewCube.setVisible(on); writePref('viewCube', on ? '1' : '0'); this.viewCube.render(); this._schedulePanels(); }

  /** @param {boolean} on */
  setTriad(on) { this.annotations.showTriad = on; writePref('triad', on ? '1' : '0'); this.viewer.requestRender(); this._schedulePanels(); }

  _toggleGhost() {
    this.viewer.setGhost(!this.viewer.ghost);
    this._syncToolbar();
  }

  _wireDrop() {
    const ov = $('dropOverlay');
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; ov.hidden = false; e.preventDefault(); } });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) ov.hidden = true; });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      ov.hidden = true;
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      if (/\.json$/i.test(f.name)) f.text().then((t) => this.loadSession(JSON.parse(t))).catch((err) => this.status('Session not loaded: ' + err.message));
      else this.loadFile(f);
    });
  }

  _wireKeys() {
    window.addEventListener('keydown', (e) => {
      const t = /** @type {HTMLElement} */ (e.target);
      const typing = t && (t.tagName === 'INPUT' && !['checkbox', 'range', 'color', 'button', 'radio'].includes(/** @type {HTMLInputElement} */ (t).type)
        || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z' && !e.shiftKey) { this.stack.undo(); e.preventDefault(); }
      else if (ctrl && ((k === 'z' && e.shiftKey) || k === 'y')) { this.stack.redo(); e.preventDefault(); }
      else if (ctrl && k === 'a') { if (this.model) this.selection.set(this.model.parts.map((p) => p.id)); e.preventDefault(); }
      else if (ctrl && k === 'o') { $('fileInput').click(); e.preventDefault(); }
      else if (ctrl && k === 's') { if (this.model) this.sessionPanel.save(); e.preventDefault(); }
      else if (ctrl || e.altKey) return;
      else if (e.key === ' ') { if (this.model) this.viewCube.toggle(); e.preventDefault(); }
      else if (k === 'p') this.capture.capture();
      else if (k === 'f') $('btnFit').click();
      else if (k === 'e') this.setViewOption({ edges: !this.viewer.options.edges });
      else if (k === 'l') this.toggleLabels();
      else if (k === 'k') this.togglePlay();
      else if (k === 's') this.toggleSection();
      else if (k === 'h' && e.shiftKey) this.showAll();
      else if (k === 'h') this.setVisible([...this.selection.ids], false);
      else if (k === 'i') this.isolate();
      else if (e.key === 'Delete') { if (this.calloutSel.size) { this.deleteCallouts([...this.calloutSel]); e.preventDefault(); } }
      else if (k === 'g') this._toggleGhost();
      else if (e.key === 'Escape') {
        if (this.viewCube.big) this.viewCube.setBig(false); else if (this.pick) this._cancelPick();
        else if (this.calloutSel.size) this.clearCallout(); else this.selection.clear();
      }
    });
  }

  _startHeartbeat() {
    if (location.protocol !== 'http:') return;
    try { this.beat = new Worker('js/heartbeat.worker.js'); } catch { /* no server features */ }
    window.addEventListener('pagehide', () => navigator.sendBeacon?.('/api/bye'));
  }

  /** File > Exit: stop the server and close the window. */
  quit() {
    if (this.model && this.stack.canUndo && !confirm('Exit? Unsaved changes will be lost.')) return;
    navigator.sendBeacon?.('/api/quit');
    window.close();
    setTimeout(() => this.stopped('The viewer has stopped. You can close this window.'), 300);
  }

  /** Cover the window with a message (the server is gone). @param {string} msg */
  stopped(msg) {
    document.body.append(h('div', { class: 'stopped' }, h('div', { class: 'window' }, h('div', { class: 'title' }, 'STEP Explode Viewer'), h('div', { class: 'body' }, msg))));
  }

  /** @param {string} theme */
  applyTheme(theme) {
    if (!THEME_BG[theme]) theme = 'classic';
    document.documentElement.dataset.theme = theme;
    writePref('theme', theme);
    this.viewer.setBackground(this.viewBg || THEME_BG[theme]);
    this._schedulePanels();
  }

  /** @param {boolean} on @param {string} [text] @param {number} [pct] */
  _progress(on, text = '', pct = 0) {
    $('progress').hidden = !on;
    clearInterval(this._progTimer);
    if (on) {
      $('errorBox').hidden = true;
      $('progressText').textContent = text;
      $('progressBar').style.width = pct + '%';
      const t0 = this._loadStart || performance.now();
      const tick = () => { $('progressTime').textContent = ((performance.now() - t0) / 1000).toFixed(0) + ' s'; };
      tick();
      this._progTimer = setInterval(tick, 500);
    }
  }

  /** @param {string} msg */
  _showError(msg) {
    $('errorText').textContent = msg;
    $('errorBox').hidden = false;
    this.status('Error: ' + msg);
  }

  /** @param {string} msg */
  status(msg) {
    $('stMsg').textContent = msg;
    clearTimeout(this._stTimer);
    this._stTimer = setTimeout(() => { $('stMsg').textContent = ''; }, 10000);
  }

  /** SpaceMouse button n (1, 2): run the chosen view action. No undo step. @param {number} n */
  spaceButton(n) {
    const v = this.viewer;
    const a = n === 1 ? this.spacemouse.settings.button1 : n === 2 ? this.spacemouse.settings.button2 : 'none';
    if (!this.model || a === 'none') return;
    if (a === 'fit') v.fit(this.selection.ids.size ? [...this.selection.ids] : null);
    else if (a === 'reset') v.levelView();
    else v.setView(a);
  }

  _updateStatus() {
    const n = this.selection.ids.size;
    $('stSel').textContent = n ? `${n} selected` : '';
  }
}

/** @param {string} k */
const LEFT_TABS = ['parts', 'groups', 'callouts', 'bom'];
const RIGHT_TABS = ['part', 'explode', 'display', 'camera', 'section', 'output'];

function readPref(k) { try { return localStorage.getItem('sev.' + k); } catch { return null; } }
/** @param {string} k @param {string} v */
function writePref(k, v) { try { localStorage.setItem('sev.' + k, v); } catch { /* storage off */ } }

// Start. Expose for debugging and the end-to-end test.
const app = new App();
/** @type {any} */ (window).app = app;

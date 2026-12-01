// App wiring: model + viewer + commands + UI.
import { buildModel, paletteColor, clone } from './partModel.js';
import { Viewer } from './scene.js';
import { CommandStack, SetPropsCommand } from './commands.js';
import { AxisDragController, axisFromFace, axisFromTwoPoints } from './axisDrag.js';
import { serializeSession, sessionToChanges } from './session.js';
import { Selection } from './selection.js';
import { PartTree } from './ui/partTree.js';
import { PropsPanel } from './ui/propsPanel.js';
import { DisplayPanel } from './ui/displayPanel.js';
import { CapturePanel } from './ui/capturePanel.js';
import { SessionPanel } from './ui/sessionPanel.js';
import { GroupList } from './ui/groupList.js';
import { $ } from './ui/dom.js';
import { sub } from './geomMath.js';

/** @typedef {import('./partModel.js').Change} Change */
/** @typedef {import('./partModel.js').AssemblyModel} AssemblyModel */

export class App {
  constructor() {
    /** @type {AssemblyModel|null} */ this.model = null;
    this.viewer = new Viewer($('viewport'));
    this.stack = new CommandStack();
    this.selection = new Selection();
    /** @type {{kind: 'points'|'face', points: number[][]}|null} */ this.pick = null;
    this._liveEditing = false;
    this._loadId = 0;

    this.tree = new PartTree($('tree'), this.selection, {
      setVisible: (ids, v) => this.setVisible(ids, v),
      rename: (id, name) => this.change('Rename', [{ kind: 'part', id, key: 'name', value: name }]),
      focusPart: (id) => this.viewer.fit([id]),
    });
    this.props = new PropsPanel($('props'), this);
    this.display = new DisplayPanel($('display'), $('sectionCam'), this);
    this.capture = new CapturePanel($('capture'), this);
    this.sessionPanel = new SessionPanel($('session'), this);
    this.groupList = new GroupList($('groupList'), this);

    this.drag = new AxisDragController({
      viewer: this.viewer,
      getModel: () => this.model,
      getSelection: () => this.selection.ids,
      isPickMode: () => !!this.pick,
      onClick: (hit, e) => this._click3d(hit, e),
      onDragStart: (id) => { if (!this.selection.has(id)) this.selection.set([id], id); },
      onDragEnd: (before, after) => { if (this.model) this.stack.push(new SetPropsCommand(this.model, 'Move', after, before)); },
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

    this._wireToolbar();
    this._wireDrop();
    this._wireKeys();
    this._startHeartbeat();
    this._applyTheme(readPref('theme') || 'dark');
    this.props.render();
    this.groupList.render();
    this.display.renderBookmarks();
    setInterval(() => { $('stFps').textContent = this.viewer.fps ? this.viewer.fps + ' FPS' : ''; }, 500);
  }

  // ------------------------------------------------------------ loading

  /** @param {File} file */
  async loadFile(file) {
    if (!/\.(step|stp)$/i.test(file.name)) {
      this._showError(`"${file.name}" is not a .step or .stp file.`);
      return;
    }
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
    this._progress(true, 'Reading sample…', 3);
    try {
      const r = await fetch('samples/sample_assembly.step');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      this._loadBuffer(await r.arrayBuffer(), 'sample_assembly.step');
    } catch (e) {
      this._progress(false);
      this._showError('Sample not found: ' + /** @type {any} */ (e).message);
    }
  }

  /** Parse in the worker. The page stays responsive. @param {ArrayBuffer} buf @param {string} name */
  _loadBuffer(buf, name) {
    const id = ++this._loadId;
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
    this.worker.postMessage({ id, buffer: buf, fileName: name }, [buf]);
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
        try {
          this._setModel(buildModel(msg, { fileName: msg.fileName, units: msg.units }));
          const secs = ((performance.now() - this._loadStart) / 1000).toFixed(1);
          this.status(`Loaded ${msg.fileName} in ${secs} s.`);
        } catch (e) {
          console.error(e);
          this._showError('Could not build the model: ' + /** @type {any} */ (e).message);
        } finally {
          this._progress(false);
        }
      }, 30);
    }
  }

  /** @param {AssemblyModel} model */
  _setModel(model) {
    this._cancelPick();
    this.model = model;
    this.stack.clear();
    this.selection.ids.clear();
    this.selection.primary = null;
    model.addEventListener('change', (e) => this._modelChanged(/** @type {CustomEvent} */ (e).detail.changes));
    this.viewer.setModel(model); // disposes the old geometry and materials
    this.tree.setModel(model);
    this.tree.filter($('treeFilter').value);
    this.display.bookmarks = [];
    this.display.renderBookmarks();
    this.display.sync();
    this.viewer.setSection({}); // place the plane for the new bounds
    $('dropHint').hidden = true;
    $('explode').value = '0';
    $('stFile').textContent = model.fileName;
    $('stUnits').textContent = 'Units: ' + model.units;
    $('stParts').textContent = `${model.parts.length} parts, ${model.geometries.length} unique shapes`;
    this.selection.set([]);
    this.groupList.render();
  }

  /** @param {Change[]} changes */
  _modelChanged(changes) {
    const global = changes.some((c) => c.kind !== 'part');
    if (global) {
      this.viewer.updateAll();
      this.tree.refreshAll();
      this.groupList.render();
      this.display.sync();
      $('explode').value = String(Math.round((this.model?.globals.explode || 0) * 100));
    } else {
      const ids = new Set(changes.map((c) => c.id));
      this.viewer.updateParts(ids);
      this.tree.refreshRows(ids);
    }
    if (!this._liveEditing) this._schedulePanels();
  }

  _schedulePanels() {
    if (this._panelsPending) return;
    this._panelsPending = true;
    requestAnimationFrame(() => {
      this._panelsPending = false;
      // Do not rebuild the panel while the user types in it.
      const a = document.activeElement;
      if (a && $('props').contains(a) && a.tagName === 'INPUT' && /** @type {HTMLInputElement} */ (a).type !== 'range') return;
      this.props.render();
    });
  }

  // ------------------------------------------------------------ editing helpers

  /** Do a property change as one undoable command. @param {string} label @param {Change[]} changes */
  change(label, changes) {
    if (!this.model || !changes.length) return;
    this.stack.execute(new SetPropsCommand(this.model, label, changes));
  }

  /**
   * Live control: preview on 'input', one command on 'change'.
   * @param {HTMLInputElement} input @param {string} label @param {() => Change[]} make
   */
  live(input, label, make) {
    /** @type {Change[]|null} */ let before = null;
    const begin = () => {
      if (!this.model) return false;
      if (!before) { before = make().map((c) => ({ ...c, value: this.model?.read(c) })); this._liveEditing = true; }
      return true;
    };
    input.addEventListener('input', () => { if (begin()) this.model?.apply(make()); });
    input.addEventListener('change', () => {
      if (!begin() || !this.model) return;
      const after = make();
      this.model.apply(after);
      this.stack.push(new SetPropsCommand(this.model, label, after, before));
      before = null;
      this._liveEditing = false;
      this._schedulePanels();
    });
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

  resetColors() {
    const m = this.model;
    if (!m) return;
    this.change('Reset colors', [
      ...m.parts.map((p) => /** @type {Change} */ ({ kind: 'part', id: p.id, key: 'color', value: null })),
      { kind: 'global', id: '', key: 'colorMode', value: 'step' },
    ]);
  }

  createGroup() {
    const m = this.model;
    if (!m || !this.selection.ids.size) { this.status('Select parts first.'); return; }
    const ids = [...this.selection.ids];
    const id = m.newGroupId();
    const first = m.partById.get(this.selection.primary || ids[0]);
    const n = m.groups.size + 1;
    const group = {
      id, name: 'Group ' + n, color: paletteColor(n * 5 + 2),
      axis: first ? clone(m.unitOf(first).axis) : { mode: 'auto', dir: [0, 0, 1], origin: null, flip: false },
      offset: 0, explodeDir: 'auto',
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
    this.status(`Session loaded${warn}: ${r.matched} parts matched` + (r.missing.length ? `, ${r.missing.length} not found` : '') + '.');
  }

  // ------------------------------------------------------------ 3D picking

  /** @param {any} hit @param {PointerEvent} e */
  _click3d(hit, e) {
    if (this.pick) { this._handlePick(hit); return; }
    if (!hit) { if (!e.ctrlKey && !e.metaKey && !e.shiftKey) this.selection.clear(); return; }
    if (e.ctrlKey || e.metaKey) this.selection.toggle(hit.partId);
    else if (e.shiftKey) this.selection.add([hit.partId]);
    else this.selection.set([hit.partId], hit.partId);
  }

  /** @param {'points'|'face'} kind */
  startPick(kind) {
    if (!this.selection.ids.size) { this.status('Select a part first.'); return; }
    this.pick = { kind, points: [] };
    this._pickHint(kind === 'points' ? 'Click the first point (Esc to cancel)' : 'Click a flat or round face (Esc to cancel)');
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
    if (this.pick.kind === 'points') {
      // Use rest positions so the axis does not depend on current moves.
      const p = sub(hit.point.toArray(), m.displacement(part));
      this.pick.points.push(p);
      if (this.pick.points.length < 2) { this._pickHint('Click the second point'); return; }
      const ax = axisFromTwoPoints(/** @type {any} */ (this.pick.points[0]), /** @type {any} */ (this.pick.points[1]));
      if (!ax) { this.status('The two points are the same. Try again.'); this.pick.points = []; return; }
      dir = ax.dir;
    } else {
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

  // ------------------------------------------------------------ UI wiring

  _wireToolbar() {
    const fileInput = $('fileInput');
    $('btnOpen').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (f) this.loadFile(f);
    });
    $('btnSample').addEventListener('click', () => this.loadSample());
    $('btnUndo').addEventListener('click', () => this.stack.undo());
    $('btnRedo').addEventListener('click', () => this.stack.redo());
    $('btnResetSel').addEventListener('click', () => this.resetSelected());
    $('btnResetAll').addEventListener('click', () => this.resetAll());
    $('btnFit').addEventListener('click', () => this.viewer.fit(this.selection.ids.size ? [...this.selection.ids] : null));
    document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => this.viewer.setView(/** @type {any} */ (b).dataset.view)));
    this.live($('explode'), 'Explode', () => [{ kind: 'global', id: '', key: 'explode', value: Number($('explode').value) / 100 }]);
    $('btnCapture').addEventListener('click', () => this.capture.capture());
    $('btnTheme').addEventListener('click', () => this._applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
    $('btnHelp').addEventListener('click', () => $('helpDlg').showModal());
    $('btnErrClose').addEventListener('click', () => { $('errorBox').hidden = true; });
    $('btnShowAll').addEventListener('click', () => this.showAll());
    $('btnHide').addEventListener('click', () => this.setVisible([...this.selection.ids], false));
    $('btnIsolate').addEventListener('click', () => this.isolate());
    $('btnGhost').addEventListener('click', () => this._toggleGhost());
    $('btnGroup').addEventListener('click', () => this.createGroup());
    $('treeFilter').addEventListener('input', () => this.tree.filter($('treeFilter').value));
  }

  _toggleGhost() {
    const on = !this.viewer.ghost;
    this.viewer.setGhost(on);
    $('btnGhost').setAttribute('aria-pressed', String(on));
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
      if (f) this.loadFile(f);
    });
  }

  _wireKeys() {
    window.addEventListener('keydown', (e) => {
      const t = /** @type {HTMLElement} */ (e.target);
      const typing = t && (t.tagName === 'INPUT' && !['checkbox', 'range', 'color', 'button'].includes(/** @type {HTMLInputElement} */ (t).type)
        || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z' && !e.shiftKey) { this.stack.undo(); e.preventDefault(); }
      else if (ctrl && ((k === 'z' && e.shiftKey) || k === 'y')) { this.stack.redo(); e.preventDefault(); }
      else if (ctrl && k === 'a') { if (this.model) this.selection.set(this.model.parts.map((p) => p.id)); e.preventDefault(); }
      else if (ctrl || e.altKey) return;
      else if (k === 'p') this.capture.capture();
      else if (k === 'f') $('btnFit').click();
      else if (k === 'h' && e.shiftKey) this.showAll();
      else if (k === 'h') this.setVisible([...this.selection.ids], false);
      else if (k === 'i') this.isolate();
      else if (k === 'g') this._toggleGhost();
      else if (e.key === 'Escape') { if (this.pick) this._cancelPick(); else this.selection.clear(); }
    });
  }

  _startHeartbeat() {
    if (location.protocol !== 'http:') return;
    try { this.beat = new Worker('js/heartbeat.worker.js'); } catch { /* no server features */ }
    window.addEventListener('pagehide', () => navigator.sendBeacon?.('/api/bye'));
  }

  /** @param {string} theme */
  _applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    writePref('theme', theme);
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--view-bg').trim() || '#20242b';
    this.viewer.setBackground(bg);
  }

  /** @param {boolean} on @param {string} [text] @param {number} [pct] */
  _progress(on, text = '', pct = 0) {
    $('progress').hidden = !on;
    if (on) {
      $('errorBox').hidden = true;
      $('progressText').textContent = text;
      $('progressBar').style.width = pct + '%';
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
    this._stTimer = setTimeout(() => { $('stMsg').textContent = ''; }, 8000);
  }

  _updateStatus() {
    const n = this.selection.ids.size;
    $('stSel').textContent = n ? `${n} selected` : '';
  }
}

/** @param {string} k */
function readPref(k) { try { return localStorage.getItem('sev.' + k); } catch { return null; } }
/** @param {string} k @param {string} v */
function writePref(k, v) { try { localStorage.setItem('sev.' + k, v); } catch { /* storage off */ } }

// Start. Expose for debugging and the end-to-end test.
const app = new App();
/** @type {any} */ (window).app = app;

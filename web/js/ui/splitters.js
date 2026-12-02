// Resizable work panes: drag the line between the Parts pane, the 3D view, the Part/View pane and the screenshot strip.
// Sizes are kept per browser (localStorage). Double-click a line to go back to the default size.

const KEY = 'sev.pane.';
const LEFT_DEFAULT = 270, RIGHT_DEFAULT = 290, SHOTS_DEFAULT = 108;
const MIN_SIDE = 150, MIN_VIEW = 300, MIN_SHOTS = 60, MIN_VIEW_H = 120;

/** @param {string} k @returns {number|null} */
function load(k) {
  try { const v = Number(localStorage.getItem(KEY + k)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}
/** @param {string} k @param {number|null} v */
function save(k, v) {
  try { if (v === null) localStorage.removeItem(KEY + k); else localStorage.setItem(KEY + k, String(Math.round(v))); } catch { /* storage off */ }
}

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * Wire the three splitters. Call once, after the DOM is ready.
 * @param {{ onResize?: () => void }} [opts] onResize runs after a pane changes size (the 3D view follows by itself).
 */
export function initSplitters(opts = {}) {
  const left = /** @type {HTMLElement} */ (document.getElementById('left'));
  const right = /** @type {HTMLElement} */ (document.getElementById('right'));
  const shots = /** @type {HTMLElement} */ (document.getElementById('shots'));
  const center = /** @type {HTMLElement} */ (document.getElementById('center'));
  const splitL = /** @type {HTMLElement} */ (document.getElementById('splitLeft'));
  const splitR = /** @type {HTMLElement} */ (document.getElementById('splitRight'));
  const splitS = /** @type {HTMLElement} */ (document.getElementById('splitShots'));

  const notify = () => opts.onResize && opts.onResize();

  /** Current size of a pane (measured), or the default when it is not shown. @param {HTMLElement} el @param {'offsetWidth'|'offsetHeight'} dim @param {number} dflt */
  const measure = (el, dim, dflt) => el[dim] || dflt;

  const setLeft = (w) => { w = clamp(Math.round(w), MIN_SIDE, window.innerWidth - (right.offsetWidth || RIGHT_DEFAULT) - MIN_VIEW); left.style.width = w + 'px'; return w; };
  const setRight = (w) => { w = clamp(Math.round(w), MIN_SIDE, window.innerWidth - (left.offsetWidth || LEFT_DEFAULT) - MIN_VIEW); right.style.width = w + 'px'; return w; };
  const setShots = (h) => { h = clamp(Math.round(h), MIN_SHOTS, center.clientHeight - splitS.offsetHeight - MIN_VIEW_H); shots.style.height = h + 'px'; return h; };

  // Restore saved sizes (clamped to the current window).
  const l0 = load('left'), r0 = load('right'), s0 = load('shots');
  if (l0) setLeft(l0);
  if (r0) setRight(r0);
  if (s0) setShots(s0);

  /**
   * Make a splitter drag-able. `read` gives the current size; `apply` sets and clamps it and returns the result.
   * @param {HTMLElement} grip @param {'x'|'y'} axis @param {number} sign +1 when moving the splitter right/down grows the pane
   * @param {() => number} read @param {(v: number) => number} apply @param {string} key @param {number} dflt
   */
  function wire(grip, axis, sign, read, apply, key, dflt) {
    let start = 0, startSize = 0, active = false;
    const pos = (/** @type {PointerEvent} */ e) => (axis === 'x' ? e.clientX : e.clientY);

    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      active = true; start = pos(e); startSize = read();
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('dragging');
      document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize';
      e.preventDefault();
    });
    grip.addEventListener('pointermove', (e) => {
      if (!active) return;
      const v = apply(startSize + sign * (pos(e) - start));
      save(key, v);
      notify();
    });
    const end = () => {
      if (!active) return;
      active = false;
      grip.classList.remove('dragging');
      document.body.style.cursor = '';
      notify();
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    // Double-click: back to the default size.
    grip.addEventListener('dblclick', () => { save(key, null); apply(dflt); notify(); });
    // Keyboard: arrows move the line 10 px (Shift: 50 px), Home resets.
    grip.addEventListener('keydown', (e) => {
      const step = (e.shiftKey ? 50 : 10);
      const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp', fwd = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
      if (e.key !== back && e.key !== fwd && e.key !== 'Home') return;
      e.preventDefault();
      if (e.key === 'Home') { save(key, null); apply(dflt); }
      else {
        const dir = e.key === fwd ? 1 : -1;
        save(key, apply(read() + sign * dir * step));
      }
      notify();
    });
  }

  wire(splitL, 'x', +1, () => measure(left, 'offsetWidth', LEFT_DEFAULT), setLeft, 'left', LEFT_DEFAULT);
  wire(splitR, 'x', -1, () => measure(right, 'offsetWidth', RIGHT_DEFAULT), setRight, 'right', RIGHT_DEFAULT);
  wire(splitS, 'y', -1, () => measure(shots, 'offsetHeight', SHOTS_DEFAULT), setShots, 'shots', SHOTS_DEFAULT);

  // Keep the saved sizes valid when the window changes size.
  window.addEventListener('resize', () => {
    if (left.style.width) setLeft(parseFloat(left.style.width));
    if (right.style.width) setRight(parseFloat(right.style.width));
    if (shots.style.height) setShots(parseFloat(shots.style.height));
    notify();
  });
}

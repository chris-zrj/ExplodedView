// Fold: click the legend of a fieldset to hide or show its content. The state is kept per browser (localStorage).
// Default: all open. Works for fieldsets that the panels make later (a MutationObserver gives them the saved state).

const FOLD_KEY = 'sev.fold';

/** @returns {Record<string, number>} */
function loadFolds() {
  try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch { return {}; }
}

/** Key of a fieldset: tab page and legend text without a trailing "(...)" count. @param {HTMLElement} legend */
function foldKey(legend) {
  const page = legend.closest('.tab-page');
  return (page ? page.id : '') + ':' + (legend.textContent || '').replace(/\s*\(.*$/, '').trim();
}

/** @param {HTMLElement} fs @param {boolean} folded */
function setFolded(fs, folded) {
  fs.classList.toggle('folded', folded);
  fs.querySelector(':scope > legend')?.setAttribute('aria-expanded', String(!folded));
}

/** Give new fieldsets under `roots` the saved state and make their legends clickable. @param {HTMLElement[]} roots */
function applyFolds(roots) {
  const saved = loadFolds();
  for (const root of roots) {
    for (const lg of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('fieldset > legend:not([data-fold])'))) {
      lg.dataset.fold = '1';
      lg.tabIndex = 0;
      lg.setAttribute('role', 'button');
      setFolded(/** @type {HTMLElement} */ (lg.parentElement), !!saved[foldKey(lg)]);
    }
  }
}

/** @param {...HTMLElement} roots */
export function initFolds(...roots) {
  const toggle = (/** @type {HTMLElement} */ lg) => {
    const fs = /** @type {HTMLElement} */ (lg.parentElement);
    const folded = !fs.classList.contains('folded');
    setFolded(fs, folded);
    const saved = loadFolds();
    if (folded) saved[foldKey(lg)] = 1; else delete saved[foldKey(lg)];
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(saved)); } catch { /* storage off */ }
  };
  const legendOf = (/** @type {any} */ e) => /** @type {HTMLElement|null} */ (e.target.closest && e.target.closest('legend[data-fold]'));
  for (const r of roots) {
    r.addEventListener('click', (e) => { const lg = legendOf(e); if (lg && r.contains(lg)) toggle(lg); });
    r.addEventListener('keydown', (e) => {
      const lg = legendOf(e);
      if (lg && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); toggle(lg); }
    });
  }
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; applyFolds(roots); });
  }).observe(document.body, { childList: true, subtree: true });
  applyFolds(roots);
}

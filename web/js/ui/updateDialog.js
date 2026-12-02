// Help > Check for updates: asks run.py to "git fetch", shows the new changes, and updates with one click.
import { h } from './dom.js';

/** @typedef {import('../main.js').App} App */

/** POST to the update API of run.py. @param {string} what check | apply | restart */
async function api(what) {
  const r = await fetch('/api/update/' + what, { method: 'POST', headers: { 'X-SEV': '1' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

const pref = (k, v) => {
  try {
    if (v === undefined) return localStorage.getItem('sev.' + k);
    localStorage.setItem('sev.' + k, v);
  } catch { /* storage off */ }
  return null;
};

export class UpdateDialog {
  /** @param {App} app */
  constructor(app) {
    this.app = app;
    this.body = h('div', { class: 'body' });
    this.dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'window update-dlg' }, h('div', { class: 'title' }, 'Check for updates'), this.body));
    document.body.append(this.dlg);
  }

  /** Quiet check at start (at most every 12 hours). Only a status bar note if there is an update. */
  async autoCheck() {
    if (location.protocol !== 'http:' || pref('autoUpdate') === '0') return;
    const last = Number(pref('lastUpdateCheck') || 0);
    if (Date.now() - last < 12 * 3600 * 1000) return;
    try {
      const r = await api('check');
      pref('lastUpdateCheck', String(Date.now()));
      if (r.ok && r.behind > 0) this.app.status(`Update available: ${r.behind} change${r.behind > 1 ? 's' : ''}. Help > Check for updates.`);
    } catch { /* offline: say nothing */ }
  }

  async open() {
    this.dlg.showModal();
    this.show(h('div', {}, 'Looking for updates…'));
    let r;
    try {
      r = await api('check');
      pref('lastUpdateCheck', String(Date.now()));
    } catch (e) {
      this.show(h('div', {}, 'The update check needs the app started with run.py. (' + /** @type {any} */ (e).message + ')'));
      return;
    }
    this.render(r);
  }

  /** @param {any} r */
  render(r) {
    const cur = (r.current || '').split('|');
    const ver = cur[0] ? h('div', { class: 'note num' }, `This version: ${cur[0]} (${cur[1]}) ${cur[2] || ''}`) : null;
    if (!r.ok) {
      const help = r.reason === 'nogit' || r.reason === 'norepo'
        ? h('div', {}, h('p', {}, 'To get updates with one click, install the app with Git:'),
          h('ol', {}, h('li', {}, 'Install Git or GitHub Desktop.'),
            h('li', {}, 'Clone ', h('span', { class: 'num' }, r.repo), ' to a folder.'),
            h('li', {}, 'In that folder run: ', h('span', { class: 'num' }, 'python tools/make_shortcut.py'))))
        : null;
      this.show(ver, h('p', { class: 'err' }, r.error || 'Update check failed.'), help);
      return;
    }
    if (!r.behind) {
      this.show(ver, h('p', {}, 'You have the newest version.' + (r.ahead ? ` (Your copy has ${r.ahead} commit(s) that are not on GitHub.)` : '')));
      return;
    }
    const list = h('div', { class: 'update-list sunken' }, ...r.commits.map((c) =>
      h('div', {}, h('span', { class: 'num' }, `${c.date}  ${c.sha}  `), c.subject)));
    const go = /** @type {HTMLButtonElement} */ (h('button', { onclick: () => this.apply(go) }, h('b', {}, 'Update now')));
    this.show(ver, h('p', {}, `${r.behind} new change${r.behind > 1 ? 's' : ''} on GitHub:`), list,
      r.dirty.length ? h('p', { class: 'err' }, 'Changed files in this folder: ' + r.dirty.join(', ') + '. Commit or undo them first.') : null,
      h('p', { class: 'note' }, 'Your session files and settings stay. Save your session first if you have unsaved edits.'),
      go);
  }

  /** @param {HTMLButtonElement} btn */
  async apply(btn) {
    btn.disabled = true;
    btn.textContent = 'Updating…';
    let r;
    try { r = await api('apply'); } catch (e) { this.show(h('p', { class: 'err' }, 'Update failed: ' + /** @type {any} */ (e).message)); return; }
    if (!r.ok) { this.render(r); return; }
    const files = h('div', { class: 'note num' }, (r.changed || []).slice(0, 12).join(', ') + ((r.changed || []).length > 12 ? ', …' : ''));
    const unsaved = this.app.model && this.app.stack.canUndo;
    if (r.restart) {
      this.show(h('p', {}, 'Updated. The app must restart (the launcher changed). A new window opens.'), files,
        unsaved ? h('p', { class: 'err' }, 'Unsaved edits are lost. Save the session first (Ctrl+S).') : null,
        h('button', { onclick: async () => {
          try { await api('restart'); } catch { /* the server stops */ }
          this.dlg.close();
          this.app.stopped('Restarting… A new window opens. You can close this one.');
          setTimeout(() => window.close(), 1500);
        } }, h('b', {}, 'Restart now')));
    } else {
      this.show(h('p', {}, 'Updated. Reload the window to use the new version.'), files,
        unsaved ? h('p', { class: 'err' }, 'Unsaved edits are lost. Save the session first (Ctrl+S).') : null,
        h('button', { onclick: () => location.reload() }, h('b', {}, 'Reload now')));
    }
  }

  /** @param {...(Node|null)} nodes */
  show(...nodes) {
    const auto = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: pref('autoUpdate') !== '0' }));
    auto.addEventListener('change', () => pref('autoUpdate', auto.checked ? '1' : '0'));
    this.body.replaceChildren(...nodes.filter(Boolean),
      h('div', { class: 'right' }, h('label', { class: 'inline grow' }, auto, 'Check when the app starts'),
        h('button', { onclick: () => this.dlg.close() }, 'Close')));
  }
}

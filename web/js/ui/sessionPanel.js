// Session save / load (JSON file on the user's computer).
import { h } from './dom.js';
import { downloadBlob, shotFileName } from '../screenshot.js';

/** @typedef {import('../main.js').App} App */

export class SessionPanel {
  /** @param {HTMLElement} el @param {App} app */
  constructor(el, app) {
    this.app = app;
    const input = /** @type {HTMLInputElement} */ (h('input', { type: 'file', accept: '.json,application/json', hidden: true }));
    input.addEventListener('change', async () => {
      const f = input.files && input.files[0];
      input.value = '';
      if (!f) return;
      try {
        app.loadSession(JSON.parse(await f.text()));
      } catch (e) {
        app.status('Session not loaded: ' + /** @type {any} */ (e).message);
      }
    });
    el.append(
      h('div', { class: 'note' }, 'Saves offsets, axes, colors, opacity, groups, names, camera and bookmarks. Parts match by tree path and name.'),
      h('div', { class: 'btn-row' },
        h('button', { onclick: () => this.save() }, 'Save session'),
        h('button', { onclick: () => input.click() }, 'Load session'),
        input));
  }

  save() {
    const app = this.app;
    if (!app.model) { app.status('Open a model first.'); return; }
    const json = app.saveSession();
    const blob = new Blob([JSON.stringify(json, null, 1)], { type: 'application/json' });
    downloadBlob(blob, shotFileName(app.model.fileName, new Date(), 'session.json'));
  }
}

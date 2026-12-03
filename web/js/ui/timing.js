// Time settings shared by Play and video: Speed (seconds for one motion) and the pause at 0 % and 100 %.
// The Explode tab and the Video box each make a view. All views show the same values.
import { h, field } from './dom.js';
import { numField } from './numField.js';

/**
 * @param {import('../main.js').App} app
 * @param {{speedLabel: string, onChange?: () => void}} o
 * @returns {{fields: HTMLElement[], speed: any, on: HTMLInputElement, secs: any, sync: () => void, dispose: () => void}}
 */
export function timingView(app, o) {
  const speed = numField({ kind: 'ratio', unit: 's', step: 0.25, digits: 2, min: 0.1, max: 60, value: app.playSeconds,
    title: 'Seconds for one motion, 0 to 100 % or 100 to 0 %. Play and video use it. One loop is 2 x this time.',
    onCommit: (v) => app.setPlaySeconds(v ?? app.playSeconds) });
  speed.dataset.role = 'speed';
  const on = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: app.pauseOn, 'data-role': 'pause-on' }));
  on.addEventListener('change', () => app.setPause({ on: on.checked }));
  const secs = numField({ kind: 'ratio', unit: 's', step: 0.25, digits: 2, min: 0, max: 30, value: app.pauseSecs,
    title: 'Seconds to wait at 0 % and at 100 %. Play and video use it when the box is checked.',
    onCommit: (v) => app.setPause({ secs: v ?? app.pauseSecs }) });
  secs.dataset.role = 'pause-secs';
  const view = {
    speed, on, secs,
    fields: [
      field(o.speedLabel, speed),
      field('', h('label', { class: 'inline', title: 'Hold the explode value at 0 % and at 100 %' }, on, 'Pause at 0 % and 100 %')),
      field('Pause time', secs),
    ],
    sync() { speed.setValue(app.playSeconds); on.checked = app.pauseOn; secs.setValue(app.pauseSecs); o.onChange?.(); },
    dispose() { app.timingViews.delete(view); },
  };
  app.timingViews.add(view);
  return view;
}

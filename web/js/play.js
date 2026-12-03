// Explode Play: the sweep 0 -> 100 -> 0 % as a pure helper (no DOM), so the undo rules can be tested.
// The values go through a live edit: no undo step while playing; stop('commit') = one step, 'cancel' = back, 'drop' = only stop.

/** Phase (in sweeps) where the cosine curve has the value v on its rising side. @param {number} v 0..1 */
export const playPhase0 = (v) => Math.acos(1 - 2 * Math.min(1, Math.max(0, v))) / (2 * Math.PI);
/** Explode value after `ms` milliseconds. @param {number} phase0 @param {number} ms @param {number} seconds seconds per sweep */
export const playValue = (phase0, ms, seconds) => (1 - Math.cos(2 * Math.PI * (phase0 + ms / (seconds * 1000)))) / 2;

export class PlayRun {
  /** @param {{preview: Function, commit: Function, cancel: Function}} le live edit  @param {number} v0 start value  @param {number} seconds @param {number} t0 start time (ms) */
  constructor(le, v0, seconds, t0) {
    this.le = le;
    this.seconds = seconds;
    this.t0 = t0;
    this.v = v0;
    this.phase0 = playPhase0(v0);
    this.active = true;
  }

  /** Move to the time `now` (ms). @param {number} now */
  tick(now) {
    if (!this.active) return;
    this.v = playValue(this.phase0, now - this.t0, this.seconds);
    this.le.preview([{ kind: 'global', id: '', key: 'explode', value: this.v }]);
  }

  /** @param {'commit'|'cancel'|'drop'} how */
  stop(how = 'commit') {
    if (!this.active) return;
    this.active = false;
    if (how === 'commit') this.le.commit([{ kind: 'global', id: '', key: 'explode', value: this.v }]);
    else if (how === 'cancel') this.le.cancel();
  }
}

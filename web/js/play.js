// Explode Play: the loop 0 -> 100 -> 0 % as a pure helper (no DOM), so the undo rules can be tested.
// Speed = seconds for ONE motion (0 -> 100 % or 100 -> 0 %). One loop takes 2 x Speed, plus the two pauses when they are on.
// The values go through a live edit: no undo step while playing; stop('commit') = one step, 'cancel' = back, 'drop' = only stop.

/** Cosine ease 0..1. @param {number} x */
export const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
/** Inverse of ease on 0..1. @param {number} v */
const easeInv = (v) => Math.acos(1 - 2 * Math.min(1, Math.max(0, v))) / Math.PI;

/** Seconds of one Play loop. @param {number} speed @param {number} [pause] */
export const playCycle = (speed, pause = 0) => 2 * speed + 2 * pause;

/**
 * Position (seconds into the loop) where the loop starts for the value v0.
 * The loop is: rise (speed), hold at 100 % (pause), fall (speed), hold at 0 % (pause).
 * With a pause, a start at 0 % begins with the hold.
 * @param {number} v0 0..1 @param {number} speed @param {number} [pause]
 */
export const playOffset = (v0, speed, pause = 0) => (v0 <= 0 && pause > 0 ? playCycle(speed, pause) - pause : easeInv(v0) * speed);

/** Explode value (0..1) after `ms` milliseconds. @param {number} offset from playOffset @param {number} ms @param {number} speed @param {number} [pause] */
export function playValue(offset, ms, speed, pause = 0) {
  const cyc = playCycle(speed, pause);
  const T = (((offset + ms / 1000) % cyc) + cyc) % cyc;
  if (T < speed) return ease(T / speed);
  if (T < speed + pause) return 1;
  if (T < 2 * speed + pause) return 1 - ease((T - speed - pause) / speed);
  return 0;
}

/**
 * Read the Play speed (seconds for one motion) from the prefs. The old pref `playSeconds` was a full loop:
 * it is halved once and stored under the new key `playSpeed`, so it is not halved again.
 * @param {(k: string) => string|null} read @param {(k: string, v: string) => void} write @param {number} [def]
 */
export function loadPlaySpeed(read, write, def = 1.5) {
  const now = Number(read('playSpeed'));
  if (now > 0) return now;
  const old = Number(read('playSeconds'));
  if (!(old > 0)) return def;
  const v = Number((old / 2).toPrecision(10));
  write('playSpeed', String(v));
  return v;
}

export class PlayRun {
  /** @param {{preview: Function, commit: Function, cancel: Function}} le live edit  @param {number} v0 start value  @param {number} speed seconds for one motion @param {number} t0 start time (ms) @param {number} [pause] seconds at 0 % and at 100 % */
  constructor(le, v0, speed, t0, pause = 0) {
    this.le = le;
    this.speed = speed;
    this.pause = pause;
    this.t0 = t0;
    this.v = v0;
    this.offset = playOffset(v0, speed, pause);
    this.active = true;
  }

  /** Move to the time `now` (ms). @param {number} now */
  tick(now) {
    if (!this.active) return;
    this.v = playValue(this.offset, now - this.t0, this.speed, this.pause);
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

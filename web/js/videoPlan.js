// Video timing as pure functions (no DOM): which explode value (0..1) each moment of the video has.
// Speed = seconds for one motion. Pauses hold the value at the start, at 100 % (explode then assemble) and at the end.
import { ease } from './play.js';

/**
 * @typedef {{dur: number, from: number, to: number}} Segment  a hold has from === to
 * @param {'out'|'in'|'both'} mode out: 0 -> 100 %, in: 100 -> 0 %, both: 0 -> 100 -> 0 %
 * @param {number} speed seconds for one motion @param {number} [pause] seconds for each pause (0 = none)
 * @returns {Segment[]}
 */
export function videoSegments(mode, speed, pause = 0) {
  /** @type {Segment[]} */ const s = [];
  const hold = (v) => { if (pause > 0) s.push({ dur: pause, from: v, to: v }); };
  if (mode === 'both') { hold(0); s.push({ dur: speed, from: 0, to: 1 }); hold(1); s.push({ dur: speed, from: 1, to: 0 }); hold(0); }
  else if (mode === 'out') { hold(0); s.push({ dur: speed, from: 0, to: 1 }); hold(1); }
  else { hold(1); s.push({ dur: speed, from: 1, to: 0 }); hold(0); }
  return s;
}

/** Length in seconds. @param {Segment[]} segs */
export const videoLength = (segs) => segs.reduce((a, g) => a + g.dur, 0);

/** Explode value 0..1 at `sec` seconds. @param {Segment[]} segs @param {number} sec */
export function videoValueAt(segs, sec) {
  let t = Math.max(0, sec);
  for (const g of segs) {
    if (t < g.dur) return g.from + (g.to - g.from) * ease(t / g.dur);
    t -= g.dur;
  }
  return segs.length ? segs[segs.length - 1].to : 0;
}

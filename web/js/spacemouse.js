// 3Dconnexion SpaceMouse through WebHID (Chrome and Edge only).
// Pure parts (decodeReport, shapeAxis, dominantAxis, toMotion) are unit tested. The SpaceMouse class owns the device.

export const FILTERS = [
  { vendorId: 0x256f, usagePage: 0x01, usage: 0x08 }, // 3Dconnexion
  { vendorId: 0x046d, usagePage: 0x01, usage: 0x08 }, // older devices made by Logitech
];
// Known SpaceMouse Wireless product ids (not required): cable, receiver, universal receiver.
export const WIRELESS_IDS = [0xc62e, 0xc62f, 0xc652];

export const SETTINGS_VERSION = 2; // 1 (or none): default speed was 1
export const DEFAULT_SPEED = 20, MAX_SPEED = 100, MIN_SPEED = 0.1;
export const DEFAULTS = {
  version: SETTINGS_VERSION, speed: DEFAULT_SPEED, ignoreWheel: true, rotate: true, panzoom: true, dominant: false,
  invert: [false, false, false, false, false, false], // Move X Y Z, Turn X Y Z
  button1: 'fit', button2: 'iso', raw: false,
};
export const BUTTON_ACTIONS = [['fit', 'Fit'], ['front', 'Front'], ['top', 'Top'], ['right', 'Right'], ['iso', 'Iso'], ['reset', 'Reset view'], ['none', 'None']];
export const FULL_SCALE = 350;
const DEAD = 0.08;
// Per second at full push and speed 1: screen heights, log zoom factor, radians.
const PAN_RATE = 0.9, ZOOM_RATE = 1.8, TURN_RATE = 1.8;
// Limits per frame, so a high speed or a late frame cannot jump.
export const MAX_PAN = 0.25, MAX_ZOOM = 0.4, MAX_ROT = 0.35; // screen heights, log factor, radians
export const MAX_DT = 0.05; // s
export const SMOOTH_TAU = 0.06; // s, input low-pass time constant
export const WHEEL_HOLD = 250; // ms after the last non-zero report in which the cap counts as moving

/**
 * Low-pass filter of the 6 normalized axes (frame-rate independent). Snaps to 0 when both the
 * filtered value and the target are inside the dead zone.
 * @param {number[]} prev @param {number[]} target @param {number} dt seconds @param {number} [tau] @param {number} [dead]
 */
export function smoothAxes(prev, target, dt, tau = SMOOTH_TAU, dead = DEAD) {
  const a = 1 - Math.exp(-Math.max(0, dt) / tau);
  return target.map((t, i) => {
    const f = prev[i] + (t - prev[i]) * a;
    return Math.abs(f) <= dead && Math.abs(t) <= dead ? 0 : f;
  });
}

/** Saved settings from an older version: the old default speed 1 becomes the new default, once. @param {any} s */
export function migrateSettings(s) {
  const o = { ...s };
  if (o.version === undefined && o.speed === 1) o.speed = DEFAULT_SPEED;
  o.version = SETTINGS_VERSION;
  return o;
}

/** Does the device look like a multi-axis controller? @param {any} d */
export function matchesFilter(d) {
  if (!d || (d.vendorId !== 0x256f && d.vendorId !== 0x046d)) return false;
  const cols = d.collections;
  if (!cols || !cols.length) return d.vendorId === 0x256f; // no collection info: trust the vendor
  return cols.some((c) => c.usagePage === 0x01 && c.usage === 0x08);
}

/**
 * Decode one input report. The data excludes the report id (WebHID gives it apart).
 * Raw device units (about ±350). Returns null for short or unknown reports.
 * @param {number} reportId @param {DataView} dv
 * @returns {{t?: number[], r?: number[], buttons?: number}|null}
 */
export function decodeReport(reportId, dv) {
  const n = dv.byteLength;
  const i16 = (o) => dv.getInt16(o, true);
  if (reportId === 1) {
    if (n >= 12) return { t: [i16(0), i16(2), i16(4)], r: [i16(6), i16(8), i16(10)] };
    if (n >= 6) return { t: [i16(0), i16(2), i16(4)] };
    return null;
  }
  if (reportId === 2) return n >= 6 ? { r: [i16(0), i16(2), i16(4)] } : null;
  if (reportId === 3) {
    if (n < 1) return null;
    let b = 0;
    for (let i = 0; i < Math.min(4, n); i++) b += dv.getUint8(i) * 2 ** (8 * i);
    return { buttons: b };
  }
  return null;
}

/** Raw value to -1..1. @param {number} v @param {number} [full] */
export function normAxis(v, full = FULL_SCALE) { return Math.max(-1, Math.min(1, v / (full > 0 ? full : FULL_SCALE))); }

/** Dead zone and smooth response of one axis (-1..1). Zero in the dead zone, then rising, odd and monotonic. @param {number} v @param {number} [dead] */
export function shapeAxis(v, dead = DEAD) {
  const a = Math.min(1, Math.abs(v));
  if (!(a > dead)) return 0;
  const u = (a - dead) / (1 - dead);
  return Math.sign(v) * (0.3 * u + 0.7 * u * u * u);
}

/** Keep only the axis with the largest value. @param {number[]} a */
export function dominantAxis(a) {
  let k = 0;
  for (let i = 1; i < a.length; i++) if (Math.abs(a[i]) > Math.abs(a[k])) k = i;
  return a.map((x, i) => (i === k ? x : 0));
}

/**
 * Six normalized axes (tx ty tz rx ry rz, -1..1) to a camera motion for one frame (object style).
 * Device frame: x right, y toward you, z down; rotations are right handed about these axes.
 * pan: camera move in screen heights [right, up]. zoom: log factor (+ = closer). rot: turn of the MODEL
 * about the screen axes (right, up, toward you), radians.
 * @param {number[]} axes @param {Partial<typeof DEFAULTS>} s @param {number} dt seconds
 */
export function toMotion(axes, s, dt) {
  const cfg = { ...DEFAULTS, ...s };
  let a = axes.map((v, i) => shapeAxis(v) * (cfg.invert[i] ? -1 : 1));
  if (!cfg.panzoom) a[0] = a[1] = a[2] = 0;
  if (!cfg.rotate) a[3] = a[4] = a[5] = 0;
  if (cfg.dominant) a = dominantAxis(a);
  const k = cfg.speed * dt;
  const z = (x) => x || 0; // no -0
  const cl = (x, m) => z(Math.max(-m, Math.min(m, x)));
  const rot = [a[3] * TURN_RATE * k, -a[5] * TURN_RATE * k, a[4] * TURN_RATE * k];
  const ang = Math.hypot(rot[0], rot[1], rot[2]);
  const rs = ang > MAX_ROT ? MAX_ROT / ang : 1;
  return {
    pan: [cl(-a[0] * PAN_RATE * k, MAX_PAN), cl(a[2] * PAN_RATE * k, MAX_PAN)],
    zoom: cl(a[1] * ZOOM_RATE * k, MAX_ZOOM),
    rot: rot.map((x) => z(x * rs)),
    active: a.some((x) => x !== 0),
  };
}

export class SpaceMouse extends EventTarget {
  /** @param {{onMotion: (m: ReturnType<typeof toMotion>, dt: number) => void, onButton?: (n: number) => void}} o */
  constructor(o) {
    super();
    this.onMotion = o.onMotion;
    this.onButton = o.onButton || (() => {});
    this.supported = typeof navigator !== 'undefined' && !!navigator.hid;
    this.settings = { ...DEFAULTS, invert: [...DEFAULTS.invert], ...loadSettings() };
    /** @type {any} */ this.device = null;
    this.error = '';
    this.axes = [0, 0, 0, 0, 0, 0]; // raw
    this.smooth = [0, 0, 0, 0, 0, 0]; // filtered, normalized
    this._lastMove = -1e9; // time of the last report outside the dead zone
    this.buttons = 0;
    this._raf = 0;
    this._last = 0;
    this._handler = (e) => this._onReport(e.reportId, e.data);
    if (this.supported) {
      navigator.hid.addEventListener('connect', (e) => { if (!this.device && matchesFilter(e.device)) this._open(e.device); });
      navigator.hid.addEventListener('disconnect', (e) => { if (e.device === this.device) this._closed(); });
    }
    const stop = () => this.stop();
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  }

  get name() { return this.device ? this.device.productName || 'SpaceMouse' : ''; }
  get connected() { return !!this.device; }

  /** Text for the Camera tab. */
  statusText() {
    if (!this.supported) return 'SpaceMouse needs Chrome or Edge (WebHID).';
    if (this.error) return this.error;
    return this.device ? 'Connected: ' + this.name : 'Not connected.';
  }

  /** @param {Partial<typeof DEFAULTS>} p */
  set(p) {
    Object.assign(this.settings, p);
    try { localStorage.setItem('sev.spacemouse', JSON.stringify(this.settings)); } catch { /* storage off */ }
    this._emit();
  }

  _emit() { this.dispatchEvent(new Event('state')); }

  /** Ask the user for a device. Needs a click. */
  async connect() {
    if (!this.supported) return;
    this.error = '';
    try {
      const list = await navigator.hid.requestDevice({ filters: FILTERS });
      if (list.length) await this._open(list[0]);
    } catch (e) { this.error = 'Cannot connect: ' + (e && e.message ? e.message : e); }
    this._emit();
  }

  /** Use a device the browser already knows. */
  async autoReconnect() {
    if (!this.supported || this.device) return;
    try {
      const d = (await navigator.hid.getDevices()).find(matchesFilter);
      if (d) await this._open(d);
    } catch { /* no access */ }
    this._emit();
  }

  async disconnect() {
    const d = this.device;
    this._closed();
    try { if (d) { d.removeEventListener('inputreport', this._handler); await d.close(); } } catch { /* ignore */ }
    this._emit();
  }

  /** @param {any} d */
  async _open(d) {
    try {
      if (!d.opened) await d.open();
      d.addEventListener('inputreport', this._handler);
      this.device = d;
      this.error = '';
    } catch (e) { this.error = 'Cannot open the device: ' + (e && e.message ? e.message : e); }
    this._emit();
  }

  _closed() {
    this.device = null;
    this.stop();
    this._emit();
  }

  /** Test hook: feed a report as the device would. @param {number} id @param {number[]|Uint8Array} bytes */
  _feed(id, bytes) {
    const u = Uint8Array.from(bytes);
    this._onReport(id, new DataView(u.buffer));
  }

  /** @param {number} id @param {DataView} dv */
  _onReport(id, dv) {
    const r = decodeReport(id, dv);
    if (!r) return;
    if (r.t) for (let i = 0; i < 3; i++) this.axes[i] = r.t[i];
    if (r.r) for (let i = 0; i < 3; i++) this.axes[3 + i] = r.r[i];
    if (r.buttons !== undefined) {
      const down = r.buttons & ~this.buttons;
      this.buttons = r.buttons;
      for (let n = 0; n < 32; n++) if (down & (1 << n)) this.onButton(n + 1);
    }
    this.dispatchEvent(new Event('raw'));
    if (r.t || r.r) {
      if (this._norm().some((v) => Math.abs(v) > DEAD)) this._lastMove = this._now();
      this._start();
    }
  }

  _now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }

  /** Is the cap moving (or just moved)? Used to ignore the mouse wheel events that 3DxWare sends. */
  isMoving() {
    return this._norm().some((v) => Math.abs(v) > DEAD) || this.smooth.some((v) => v !== 0) || this._now() - this._lastMove < WHEEL_HOLD;
  }

  /** Should the app ignore a mouse wheel event now? */
  wheelBlocked() { return !!this.settings.ignoreWheel && this.isMoving(); }

  _norm() { return this.axes.map((v) => normAxis(v)); }

  _start() {
    if (this._raf || !this._moving()) return;
    this._last = performance.now();
    this._raf = requestAnimationFrame((t) => this._frame(t));
  }

  _moving() {
    return toMotion(this._norm(), this.settings, 1).active || this.smooth.some((v) => v !== 0);
  }

  _frame(t) {
    this._raf = 0;
    const dt = Math.max(0, (t - this._last) / 1000);
    this._last = t;
    this._tick(dt);
    this._start(); // goes on only while an axis is outside the dead zone
  }

  /** Apply one frame of motion. @param {number} dt seconds */
  _tick(dt) {
    dt = Math.min(MAX_DT, Math.max(0, dt));
    this.smooth = smoothAxes(this.smooth, this._norm(), dt);
    const m = toMotion(this.smooth, this.settings, dt);
    if (m.active) this.onMotion(m, dt);
  }

  /** Stop all motion (window blur, page hidden, device gone). */
  stop() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this.axes = [0, 0, 0, 0, 0, 0];
    this.smooth = [0, 0, 0, 0, 0, 0];
    this.buttons = 0;
    this.dispatchEvent(new Event('raw'));
  }
}

function loadSettings() {
  try {
    const s = migrateSettings(JSON.parse(localStorage.getItem('sev.spacemouse') || '{}'));
    const o = { version: SETTINGS_VERSION };
    if (Number.isFinite(s.speed) && s.speed > 0) o.speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, s.speed));
    for (const k of ['rotate', 'panzoom', 'dominant', 'raw', 'ignoreWheel']) if (typeof s[k] === 'boolean') o[k] = s[k];
    if (Array.isArray(s.invert) && s.invert.length === 6) o.invert = s.invert.map(Boolean);
    const ok = BUTTON_ACTIONS.map((x) => x[0]);
    for (const k of ['button1', 'button2']) if (ok.includes(s[k])) o[k] = s[k];
    return o;
  } catch { return {}; }
}

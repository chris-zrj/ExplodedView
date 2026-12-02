// Selected part ids. Sends 'change' events.

export class Selection extends EventTarget {
  constructor() {
    super();
    /** @type {Set<string>} */ this.ids = new Set();
    /** @type {string|null} */ this.primary = null; // last clicked part
    /** @type {string|null} */ this.anchor = null; // start of a Shift range
  }

  /** @param {Iterable<string>} ids @param {string|null} [primary] */
  set(ids, primary = null) {
    this.ids = new Set(ids);
    this.primary = primary && this.ids.has(primary) ? primary : [...this.ids].pop() ?? null;
    this.anchor = this.primary;
    this._emit();
  }

  /** Add or remove one id (Ctrl+click). @param {string} id */
  toggle(id) {
    if (this.ids.has(id)) this.ids.delete(id); else this.ids.add(id);
    this.primary = this.ids.has(id) ? id : [...this.ids].pop() ?? null;
    this.anchor = id;
    this._emit();
  }

  /** @param {Iterable<string>} ids */
  add(ids) {
    for (const i of ids) this.ids.add(i);
    this.primary = [...this.ids].pop() ?? null;
    this._emit();
  }

  clear() { this.set([]); }

  /** @param {string} id */
  has(id) { return this.ids.has(id); }

  _emit() { this.dispatchEvent(new Event('change')); }
}

// Command pattern: every move and property change is a command on the stack.

/** @typedef {import('./partModel.js').Change} Change */

/**
 * @typedef {{label: string, do(): void, undo(): void}} Command
 */

/**
 * Set properties. Stores the values before and after.
 * The "before" values are read when the command is made.
 */
export class SetPropsCommand {
  /**
   * @param {{read(c: Change): any, apply(c: Change[]): void}} model
   * @param {string} label
   * @param {Change[]} changes the new values
   * @param {Change[]|null} [before] old values (give these if the model already shows the new values,
   *   for example at the end of a drag)
   */
  constructor(model, label, changes, before = null) {
    this.model = model;
    this.label = label;
    this.after = changes.map((c) => ({ ...c }));
    this.before = before ? before.map((c) => ({ ...c })) : changes.map((c) => ({ ...c, value: model.read(c) }));
  }

  do() { this.model.apply(this.after); }

  undo() {
    // Undo in reverse order (group create then group edit, for example).
    this.model.apply([...this.before].reverse());
  }

  /** True if nothing changes. */
  isEmpty() {
    return this.after.every((c, i) => JSON.stringify(c.value) === JSON.stringify(this.before[i].value));
  }
}

/** Run several commands as one. */
export class CompositeCommand {
  /** @param {string} label @param {Command[]} commands */
  constructor(label, commands) {
    this.label = label;
    this.commands = commands;
  }
  do() { for (const c of this.commands) c.do(); }
  undo() { for (const c of [...this.commands].reverse()) c.undo(); }
}

/** Undo/redo stack. */
export class CommandStack extends EventTarget {
  /** @param {number} [limit] max number of undo steps */
  constructor(limit = 500) {
    super();
    /** @type {Command[]} */ this.undoList = [];
    /** @type {Command[]} */ this.redoList = [];
    this.limit = limit;
  }

  /** Do a command and keep it for undo. @param {Command} cmd */
  execute(cmd) {
    if (/** @type {any} */ (cmd).isEmpty?.()) return false;
    cmd.do();
    this.push(cmd);
    return true;
  }

  /** Keep a command that is already done (for example a finished drag). @param {Command} cmd */
  push(cmd) {
    if (/** @type {any} */ (cmd).isEmpty?.()) return false;
    this.undoList.push(cmd);
    if (this.undoList.length > this.limit) this.undoList.shift();
    this.redoList.length = 0;
    this._changed();
    return true;
  }

  undo() {
    const c = this.undoList.pop();
    if (!c) return null;
    c.undo();
    this.redoList.push(c);
    this._changed();
    return c;
  }

  redo() {
    const c = this.redoList.pop();
    if (!c) return null;
    c.do();
    this.undoList.push(c);
    this._changed();
    return c;
  }

  clear() {
    this.undoList.length = 0;
    this.redoList.length = 0;
    this._changed();
  }

  get canUndo() { return this.undoList.length > 0; }
  get canRedo() { return this.redoList.length > 0; }

  _changed() { this.dispatchEvent(new Event('change')); }
}

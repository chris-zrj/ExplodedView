// Safe expression parser for number fields. No eval.
// Grammar: expr = term (('+'|'-') term)* ; term = unary (('*'|'/') unary)* ;
//          unary = ('-'|'+') unary | postfix ; postfix = primary [unit] ; primary = number | '(' expr ')'.
// Units (length fields only): mm cm m in " ft. A number without unit is in model units.

/** Millimeters per unit. */
export const UNIT_MM = { mm: 1, cm: 10, m: 1000, in: 25.4, '"': 25.4, ft: 304.8 };

/**
 * Millimeters per model unit. The label comes from the STEP loader ('mm', 'cm', 'm', 'in', 'ft', 'mm (assumed)').
 * @param {string} [label]
 */
export function mmPerUnit(label) {
  const k = String(label || 'mm').trim().split(/\s+/)[0];
  return UNIT_MM[k] || 1;
}

/**
 * Evaluate a text.
 * @param {string} text
 * @param {{unit?: string|null}} [opt] unit: model unit label for a length field; null or missing = no units allowed
 * @returns {{ok: true, value: number} | {ok: false, error: string}}
 */
export function parseExpr(text, opt = {}) {
  const src = String(text ?? '').replace(/[−–]/g, '-').replace(/[×·]/g, '*').trim();
  const length = typeof opt.unit === 'string';
  const perUnit = length ? mmPerUnit(opt.unit) : 1;
  let i = 0;
  const fail = (m) => { throw new Error(m); };
  const ws = () => { while (src[i] === ' ' || src[i] === '\t') i++; };

  function primary() {
    ws();
    let v;
    if (src[i] === '(') {
      i++;
      v = expr();
      ws();
      if (src[i] !== ')') fail('Missing )');
      i++;
    } else {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) fail(i >= src.length ? 'Unexpected end' : `Unexpected "${src[i]}"`);
      v = Number(m[0]);
      i += m[0].length;
    }
    // Optional unit directly after the value.
    ws();
    const u = /^(mm|cm|ft|in|m|")(?![a-z])/i.exec(src.slice(i));
    if (u) {
      if (!length) fail('This field takes no units');
      i += u[0].length;
      v = v * UNIT_MM[u[1].toLowerCase()] / perUnit;
    }
    return v;
  }
  function unary() {
    ws();
    if (src[i] === '-') { i++; return -unary(); }
    if (src[i] === '+') { i++; return unary(); }
    return primary();
  }
  function term() {
    let v = unary();
    for (;;) {
      ws();
      const c = src[i];
      if (c === '*') { i++; v *= unary(); } else if (c === '/') {
        i++;
        const d = unary();
        if (d === 0) fail('Divide by zero');
        v /= d;
      } else return v;
    }
  }
  function expr() {
    let v = term();
    for (;;) {
      ws();
      const c = src[i];
      if (c === '+') { i++; v += term(); } else if (c === '-') { i++; v -= term(); } else return v;
    }
  }

  try {
    if (!src) fail('Empty');
    const v = expr();
    ws();
    if (i < src.length) fail(`Unexpected "${src[i]}"`);
    if (!isFinite(v)) fail('Not a number');
    return { ok: true, value: v };
  } catch (e) {
    return { ok: false, error: /** @type {Error} */ (e).message };
  }
}

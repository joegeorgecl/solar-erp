/**
 * Small arithmetic formulas for calculated fields, e.g. "1000 + 1036 * {lead.capacity_kw}".
 * Numbers, + - * /, brackets and {variables}. No other code is ever run.
 * A formula with an empty variable gives null ("not enough data yet").
 */

type Tok = { t: 'num'; v: number } | { t: 'var'; v: string } | { t: 'op'; v: string };

const VAR = /^[a-z]+\.[a-z0-9_]+$/;

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const n = Number(src.slice(i, j));
      if (!Number.isFinite(n)) throw new Error(`"${src.slice(i, j)}" is not a number`);
      out.push({ t: 'num', v: n });
      i = j;
    } else if (c === '{') {
      const j = src.indexOf('}', i);
      if (j < 0) throw new Error('A { has no closing }');
      const name = src.slice(i + 1, j).trim().toLowerCase();
      if (!VAR.test(name)) throw new Error(`{${name}} is not a field name like {lead.capacity_kw}`);
      out.push({ t: 'var', v: name });
      i = j + 1;
    } else if ('+-*/()'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
    } else throw new Error(`"${c}" is not allowed. Use numbers, + - * / ( ) and {fields}.`);
  }
  return out;
}

type Node = { k: 'num'; v: number } | { k: 'var'; v: string } | { k: 'neg'; a: Node } | { k: 'bin'; op: string; a: Node; b: Node };

function parse(src: string): Node {
  const toks = tokenize(src);
  if (!toks.length) throw new Error('The formula is empty');
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v;
  const expr = (): Node => {
    let a = term();
    while (isOp('+') || isOp('-')) { const op = (toks[p++] as any).v; a = { k: 'bin', op, a, b: term() }; }
    return a;
  };
  const term = (): Node => {
    let a = factor();
    while (isOp('*') || isOp('/')) { const op = (toks[p++] as any).v; a = { k: 'bin', op, a, b: factor() }; }
    return a;
  };
  const factor = (): Node => {
    const tk = toks[p++];
    if (!tk) throw new Error('The formula ends too early');
    if (tk.t === 'num') return { k: 'num', v: tk.v };
    if (tk.t === 'var') return { k: 'var', v: tk.v };
    if (tk.v === '-') return { k: 'neg', a: factor() };
    if (tk.v === '(') {
      const e = expr();
      if (!isOp(')')) throw new Error('A ( has no closing )');
      p++;
      return e;
    }
    throw new Error(`Unexpected "${tk.v}"`);
  };
  const tree = expr();
  if (p < toks.length) throw new Error(`Unexpected "${(toks[p] as any).v}"`);
  return tree;
}

function run(n: Node, vars: Record<string, number | null | undefined>): number | null {
  switch (n.k) {
    case 'num': return n.v;
    case 'var': { const v = vars[n.v]; return v === undefined || v === null || !Number.isFinite(v) ? null : v; }
    case 'neg': { const a = run(n.a, vars); return a === null ? null : -a; }
    case 'bin': {
      const a = run(n.a, vars), b = run(n.b, vars);
      if (a === null || b === null) return null;
      if (n.op === '+') return a + b;
      if (n.op === '-') return a - b;
      if (n.op === '*') return a * b;
      return b === 0 ? null : a / b;
    }
  }
}

/** Throws an Error in plain words when the formula can't be read; returns the variable names it uses. */
export function checkFormula(src: string): string[] {
  const names = new Set<string>();
  const walk = (n: Node) => {
    if (n.k === 'var') names.add(n.v);
    else if (n.k === 'neg') walk(n.a);
    else if (n.k === 'bin') { walk(n.a); walk(n.b); }
  };
  walk(parse(src));
  return [...names];
}

export function evaluate(src: string, vars: Record<string, number | null | undefined>): number | null {
  try {
    const v = run(parse(src), vars);
    return v === null ? null : Math.round(v * 100) / 100;
  } catch {
    return null;
  }
}

/** The lead values a formula can use, with what they mean. Keep in step with leadVariables(). */
export const FORMULA_VARIABLES: { name: string; label: string }[] = [
  { name: 'lead.capacity_kw', label: 'System capacity (kW)' },
  { name: 'lead.monthly_bill', label: 'Monthly electricity bill (₹)' },
  { name: 'lead.monthly_units', label: 'Monthly units (kWh)' },
  { name: 'lead.estimated_value', label: 'Estimated value (₹)' },
  { name: 'quote.total_amount', label: 'Total of the latest quote (₹)' },
  { name: 'quote.capacity_kw', label: 'kW of the latest quote' },
];

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/**
 * Works out every calculated field of a lead. Calculated fields may use each other ({custom.unit_day}),
 * so this repeats until nothing changes.
 */
export function calculateFields(
  defs: { key: string; type: string; formula: string | null }[],
  lead: { capacityKw: unknown; monthlyBill: unknown; monthlyUnits: unknown; estimatedValue: unknown; custom: unknown },
  quote: { total: unknown; capacityKw: unknown } | null,
): Record<string, number | null> {
  const custom = (lead.custom ?? {}) as Record<string, unknown>;
  const vars: Record<string, number | null> = {
    'lead.capacity_kw': num(lead.capacityKw),
    'lead.monthly_bill': num(lead.monthlyBill),
    'lead.monthly_units': num(lead.monthlyUnits),
    'lead.estimated_value': num(lead.estimatedValue),
    'quote.total_amount': quote ? num(quote.total) : null,
    'quote.capacity_kw': quote ? num(quote.capacityKw) : null,
  };
  for (const [k, v] of Object.entries(custom)) if (typeof v === 'number') vars[`custom.${k}`] = v;
  const calc = defs.filter((d) => d.type === 'CALCULATED' && d.formula);
  const out: Record<string, number | null> = {};
  for (let pass = 0; pass <= calc.length; pass++) {
    let changed = false;
    for (const d of calc) {
      const v = evaluate(d.formula!, vars);
      if (out[d.key] !== v) { out[d.key] = v; vars[`custom.${d.key}`] = v; changed = true; }
    }
    if (!changed) break;
  }
  return out;
}

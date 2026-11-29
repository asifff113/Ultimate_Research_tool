// Numbers by reference and citations by key.
//
// The writer never types a result. It writes {{main.ours.accuracy}} or an expression
// such as {{main.ours.accuracy - main.baseline.accuracy}} / {{pct(main.ours.f1, main.baseline.f1)}},
// and we fill in the value here, deterministically. Citations are [@key] or [@a; @b] and must exist.

import { type Cell, cellText } from "./tables.ts";

export const REF_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
export const CITE_RE = /\[((?:\s*@[\w:./-]+\s*;?)+)\]/g;
export const CITATION_NEEDED = "[citation needed]";

export interface RefUse {
  token: string;
  refs: string[];
  text: string;
}
export interface RefError {
  token: string;
  message: string;
}

type Num = { value: number; decimals: number };

class ExprParser {
  private pos = 0;
  private readonly src: string;
  private readonly cells: Map<string, Cell>;
  readonly used: string[] = [];
  constructor(src: string, cells: Map<string, Cell>) {
    this.src = src;
    this.cells = cells;
  }
  parse(): Num {
    const v = this.expr();
    this.ws();
    if (this.pos < this.src.length) throw new Error(`unexpected "${this.src.slice(this.pos)}"`);
    return v;
  }
  private ws() {
    while (/\s/.test(this.src[this.pos] ?? "")) this.pos++;
  }
  private expr(): Num {
    let left = this.term();
    for (;;) {
      this.ws();
      const op = this.src[this.pos];
      if (op !== "+" && op !== "-") return left;
      this.pos++;
      const right = this.term();
      left = { value: op === "+" ? left.value + right.value : left.value - right.value, decimals: Math.max(left.decimals, right.decimals) };
    }
  }
  private term(): Num {
    let left = this.factor();
    for (;;) {
      this.ws();
      const op = this.src[this.pos];
      if (op !== "*" && op !== "/") return left;
      this.pos++;
      const right = this.factor();
      if (op === "/" && right.value === 0) throw new Error("division by zero");
      left = { value: op === "*" ? left.value * right.value : left.value / right.value, decimals: 2 };
    }
  }
  private factor(): Num {
    this.ws();
    const ch = this.src[this.pos];
    if (ch === "(") {
      this.pos++;
      const v = this.expr();
      this.expect(")");
      return v;
    }
    if (ch === "-") {
      this.pos++;
      const v = this.factor();
      return { value: -v.value, decimals: v.decimals };
    }
    const num = /^\d+(?:\.\d+)?/.exec(this.src.slice(this.pos));
    if (num) {
      this.pos += num[0].length;
      const d = num[0].includes(".") ? num[0].length - num[0].indexOf(".") - 1 : 0;
      return { value: Number(num[0]), decimals: d };
    }
    const id = /^[A-Za-z_][\w]*(?:\.[\w]+)*/.exec(this.src.slice(this.pos));
    if (!id) throw new Error(`expected a value at "${this.src.slice(this.pos)}"`);
    this.pos += id[0].length;
    this.ws();
    if (this.src[this.pos] === "(") return this.call(id[0]);
    const cell = this.cells.get(id[0]);
    if (!cell) throw new Error(`unknown reference "${id[0]}"`);
    if (cell.value === null) throw new Error(`"${id[0]}" is not numeric ("${cell.raw}")`);
    this.used.push(id[0]);
    return { value: cell.value, decimals: cell.decimals };
  }
  private call(name: string): Num {
    this.expect("(");
    const args: Num[] = [];
    this.ws();
    if (this.src[this.pos] !== ")") {
      for (;;) {
        args.push(this.expr());
        this.ws();
        if (this.src[this.pos] === ",") {
          this.pos++;
          continue;
        }
        break;
      }
    }
    this.expect(")");
    const [a, b] = args;
    switch (name) {
      case "pct": // relative change of a vs b, in percent
        if (!a || !b || b.value === 0) throw new Error("pct(a, b) needs two values and b ≠ 0");
        return { value: ((a.value - b.value) / Math.abs(b.value)) * 100, decimals: 1 };
      case "abs":
        if (!a) throw new Error("abs(x) needs a value");
        return { value: Math.abs(a.value), decimals: a.decimals };
      case "round":
        if (!a) throw new Error("round(x, n) needs a value");
        return { value: a.value, decimals: b ? Math.max(0, Math.round(b.value)) : 0 };
      default:
        throw new Error(`unknown function "${name}"`);
    }
  }
  private expect(c: string) {
    this.ws();
    if (this.src[this.pos] !== c) throw new Error(`expected "${c}"`);
    this.pos++;
  }
}

export function formatNum(n: Num): string {
  const fixed = n.value.toFixed(n.decimals);
  return fixed === "-0" || /^-0\.0+$/.test(fixed) ? fixed.slice(1) : fixed;
}

/** Value text for one {{...}} token. A bare reference keeps the table's own text ("0.81 ± 0.02"). */
export function evaluateRef(expr: string, cells: Map<string, Cell>): { text: string; refs: string[] } {
  const bare = cells.get(expr.trim());
  if (bare) return { text: cellText(bare), refs: [bare.ref] };
  const p = new ExprParser(expr, cells);
  const result = p.parse();
  return { text: formatNum(result), refs: p.used };
}

export function renderRefs(text: string, cells: Map<string, Cell>): { text: string; uses: RefUse[]; errors: RefError[] } {
  const uses: RefUse[] = [];
  const errors: RefError[] = [];
  const out = text.replace(REF_RE, (token, expr: string) => {
    try {
      const r = evaluateRef(expr, cells);
      uses.push({ token, refs: r.refs, text: r.text });
      return r.text;
    } catch (e) {
      errors.push({ token, message: (e as Error).message });
      return `[?${expr.trim()}]`;
    }
  });
  // A value stored with its comparison sign ("< .001") written after "=" would read "p = < .001".
  return { text: out.replace(/=\s*([<>≤≥]\s?[-.\d])/g, "$1"), uses, errors };
}

export function citationKeys(text: string): string[] {
  const keys: string[] = [];
  for (const m of text.matchAll(CITE_RE)) {
    for (const k of m[1]!.split(";")) {
      const key = k.trim().replace(/^@/, "");
      if (key) keys.push(key);
    }
  }
  return keys;
}

/** Drops citation keys that are not in the library; a group with no valid key becomes [citation needed]. */
export function sanitizeCitations(text: string, known: Set<string>): { text: string; unknown: string[] } {
  const unknown: string[] = [];
  const out = text.replace(CITE_RE, (_m, inner: string) => {
    const keys = inner.split(";").map((k) => k.trim().replace(/^@/, "")).filter(Boolean);
    const good = keys.filter((k) => known.has(k));
    unknown.push(...keys.filter((k) => !known.has(k)));
    return good.length ? `[${good.map((k) => `@${k}`).join("; ")}]` : CITATION_NEEDED;
  });
  return { text: out, unknown };
}

export interface StrayNumber {
  number: string;
  context: string;
  inNotes: boolean;
}

// Includes APA-style decimals without a leading zero ("p < .001").
const NUM_RE = /(?<![\w.@-])[-+]?(?:\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)\s*%?(?![\w])/g;

/** Numbers the writer typed itself instead of referencing the data. Run on text *before* rendering refs. */
export function findStrayNumbers(text: string, notesNumbers: Set<string>): StrayNumber[] {
  const masked = text
    .replace(REF_RE, " ")
    .replace(CITE_RE, " ")
    .replace(/\b(?:Table|Tables|Fig\.?|Figure|Figures|Section|Sec\.|Eq\.?|Equation|Appendix|Supplementary|Algorithm|Step|Phase|Experiment|Study|Hypothesis|H)\s*\(?\d+(?:[.-]\d+)?\)?/gi, " ")
    .replace(/\b(?:19|20)\d{2}s?\b/g, " ");
  const found: StrayNumber[] = [];
  for (const m of masked.matchAll(NUM_RE)) {
    const raw = m[0].trim();
    const bare = raw.replace(/[%\s,]/g, "");
    const isSmallInt = /^\d$/.test(bare);
    if (isSmallInt) continue;
    const start = Math.max(0, (m.index ?? 0) - 40);
    found.push({
      number: raw,
      context: masked.slice(start, (m.index ?? 0) + raw.length + 40).replace(/\s+/g, " ").trim(),
      inNotes: notesNumbers.has(bare),
    });
  }
  return found;
}

export function numbersIn(text: string): Set<string> {
  const s = new Set<string>();
  for (const m of text.matchAll(NUM_RE)) s.add(m[0].replace(/[%\s,]/g, ""));
  return s;
}

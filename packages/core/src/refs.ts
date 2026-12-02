// Numbers by reference and citations by key.
//
// The writer never types a result. It writes {{main.ours.accuracy}} or an expression
// such as {{main.ours.accuracy - main.baseline.accuracy}} / {{pct(main.ours.f1, main.baseline.f1)}},
// and we fill in the value here, deterministically. Citations are [@key] or [@a; @b] and must exist.

import { type Cell, cellText } from "./tables.ts";
import { type BibEntry, lastName } from "./bib.ts";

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
    /** Whether each argument was made of typed numbers only. */
    const literal: boolean[] = [];
    this.ws();
    if (this.src[this.pos] !== ")") {
      for (;;) {
        const before = this.used.length;
        args.push(this.expr());
        literal.push(this.used.length === before);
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
        if (literal.some(Boolean)) throw new Error("pct(a, b) compares two values from your tables, not typed numbers");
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
  // Otherwise {{pct(41, 100)}} would smuggle typed numbers, and wrong arithmetic, past the checks.
  if (!p.used.length) throw new Error("this expression uses no value from your tables");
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
  // A value stored with its comparison sign ("< .001") after "=" or "<" would read "p = < .001" or "p < < .001".
  return { text: out.replace(/[=<>≤≥]\s*([<>≤≥]\s?[-.\d])/g, "$1"), uses, errors };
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

/** "(Bakker & Demerouti 2017)", "(Smith et al., 2020)": a citation written as text. */
const TYPED_CITATION = /\(\s*([\p{Lu}][\p{L}'’-]+(?:\s+et al\.?|(?:\s*(?:,|&|and)\s*(?:and\s+)?[\p{Lu}][\p{L}'’-]+)*),?\s+(?:19|20)\d{2}[a-z]?(?:\s*;\s*[\p{Lu}][^;()]{2,60}?(?:19|20)\d{2}[a-z]?)*)\s*\)/gu;
const plainName = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const typedCitations = (text: string): string[] => [...text.matchAll(TYPED_CITATION)].map((m) => m[0]);

/** Turns citations a model typed as text into keys of the library, or [citation needed] when none matches. */
export function linkTypedCitations(text: string, bib: BibEntry[]): string {
  return text.replace(TYPED_CITATION, (_m, inner: string) => {
    const keys = inner.split(";").map((one) => {
      const first = plainName(one.trim().split(/[\s,&]+/)[0] ?? "");
      const year = /(?:19|20)\d{2}/.exec(one)?.[0];
      return bib.find((b) => b.year.startsWith(year ?? "-") && plainName(lastName(b.authors[0] ?? "")) === first)?.key;
    });
    return keys.every(Boolean) ? `[${keys.map((k) => `@${k}`).join("; ")}]` : CITATION_NEEDED;
  });
}

/**
 * The library key a model meant. Small models garble long keys ("bakker2017demercources" for
 * "bakker2017demandsresources"); such a key is the library's when it starts with the same author and year
 * and one key shares clearly the most of its beginning.
 */
export function resolveCitationKey(key: string, known: Set<string>): string | undefined {
  if (known.has(key)) return key;
  const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  const want = norm(key);
  const stem = /^[a-z]+(?:19|20)\d{2}/.exec(want)?.[0];
  if (!stem) return undefined;
  const common = (k: string) => {
    let i = 0;
    while (i < k.length && k[i] === want[i]) i++;
    return i;
  };
  const hits = [...known].filter((k) => norm(k).startsWith(stem)).map((k) => ({ k, n: common(norm(k)) })).sort((a, b) => b.n - a.n);
  return hits.length === 1 || (hits.length > 1 && hits[0]!.n > hits[1]!.n) ? hits[0]!.k : undefined;
}

/** Drops citation keys that are not in the library; a group with no valid key becomes [citation needed]. */
export function sanitizeCitations(text: string, known: Set<string>): { text: string; unknown: string[] } {
  const unknown: string[] = [];
  const out = text.replace(CITE_RE, (_m, inner: string) => {
    const keys = inner.split(";").map((k) => k.trim().replace(/^@/, "")).filter(Boolean);
    const good = [...new Set(keys.map((k) => resolveCitationKey(k, known)).filter((k): k is string => !!k))];
    unknown.push(...keys.filter((k) => !resolveCitationKey(k, known)));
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
  // Both ends of a range ("0-54", "1–2 days") are the researcher's numbers too.
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)/g)) {
    s.add(m[1]!);
    s.add(m[2]!);
  }
  return s;
}

// ---------- labels and units that contradict the value beside them ----------

/** Reported statistics: how each symbol may be named in a table's column or row. */
const STATISTIC_LABELS: Record<string, RegExp> = {
  p: /(?<![a-z])p(?![a-z0-9])|p[-_ ]?val|signific/i,
  d: /(?<![a-z])d(?![a-z0-9])|cohen|effect[-_ ]?size/i,
  g: /(?<![a-z])g(?![a-z0-9])|hedges|effect[-_ ]?size/i,
  r: /(?<![a-z])r(?![a-z0-9²])|correlat/i,
  t: /(?<![a-z])t(?![a-z0-9])|t[-_ ]?(?:stat|value|test|score)/i,
  F: /(?<![a-z])f(?![a-z0-9])|f[-_ ]?(?:stat|value|test|ratio)|anova/i,
  "β": /β|(?<![a-z])beta|coefficient/i,
  OR: /(?<![a-z])OR(?![a-z])|odds/,
  HR: /(?<![a-z])HR(?![a-z])|hazard/,
  RR: /(?<![a-z])RR(?![a-z])|risk ratio|relative risk/,
  "η²": /η|(?<![a-z])eta/i,
  "χ²": /χ|chi[-_ ]?sq|chi2/i,
  "R²": /r²|(?<![a-z])r2|r[-_ ]squared|variance explained/i,
  "κ": /κ|kappa/i,
  "α": /α|cronbach|(?<![a-z])alpha/i,
};
const ALIASES: Record<string, string> = { beta: "β", "η2": "η²", "χ2": "χ²", R2: "R²" };
export const STATISTIC_RE = /(?<![\p{L}\p{N}_])(p|d|g|r|t|F|β|beta|OR|HR|RR|η²|η2|χ²|χ2|R²|R2|κ|α)(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?\s*([=<>≤≥])\s*(\{\{[^{}]+\}\}|[-−]?(?:\d+(?:\.\d+)?|\.\d+))/gu;
export const statisticName = (symbol: string) => ALIASES[symbol] ?? symbol;

/** "yes": the label names this statistic. "wrong": it names another one. "neutral": it names neither. */
export function labelForStatistic(symbol: string, label: string): "yes" | "wrong" | "neutral" {
  const own = statisticName(symbol);
  if (STATISTIC_LABELS[own]?.test(label)) return "yes";
  return Object.entries(STATISTIC_LABELS).some(([name, re]) => name !== own && re.test(label)) ? "wrong" : "neutral";
}

/** "p = {{ref}}" where the referenced value sits in a column for a different statistic. */
export function statisticMismatches(text: string, cells: Map<string, Cell>): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(STATISTIC_RE)) {
    const cell = m[3]!.startsWith("{{") ? cells.get(m[3]!.slice(2, -2).trim()) : undefined;
    if (cell && labelForStatistic(m[1]!, `${cell.col} | ${cell.row}`) === "wrong") out.push(m[0]);
  }
  return out;
}

const NOT_SIGNIFICANT = /\b(?:not (?:statistically )?significant(?:ly)?|no (?:statistically )?significant|non-?significant|did not (?:reach|differ significantly))/i;

/** A sentence that calls a result significant (or not) while the p-value beside it says otherwise (at .05). */
export function significanceConflicts(text: string, cells: Map<string, Cell>): { sentence: string; p: string; claims: "significant" | "not significant" }[] {
  const out: { sentence: string; p: string; claims: "significant" | "not significant" }[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z[{(])/)) {
    const ps = [...sentence.matchAll(STATISTIC_RE)].filter((m) => m[1] === "p");
    if (ps.length !== 1 || (sentence.match(/significan/gi)?.length ?? 0) !== 1) continue;
    let [, , op, raw] = ps[0]!;
    if (raw!.startsWith("{{")) raw = cells.get(raw!.slice(2, -2).trim())?.raw;
    const parsed = /^\s*([<>≤≥=])?\s*(\d*\.?\d+)/.exec(raw ?? "");
    if (!parsed) continue;
    if (parsed[1] && parsed[1] !== "=") op = parsed[1];
    const value = Number(parsed[2]);
    const below = /[<≤]/.test(op!) ? value <= 0.05 : op === "=" && value < 0.05;
    const above = /[>≥]/.test(op!) ? value >= 0.05 : op === "=" && value > 0.05;
    const claims = NOT_SIGNIFICANT.test(sentence) ? "not significant" : "significant";
    if ((claims === "significant" && above) || (claims === "not significant" && below)) out.push({ sentence, p: ps[0]![0], claims });
  }
  return out;
}

/** "the {{on_site.n}} participants" in a sentence that never says "on-site": one group's size passed off as another number. */
export function unnamedGroupSizes(text: string, cells: Map<string, Cell>): { ref: string; row: string; sentence: string }[] {
  const out: { ref: string; row: string; sentence: string }[] = [];
  const counts = (c: Cell) => /^(?:n|count|sample size|participants|group size)$/i.test(c.col.trim()) && [...cells.values()].filter((x) => x.table === c.table && x.col === c.col).length > 1;
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z[{(])/)) {
    const words = squash(sentence.replace(REF_RE, " "));
    const used = [...sentence.matchAll(REF_RE)].map((m) => cells.get(m[1]!.trim())).filter((c): c is Cell => !!c && counts(c));
    for (const c of used) {
      // A total or a row of the whole sample needs no group name.
      if (/\b(?:total|all|overall|full|whole)\b/i.test(c.row)) continue;
      const named = words.includes(squash(c.row)) || (c.row.toLowerCase().match(/[a-z]{4,}/g) ?? []).some((w) => words.includes(w));
      if (!named) out.push({ ref: `{{${c.ref}}}`, row: c.row, sentence });
    }
  }
  return out;
}

const CONDITION_COLUMN = /\b(?:ours|proposed|baseline|control|pre|post|before|after|train|test|t\d)\b/i;

/** {{a - b}} or {{pct(a, b)}} between two different measures, such as weekly hours minus an exhaustion score. */
export function mixedMeasureMath(text: string, cells: Map<string, Cell>): string[] {
  const rowNames = new Set([...cells.values()].map((c) => c.row.toLowerCase()));
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const out: string[] = [];
  for (const m of text.matchAll(REF_RE)) {
    const expr = m[1]!;
    if (!/pct\(|[-+/]/.test(expr)) continue;
    const used = (expr.match(/[A-Za-z_]\w*(?:\.\w+)+/g) ?? []).map((r) => cells.get(r)).filter((c): c is Cell => !!c);
    const mixed = used.some((a, i) =>
      used.slice(i + 1).some((b) => {
        if (a.col === b.col) return false;
        // Columns that are conditions ("BM25" / "Ours", "Pre" / "Post") hold the same measure.
        if ([a, b].some((c) => CONDITION_COLUMN.test(c.col) || rowNames.has(c.col.toLowerCase()))) return false;
        return ![...words(a.col)].some((w) => words(b.col).has(w));
      }),
    );
    if (mixed) out.push(m[0]);
  }
  return out;
}

const SAMPLE_SIZE_RE = /\b[Nn]\s*=\s*(?:\{\{\s*([^{}]+?)\s*\}\}|(\d+(?:\.\d+)?\s*[-–—]\s*\d+(?:\.\d+)?|\d*\.\d+))/g;

/** "n = {{ref}}" or "n = 0-54" where the value is not a count of anything. */
export function sampleSizeMismatches(text: string, cells: Map<string, Cell>): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(SAMPLE_SIZE_RE)) {
    if (m[2]) {
      out.push(m[0]);
      continue;
    }
    try {
      if (!/^\d[\d,]*$/.test(evaluateRef(m[1]!, cells).text.trim())) out.push(m[0]);
    } catch {
      /* an unknown reference is reported on its own */
    }
  }
  return out;
}

/** Removes "(n = …)" asides whose value is not a count. */
export function dropBadSampleSizes(text: string, cells: Map<string, Cell>): string {
  let out = text;
  for (const bad of sampleSizeMismatches(text, cells)) {
    for (const aside of [` (${bad})`, `(${bad})`]) out = out.split(aside).join("");
  }
  return out;
}

/** A "%" written after a value whose table column is not a percentage (e.g. a score of 25.9 written as "25.9%"). */
export function percentMismatches(text: string, cells: Map<string, Cell>): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}\s*%/g)) {
    const expr = m[1]!;
    if (/pct\(/.test(expr)) continue;
    const used = (expr.match(/[A-Za-z_]\w*(?:\.\w+)+/g) ?? []).map((r) => cells.get(r)).filter((c): c is Cell => !!c);
    // Metrics usually reported as percentages are fine even when the column header doesn't say "%".
    const pctLike = /%|percent|rate|proportion|share|recall|precision|accuracy|\bacc\b|f1|auc|coverage|agreement/i;
    if (used.length && used.every((c) => !/%/.test(c.raw) && !pctLike.test(c.col))) out.push(m[0]);
  }
  return out;
}

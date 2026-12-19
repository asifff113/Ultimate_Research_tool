// Scoring a matrix against a gold matrix, cell by cell, by the kind of error. There is no single accuracy
// number: a wrong value and a missed value are different failures, and so are an invented value and an honest
// "not found". Pure code, no model.

import { cellOf, hasValue, type Matrix } from "./model.ts";

export const SCORE_CATEGORIES = ["equal", "more", "partial", "deviating", "missed", "invented", "notFoundBoth", "notRun"] as const;
export type ScoreCategory = (typeof SCORE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<ScoreCategory, string> = {
  equal: "equal",
  more: "more (holds the gold value and says more)",
  partial: "partially equal",
  deviating: "deviating",
  missed: "missed (not found, gold has a value)",
  invented: "invented (a value, gold says not found)",
  notFoundBoth: "not found in both",
  notRun: "not extracted yet",
};

// ---------- comparing two values ----------

const EMPTY = new Set(["", "not found", "nf", "n/a", "na", "-", "–", "—", "not reported", "none reported"]);
const STOP = new Set("the a an of in on and or to for with by at as is are was were be".split(" "));

export const isEmptyValue = (v: string) => EMPTY.has(v.normalize("NFKC").trim().toLowerCase().replace(/\.$/, ""));

function tokens(v: string): Set<string> {
  const t = v
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/(\d)\s*-\s*(?=\d)/g, "$1 ")
    .replace(/[^\p{L}\p{N}.\s]/gu, " ")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (/^\d/.test(w) ? String(Number(w)) : w.length > 3 ? w.replace(/s$/, "") : w))
    .map((w) => (w === "NaN" ? "" : w))
    .filter(Boolean);
  return new Set(t);
}

const BOOL: Record<string, boolean> = { yes: true, true: true, y: true, no: false, false: false, n: false };

/** How a value compares with the gold value. Neither is empty. */
export function compareValues(value: string, gold: string): "equal" | "more" | "partial" | "deviating" {
  const bv = BOOL[value.trim().toLowerCase()];
  const bg = BOOL[gold.trim().toLowerCase()];
  if (bv !== undefined && bg !== undefined) return bv === bg ? "equal" : "deviating";
  const v = tokens(value);
  const g = tokens(gold);
  const shared = [...g].filter((x) => v.has(x)).length;
  if (v.size === g.size && shared === g.size) return "equal";
  if (g.size && shared === g.size) return "more";
  if (shared && (shared === v.size || shared / g.size >= 0.5)) return "partial";
  return "deviating";
}

// ---------- gold files ----------

/** A CSV file as rows of cells. Quotes, doubled quotes and line breaks inside quotes are handled; a BOM is dropped. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") (row.push(cell), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c !== "") || row.length > 1) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) (row.push(cell), rows.push(row));
  return rows;
}

export interface GoldRow {
  /** Everything that names the work in this row (id, DOI, citation key, title). */
  keys: string[];
  /** Gold value by column name (lower case). "" means the gold says not found. */
  values: Record<string, string>;
}

const KEY_HEADERS = new Set(["work_id", "id", "work", "doi", "citekey", "title"]);
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
// A cell that starts with an apostrophe before = + - @ was protected from formulas on export; take it off again.
const unprotect = (s: string) => s.replace(/^'(?=[=+\-@])/, "");

/**
 * Reads a gold file: a header row, then one row per work. Columns named work_id, id, work, doi, citekey or title
 * say which work the row is; every other column named like a matrix column gives its gold value. Columns ending in
 * "(quote)" or "(check)" are ignored, so an exported matrix that you corrected by hand can serve as the gold.
 */
export function parseGold(text: string): GoldRow[] {
  const [head, ...body] = parseCsvRows(text);
  if (!head) throw new Error("The gold file is empty.");
  const names = head.map((h) => norm(h));
  if (!names.some((n) => KEY_HEADERS.has(n))) throw new Error("The gold file needs a column that names the work: work_id, id, work, doi, citekey or title.");
  return body.map((r) => {
    const keys: string[] = [];
    const values: Record<string, string> = {};
    names.forEach((n, i) => {
      const v = unprotect((r[i] ?? "").trim());
      if (KEY_HEADERS.has(n)) {
        if (v) keys.push(norm(v));
      } else if (!/\((?:quote|check)\)$/.test(n)) values[n] = isEmptyValue(v) ? "" : v;
    });
    return { keys, values };
  });
}

// ---------- the score ----------

export interface CellScore {
  work: number;
  column: string;
  category: ScoreCategory;
  value: string;
  gold: string;
}

export type Counts = Record<ScoreCategory, number>;

export interface ColumnScore {
  id: string;
  name: string;
  counts: Counts;
}

export interface ScoreReport {
  columns: ColumnScore[];
  /** The same counts summed over columns. There is no accuracy figure: read the categories. */
  totals: Counts;
  cells: CellScore[];
  /** Gold rows that match no work of the matrix. */
  unmatchedGoldRows: number;
  /** Matrix columns the gold file has no column for (not scored). */
  columnsWithoutGold: string[];
}

const zero = (): Counts => Object.fromEntries(SCORE_CATEGORIES.map((c) => [c, 0])) as Counts;

/**
 * Compares the matrix with the gold rows. `keysOf` gives what names a work (its id, DOI, citation key and title,
 * lower case) so a gold row can be matched to it. A value you edited or ticked counts as it stands.
 */
export function scoreMatrix(m: Matrix, gold: GoldRow[], keysOf: (workId: number) => string[]): ScoreReport {
  const goldFor = new Map<number, GoldRow>();
  let unmatched = 0;
  for (const row of gold) {
    const id = m.works.find((w) => !goldFor.has(w) && keysOf(w).some((k) => row.keys.includes(norm(k))));
    if (id === undefined) unmatched++;
    else goldFor.set(id, row);
  }
  const usable = m.columns.filter((c) => gold.some((r) => norm(c.name) in r.values || c.id in r.values));
  const columns: ColumnScore[] = usable.map((c) => ({ id: c.id, name: c.name, counts: zero() }));
  const cells: CellScore[] = [];
  for (const [id, row] of goldFor) {
    for (const [i, c] of usable.entries()) {
      const g = row.values[norm(c.name)] ?? row.values[c.id] ?? "";
      const cell = cellOf(m, id, c.id);
      const value = hasValue(cell) ? cell.value : "";
      let category: ScoreCategory;
      if (!cell) category = "notRun";
      else if (!value) category = g ? "missed" : "notFoundBoth";
      else category = g ? compareValues(value, g) : "invented";
      columns[i]!.counts[category]++;
      cells.push({ work: id, column: c.id, category, value, gold: g });
    }
  }
  const totals = zero();
  for (const col of columns) for (const k of SCORE_CATEGORIES) totals[k] += col.counts[k];
  return { columns, totals, cells, unmatchedGoldRows: unmatched, columnsWithoutGold: m.columns.filter((c) => !usable.includes(c)).map((c) => c.name) };
}

/** The report as plain text: counts per column and kind, no single accuracy number. */
export function formatScore(r: ScoreReport): string {
  const kinds = SCORE_CATEGORIES.filter((k) => r.totals[k] > 0 || k !== "notRun");
  const rows = [...r.columns.map((c) => [c.name, c.counts] as const), ["All columns", r.totals] as const];
  const width = Math.max(...rows.map(([n]) => n.length), 6);
  const lines = [`${"".padEnd(width)}  ${kinds.map((k) => k.padStart(12)).join("")}`, ...rows.map(([n, c]) => `${n.padEnd(width)}  ${kinds.map((k) => String(c[k]).padStart(12)).join("")}`)];
  if (r.unmatchedGoldRows) lines.push("", `${r.unmatchedGoldRows} row(s) of the gold file match no work of the matrix.`);
  if (r.columnsWithoutGold.length) lines.push(`Not scored (no gold column): ${r.columnsWithoutGold.join(", ")}.`);
  return lines.join("\n");
}

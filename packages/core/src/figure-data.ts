// From a table to the numbers a chart needs, and from a table to a default chart: all by rules, no model.

import type { Project } from "./project.ts";
import { type Table, cellsOf, parseNumber, slug } from "./tables.ts";
import { type ErrorKind, type FigureIssue, type FigureSpec, type SeriesSpec, figureIssue } from "./figures.ts";

type TableContext = Pick<Project, "tables" | "config">;

// ---------- reading the columns ----------

export type Role = "measure" | "sd" | "sem" | "ci_low" | "ci_high" | "n" | "p" | "test" | "replicate" | "text";

export interface ColInfo {
  index: number;
  header: string;
  /** The header without its unit: "Latency" for "Latency (ms)". */
  label: string;
  unit?: string;
  role: Role;
  /** Which measure a statistic column belongs to: "Accuracy" for "Accuracy SD". Empty when the header does not say. */
  base: string;
  numeric: boolean;
  values: (number | null)[];
}

const SD_RE = /(?:^|[^a-z])(?:sd|std|stdev|s\.d\.|standard deviation)(?![a-z])/i;
const SEM_RE = /(?:^|[^a-z])(?:sem|s\.e\.m\.|se|standard error)(?![a-z])/i;
const LOW_RE = /(?:^|[\s_-])(?:lower|low|lo|lcl)(?:[\s_-]*(?:ci|bound|limit))?$|ci[\s_-]*(?:lower|low|lo|l)$/i;
const HIGH_RE = /(?:^|[\s_-])(?:upper|high|hi|ucl)(?:[\s_-]*(?:ci|bound|limit))?$|ci[\s_-]*(?:upper|high|hi|u)$/i;
const N_RE = /^(?:n|n[\s_-](?:per[\s_-]group|samples?|runs?|seeds?|group|obs|total)|count|sample size|group size)$/i;
const P_RE = /^(?:p|p[\s_-]?val(?:ue)?s?|p[\s_-]?adj(?:usted)?|adj\.?\s*p)$/i;
const TEST_RE = /^(?:test|statistical test|test used|test name)$/i;
const REPLICATE_RE = /^(?:run|seed|rep|replicate|trial|fold|split|sample)[\s_-]?\d+$/i;

/** "Latency (ms)" → label "Latency", unit "ms". Statistic words in brackets are not units. */
export function headerParts(h: string): { label: string; unit?: string } {
  const m = /\s*[([]\s*([^)\]]{1,10}?)\s*[)\]]\s*$/.exec(h);
  if (m && !/^(?:sd|sem|se|std|ci|n|p|mean|median|\d+\s*%\s*ci)$/i.test(m[1]!)) return { label: h.slice(0, m.index).trim(), unit: m[1]!.trim() };
  return { label: h.trim() };
}

const stripBase = (h: string, re: RegExp) =>
  slug(
    h
      .replace(re, " ")
      .replace(/\b(?:of|for|ci|bound|limit)\b/gi, " ")
      .replace(/\d+(?:\.\d+)?\s*%/g, " ")
      .replace(/[()[\]±_,-]+/g, " "),
  );

/** A p-value cell: "0.03", ".001", "< .001", "p = .02". */
export function parseP(raw: string): { value: number; bound: boolean } | null {
  const m = /^\s*(?:p\s*)?([<>≤≥=]?)\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*$/i.exec(raw.replace(/−/g, "-"));
  if (!m) return null;
  const value = Number(m[2]);
  return Number.isFinite(value) ? { value, bound: m[1] === "<" || m[1] === "≤" } : null;
}

export function analyseTable(table: Table): { cols: ColInfo[]; measures: ColInfo[]; repeatedLabels: boolean; rowLabelsNumeric: boolean; rowLabelsIncreasing: boolean } {
  const cols: ColInfo[] = table.columns.map((header, index) => {
    const cells = table.rows.map((r) => r.cells[index] ?? "");
    const filled = cells.filter((c) => c !== "");
    const values = cells.map((c) => (c === "" ? null : parseNumber(c).value));
    const numericShare = filled.length ? values.filter((v) => v !== null).length / filled.length : 0;
    let role: Role = "measure";
    let base = "";
    let numeric = numericShare >= 0.6;
    if (REPLICATE_RE.test(header.trim())) role = "replicate";
    else if (N_RE.test(header.trim())) role = "n";
    else if (P_RE.test(header.trim())) {
      role = "p";
      numeric = filled.length > 0 && filled.filter((c) => parseP(c)).length / filled.length >= 0.6;
    } else if (TEST_RE.test(header.trim())) role = "test";
    else if (LOW_RE.test(header.trim())) {
      role = "ci_low";
      base = stripBase(header, LOW_RE);
    } else if (HIGH_RE.test(header.trim())) {
      role = "ci_high";
      base = stripBase(header, HIGH_RE);
    } else if (SD_RE.test(header)) {
      role = "sd";
      base = stripBase(header, SD_RE);
    } else if (SEM_RE.test(header)) {
      role = "sem";
      base = stripBase(header, SEM_RE);
    } else if (!numeric) role = "text";
    const { label, unit } = headerParts(header);
    const cellUnit = filled.length > 0 && filled.every((c) => /%\s*$/.test(c)) ? "%" : undefined;
    return { index, header, label: label || header, unit: unit ?? (role === "measure" || role === "replicate" ? cellUnit : undefined), role, base, numeric, values };
  });
  const labels = table.rows.map((r) => r.label);
  const nums = labels.map((l) => parseNumber(l).value);
  const rowLabelsNumeric = labels.length > 0 && nums.every((v) => v !== null);
  const rowLabelsIncreasing = rowLabelsNumeric && nums.every((v, i) => i === 0 || v! > nums[i - 1]!);
  const repeatedLabels = labels.some((l, i) => l !== "" && labels.indexOf(l) !== i);
  return { cols, measures: cols.filter((c) => c.role === "measure" && c.numeric), repeatedLabels, rowLabelsNumeric, rowLabelsIncreasing };
}

/** The reference of every cell, by row and column index ("" where the cell is empty). Mirrors cellsOf. */
export function refGrid(table: Table): string[][] {
  const refs = cellsOf(table).map((c) => c.ref);
  let next = 0;
  return table.rows.map((r) => r.cells.map((raw) => (raw === "" ? "" : (refs[next++] ?? ""))));
}

/** Does the text say what the bars are? Looks at headers and at the table's caption. */
export function statesKind(kind: ErrorKind, texts: string[]): boolean {
  const joined = texts.join(" ; ");
  if (kind === "sd") return SD_RE.test(joined);
  if (kind === "sem") return SEM_RE.test(joined);
  return /(?:^|[^a-z])(?:ci|confidence interval|credible interval|lcl|ucl)(?![a-z])/i.test(joined) || LOW_RE.test(joined.trim()) || /\d+\s*%\s*ci/i.test(joined);
}

export function ciLevelIn(texts: string[]): number | undefined {
  const m = /(\d{2}(?:\.\d)?)\s*%\s*(?:ci|confidence|credible)/i.exec(texts.join(" "));
  return m ? Number(m[1]) : undefined;
}

// ---------- replicate statistics (computed by code) ----------

const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
/** Two-sided 95% critical value of Student's t. Beyond 30 degrees of freedom a few steps down to the normal 1.96. */
export function tCritical95(df: number): number {
  if (df < 1) return NaN;
  if (df <= 30) return T95[df - 1]!;
  return df <= 40 ? 2.021 : df <= 60 ? 2.0 : df <= 120 ? 1.98 : 1.96;
}

export function describeSample(values: number[], kind: "sd" | "sem" | "ci"): { mean: number; low?: number; high?: number } {
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n < 2) return { mean };
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const half = kind === "sd" ? sd : kind === "sem" ? sd / Math.sqrt(n) : (tCritical95(n - 1) * sd) / Math.sqrt(n);
  return { mean, low: mean - half, high: mean + half };
}

// ---------- resolving a spec against its table ----------

export interface FigurePoint {
  value: number;
  low?: number;
  high?: number;
  n?: number;
  /** The cell as the table wrote it ("0.81 ± 0.02"); computed means are formatted from the values. */
  text: string;
  /** Individual replicates, when the table has them. */
  reps?: number[];
}
export interface ResolvedSeries {
  name: string;
  unit?: string;
  points: (FigurePoint | null)[];
}
export interface Resolved {
  spec: FigureSpec;
  table: Table;
  categories: string[];
  /** Table row indices behind each category (several when replicates share a label). */
  rowsOf: number[][];
  xValues?: number[];
  xLabel: string;
  valueLabel: string;
  unit?: string;
  series: ResolvedSeries[];
  n: (number | undefined)[];
  interval?: { kind: ErrorKind; level?: number; source: "table" | "computed" };
  significance?: { p: (number | null)[]; bound: boolean[]; test: string[]; tests: string[]; correction?: string };
  replicate: boolean;
  /** Cell references of every table value the figure shows. */
  shownRefs: string[];
  /** Table columns written to the source-data CSV: -1 is the row-label column. */
  sourceColumns: number[];
  caption?: string;
}

const lookup = (table: Table, name: string | undefined): number | undefined => {
  if (name === undefined) return undefined;
  const want = name.trim().toLowerCase();
  if (want === table.rowHeader.trim().toLowerCase()) return -1;
  const i = table.columns.findIndex((c) => c.trim().toLowerCase() === want);
  return i === -1 ? undefined : i;
};

const fmt = (v: number, d: number) => v.toFixed(d).replace(/^-0(\.0+)?$/, "0$1");

export function resolveFigure(ctx: TableContext, spec: FigureSpec): { data?: Resolved; issues: FigureIssue[] } {
  const fail = (m: string, fix?: string) => ({ issues: [figureIssue("FIG001", m, fix, spec.id)] });
  const table = ctx.tables.find((t) => t.name === spec.table);
  if (!table) return fail(`Figure ${spec.id}: there is no table "${spec.table}" in results/.`, `Tables: ${ctx.tables.map((t) => t.name).join(", ") || "none"}.`);
  const issues: FigureIssue[] = [];
  const col = (name: string | undefined, what: string): number | undefined => {
    if (name === undefined) return undefined;
    const i = lookup(table, name);
    if (i === undefined) issues.push(figureIssue("FIG001", `Figure ${spec.id}: ${what} "${name}" is not a column of ${table.name}.csv.`, `Columns: ${[table.rowHeader, ...table.columns].join(", ")}.`, spec.id));
    return i;
  };
  const info = analyseTable(table);
  const grid = refGrid(table);

  const xi = spec.x === undefined ? -1 : (col(spec.x, "the x column") ?? -1);
  const repIdx = (spec.replicates ?? []).map((r) => col(r, "the replicate column")).filter((i): i is number => i !== undefined && i >= 0);
  const wide = repIdx.length >= 2;
  const seriesSpecs: SeriesSpec[] = wide && spec.series.length === 0 ? [{ column: spec.replicates![0]!, label: spec.valueLabel ?? "Value" }] : spec.series;

  const cellText = (ri: number, ci: number) => (ci === -1 ? (table.rows[ri]!.label ?? "") : (table.rows[ri]!.cells[ci] ?? ""));
  const num = (ri: number, ci: number | undefined): number | null => (ci === undefined || ci < 0 ? null : (parseNumber(cellText(ri, ci)).value));

  // Categories: the rows, with rows that share a label folded together as replicates.
  const labels = table.rows.map((_, ri) => cellText(ri, xi));
  const folded = info.repeatedLabels && spec.chart !== "heatmap";
  const categories: string[] = [];
  const rowsOf: number[][] = [];
  labels.forEach((label, ri) => {
    const at = folded && label !== "" ? categories.indexOf(label) : -1;
    if (at >= 0) rowsOf[at]!.push(ri);
    else {
      categories.push(label || `row ${ri + 1}`);
      rowsOf.push([ri]);
    }
  });
  const xNums = categories.map((c) => parseNumber(c).value);
  const xValues = spec.chart === "line" && xNums.every((v) => v !== null) ? (xNums as number[]) : undefined;

  const nIdx = col(spec.n?.column, "the n column");
  const wantsBars = seriesSpecs.some((s) => s.spread || s.low || s.high || s.inlineSpread);
  const series: ResolvedSeries[] = [];
  const shown = new Set<string>();
  const sourceCols: number[] = [-1];
  const keep = (ci: number | undefined) => {
    if (ci === undefined || sourceCols.includes(ci)) return;
    sourceCols.push(ci);
  };
  const show = (ri: number, ci: number | undefined) => {
    if (ci !== undefined && ci >= 0 && grid[ri]?.[ci]) shown.add(grid[ri]![ci]!);
  };
  keep(xi);

  const computed = spec.interval && spec.interval !== "none" ? spec.interval : wide || folded ? "sd" : undefined;
  const replicateMode = wide || folded;

  for (const s of seriesSpecs) {
    const vi = wide && spec.series.length === 0 ? repIdx[0] : col(s.column, "the series column");
    const si = col(s.spread, "the spread column");
    const li = col(s.low, "the low column");
    const hi = col(s.high, "the high column");
    if (vi === undefined) continue;
    keep(vi);
    if (!wide) [si, li, hi].forEach(keep);
    const head = vi >= 0 ? info.cols[vi]! : undefined;
    if (head && !wide && head.values.every((v) => v === null)) issues.push(figureIssue("FIG001", `Figure ${spec.id}: column "${s.column}" holds no numbers.`, undefined, spec.id));
    const points = categories.map((_, ci) => {
      const rows = rowsOf[ci]!;
      const reps: number[] = [];
      let decimals = 0;
      const take = (r: number, ci: number) => {
        const parsed = parseNumber(cellText(r, ci));
        if (parsed.value === null) return;
        reps.push(parsed.value);
        decimals = Math.max(decimals, parsed.decimals);
        show(r, ci);
      };
      if (wide) for (const r of rows) for (const ri of repIdx) take(r, ri);
      else if (rows.length > 1) for (const r of rows) take(r, vi);
      if (reps.length > 0 && replicateMode) {
        const stats = computed ? describeSample(reps, computed) : { mean: reps.reduce((a, b) => a + b, 0) / reps.length };
        return { value: stats.mean, low: stats.low, high: stats.high, n: reps.length, text: fmt(stats.mean, decimals), reps } as FigurePoint;
      }
      const ri = rows[0]!;
      const v = num(ri, vi);
      if (v === null) return null;
      show(ri, vi);
      const raw = cellText(ri, vi);
      let low: number | undefined;
      let high: number | undefined;
      const inline = s.inlineSpread ? /±\s*([-+]?\d*\.?\d+)/.exec(raw) : null;
      if (inline) {
        low = v - Number(inline[1]);
        high = v + Number(inline[1]);
      }
      const sp = num(ri, si);
      if (sp !== null) {
        low = v - sp;
        high = v + sp;
        show(ri, si);
      }
      const lo = num(ri, li);
      const up = num(ri, hi);
      if (lo !== null && up !== null) {
        low = lo;
        high = up;
        show(ri, li);
        show(ri, hi);
      }
      return { value: v, low, high, text: raw } as FigurePoint;
    });
    series.push({ name: s.label ?? head?.label ?? s.column, unit: spec.unit ?? head?.unit, points });
  }
  if (wide) repIdx.forEach(keep);

  // Group size.
  const n = categories.map((_, ci) => {
    const fromReps = series[0]?.points[ci]?.reps?.length;
    if (fromReps) return fromReps;
    if (nIdx !== undefined && nIdx >= 0) {
      const v = num(rowsOf[ci]![0]!, nIdx);
      if (v !== null) {
        show(rowsOf[ci]![0]!, nIdx);
        return Math.round(v);
      }
    }
    return spec.n?.value;
  });
  keep(nIdx);
  series.forEach((s) => s.points.forEach((pt, ci) => pt && (pt.n = n[ci])));

  // Significance.
  let significance: Resolved["significance"];
  if (spec.significance) {
    const pi = col(spec.significance.p, "the p column");
    const ti = col(spec.significance.test, "the test column");
    keep(pi);
    keep(ti);
    const parsed = categories.map((_, ci) => (pi === undefined || pi < 0 ? null : parseP(cellText(rowsOf[ci]![0]!, pi))));
    const tests = categories.map((_, ci) => (ti === undefined || ti < 0 ? "" : cellText(rowsOf[ci]![0]!, ti)));
    significance = { p: parsed.map((x) => x?.value ?? null), bound: parsed.map((x) => x?.bound ?? false), test: tests, tests: [...new Set(tests.filter(Boolean))], correction: spec.significance.correction };
  }

  // What the intervals are.
  let interval: Resolved["interval"];
  if (series.some((s) => s.points.some((pt) => pt && pt.low !== undefined))) {
    if (replicateMode && computed && !wantsBars) interval = { kind: computed, level: computed === "ci" ? 95 : undefined, source: "computed" };
    else if (spec.errorKind) interval = { kind: spec.errorKind, level: spec.errorKind === "ci" ? (spec.ciLevel ?? ciLevelIn([...seriesSpecs.flatMap((s) => [s.spread, s.low, s.high, s.column]).filter((x): x is string => !!x), table.rowHeader, ctx.config.tables[table.name]?.caption ?? ""]) ?? 95) : undefined, source: "table" };
  }

  const head0 = series[0];
  const shareUnit = series.every((s) => s.unit === head0?.unit);
  const names = series.map((s) => s.name);
  const valueLabel = spec.valueLabel ?? (series.length === 1 ? head0!.name : names.join(", ").length <= 30 ? names.join(", ") : (shareUnit && head0?.unit) || "Value");
  const all: number[] = [];
  for (const s of series) for (const pt of s.points) if (pt) all.push(pt.value, ...(pt.low !== undefined ? [pt.low] : []), ...(pt.high !== undefined ? [pt.high] : []), ...(pt.reps ?? []));
  if (all.length === 0 && issues.length === 0) issues.push(figureIssue("FIG001", `Figure ${spec.id}: none of the chosen columns holds a number.`, undefined, spec.id));
  if (issues.length) return { issues };

  const data: Resolved = {
    spec,
    table,
    categories,
    rowsOf,
    xValues,
    xLabel: spec.xLabel ?? (xi === -1 ? table.rowHeader : table.columns[xi]!) ?? "",
    valueLabel,
    unit: spec.unit ?? (shareUnit ? head0?.unit : undefined),
    series,
    n,
    interval,
    significance,
    replicate: replicateMode,
    shownRefs: [...shown],
    sourceColumns: sourceCols,
    caption: ctx.config.tables[table.name]?.caption,
  };
  return { data, issues };
}

/** Smallest and largest value the figure must make room for, intervals and replicates included. */
export function dataExtent(d: Resolved): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of d.series)
    for (const pt of s.points) {
      if (!pt) continue;
      for (const v of [pt.value, pt.low, pt.high, ...(pt.reps ?? [])]) if (v !== undefined) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  return [lo, hi];
}

// ---------- the default chart ----------

export interface Inference {
  specs: FigureSpec[];
  /** What the rules saw and chose not to do, for the researcher. */
  notes: string[];
}

const maxAbs = (c: ColInfo) => Math.max(0, ...c.values.filter((v): v is number => v !== null).map(Math.abs));

/** Columns that can share one axis: same unit, and magnitudes within a factor of ten. */
function scaleGroups(cols: ColInfo[]): ColInfo[][] {
  const groups: ColInfo[][] = [];
  for (const c of cols) {
    const g = groups.find((grp) => (grp[0]!.unit ?? "") === (c.unit ?? "") && Math.max(maxAbs(grp[0]!), maxAbs(c)) <= 10 * Math.max(1e-9, Math.min(maxAbs(grp[0]!), maxAbs(c))));
    if (g) g.push(c);
    else groups.push([c]);
  }
  return groups;
}

const idFor = (table: Table, suffix = "") => `${slug(table.name).replace(/_/g, "-") || "table"}${suffix}`;

/**
 * Default charts for one table. Every spec it returns passes the validator: error bars are attached only when the
 * table states their kind and the n, stars only when it gives the test and the p-value.
 */
export function inferSpecs(table: Table, caption?: string): Inference {
  const notes: string[] = [];
  const { cols, measures, repeatedLabels, rowLabelsIncreasing, rowLabelsNumeric } = analyseTable(table);
  const byRole = (r: Role) => cols.filter((c) => c.role === r);
  const base = { table: table.name, chartBy: "rules" as const };
  const nCol = byRole("n")[0];
  const pCol = byRole("p").find((c) => c.numeric);
  const testCol = byRole("test")[0];
  const significance = pCol && testCol ? { p: pCol.header, test: testCol.header } : undefined;
  if ((pCol || testCol) && !significance) notes.push("No stars: they need both a p-value column and a column naming the test.");
  const specs: FigureSpec[] = [];
  const stated = (kind: ErrorKind, c: ColInfo[]) => statesKind(kind, [...c.map((x) => x.header), caption ?? ""]);

  // 1. Effects with intervals: forest plot.
  const lows = byRole("ci_low");
  const highs = byRole("ci_high");
  if (lows.length && highs.length && table.rows.length >= 2) {
    const low = lows[0]!;
    const high = highs[0]!;
    const estimate = measures.find((m) => slug(m.label) === low.base) ?? [...measures].reverse().find((m) => m.index < low.index) ?? measures[0];
    if (estimate) {
      if (nCol) {
        specs.push({ ...base, id: idFor(table), chart: "forest", series: [{ column: estimate.header, low: low.header, high: high.header }], errorKind: "ci", n: { column: nCol.header }, reference: /\b(?:or|hr|rr|odds|hazard|risk ratio|ratio)\b/i.test(`${estimate.header} ${caption ?? ""}`) ? 1 : 0 } as FigureSpec);
        return { specs, notes };
      }
      notes.push("A forest plot needs the group size n (a column named n): none was found, so only the estimates are plotted.");
    }
  }

  // 2. Replicates: every point is drawn, with an interval the code computes.
  const reps = byRole("replicate").filter((c) => c.numeric);
  if (reps.length >= 2) {
    specs.push({ ...base, id: idFor(table), chart: "dot", replicates: reps.map((c) => c.header), interval: "sd", series: [], ...(significance ? { significance } : {}) } as FigureSpec);
    return { specs, notes };
  }

  // 3. One chart per set of columns that can share an axis.
  const groups = scaleGroups(measures);
  if (!groups.length) {
    notes.push("The table has no numeric column to draw.");
    return { specs, notes };
  }
  if (groups.length > 1) notes.push(`Columns on different scales go in separate figures (${groups.map((g) => g.map((c) => c.header).join(" + ")).join(" | ")}): no dual axes.`);
  groups.forEach((group, gi) => {
    const id = idFor(table, groups.length > 1 ? `-${gi + 1}` : "");
    const series: SeriesSpec[] = group.map((m) => ({ column: m.header }));
    let errorKind: ErrorKind | undefined;
    let nSpec: FigureSpec["n"];
    if (!repeatedLabels) {
      // Error bars only where the table states the kind and the n.
      for (const s of series) {
        const m = group.find((c) => c.header === s.column)!;
        const sd = cols.find((c) => c.role === "sd" && (c.base === slug(m.label) || (!c.base && group.length === 1)));
        const sem = cols.find((c) => c.role === "sem" && (c.base === slug(m.label) || (!c.base && group.length === 1)));
        const lo = cols.find((c) => c.role === "ci_low" && c.base === slug(m.label));
        const hi = cols.find((c) => c.role === "ci_high" && c.base === slug(m.label));
        const kind: ErrorKind | undefined = sd ? "sd" : sem ? "sem" : lo && hi ? "ci" : undefined;
        if (!kind || (errorKind && kind !== errorKind)) continue;
        if (!nCol) {
          notes.push(`${m.label}: the table has a ${kind.toUpperCase()} column but no n, so no error bars are drawn.`);
          continue;
        }
        if (!stated(kind, [sd ?? sem ?? lo!].filter(Boolean))) continue;
        errorKind = kind;
        nSpec = { column: nCol.header };
        if (kind === "ci") Object.assign(s, { low: lo!.header, high: hi!.header });
        else Object.assign(s, { spread: (sd ?? sem)!.header });
      }
    }
    const linear = gi === 0 && rowLabelsNumeric && rowLabelsIncreasing && table.rows.length >= 3;
    const grid = group.length >= 3 && table.rows.length >= 3 && !repeatedLabels && !linear;
    const chart = linear ? "line" : grid ? "heatmap" : "dot";
    const draft: Partial<FigureSpec> = { ...base, id, chart, series, ...(errorKind && chart !== "heatmap" ? { errorKind, n: nSpec } : {}), ...(chart === "dot" && repeatedLabels ? { interval: "sd" as const } : {}), ...(significance && chart === "dot" && gi === 0 ? { significance } : {}) };
    if (chart === "heatmap") for (const s of series) for (const key of ["spread", "low", "high"] as const) delete s[key];
    specs.push(draft as FigureSpec);
  });
  return { specs, notes };
}

/** A plain-English default title: what is plotted, by what. No numbers. */
export function defaultTitle(d: Resolved): string {
  const names = d.series.map((s) => s.name);
  const list = names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const by = d.xLabel || "row";
  switch (d.spec.chart) {
    case "heatmap":
      return `${d.spec.valueLabel ?? (d.series.length > 3 ? "Values" : list)} by ${by} and column`;
    case "forest":
      return `${list} with ${d.interval?.kind === "ci" ? `${d.interval.level ?? 95}% confidence intervals` : "intervals"} by ${by}`;
    case "line":
      return `${list} against ${by}`;
    default:
      return `${d.replicate && d.series.length === 1 && d.spec.replicates ? "Replicate values" : list} by ${by}`;
  }
}

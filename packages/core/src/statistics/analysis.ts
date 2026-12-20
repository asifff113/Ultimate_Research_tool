// The analyses a person runs on a CSV: descriptives, one named test, or a meta-analysis. Each returns the result, a plain
// summary, a table in the shape the writer cites ({{name.row.column}}), figures, and a record of the method and options.
// `saveAnalysis` (save.ts) writes them into a project.

import { z } from "zod";
import { parseCsv, slug } from "../tables.ts";
import { describe, toNumber, type Descriptives } from "./basic.ts";
import { binaryEffect, meanDifference, standardisedMeanDifference, type Effect } from "./effect.ts";
import { CI_METHODS, TAU_METHODS, eggerTest, leaveOneOut, metaAnalysis, subgroupAnalysis, type EggerResult, type LeaveOneOutRow, type MetaResult, type MetaStudy, type SubgroupResult } from "./meta.ts";
import { forestPlot, funnelPlot } from "./plot.ts";
import { DEFAULT_ALPHA, chiSquare, crossTab, fisherExact, kruskalWallis, mannWhitney, oneWayAnova, pairedT, pearson, spearman, studentT, welchAnova, welchT, type Group, type Interval, type TestResult } from "./tests.ts";

// ---------- the data ----------

export interface Dataset {
  columns: string[];
  rows: string[][];
}

export function readDataset(csv: string): Dataset {
  const grid = parseCsv(csv);
  if (grid.length < 2) throw new Error("The file needs a header row and at least one row of data.");
  const columns = grid[0]!.map((c, i) => c || `column ${i + 1}`);
  const seen = new Set<string>();
  for (const c of columns) {
    if (seen.has(c.toLowerCase())) throw new Error(`Two columns are called "${c}". Give each column its own name.`);
    seen.add(c.toLowerCase());
  }
  return { columns, rows: grid.slice(1).map((r) => columns.map((_, i) => r[i] ?? "")) };
}

function col(ds: Dataset, name: string | undefined, what: string): number {
  if (!name) throw new Error(`Choose the column for ${what}.`);
  const i = ds.columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
  if (i < 0) throw new Error(`There is no column "${name}" (for ${what}). The columns are: ${ds.columns.join(", ")}.`);
  return i;
}

const cell = (ds: Dataset, r: number, c: number) => ds.rows[r]![c]!.trim();

/** The numbers of a column, one per row (null where the cell is empty or not a number). */
const numbers = (ds: Dataset, c: number): (number | null)[] => ds.rows.map((_, r) => toNumber(cell(ds, r, c)));

// ---------- what every analysis returns ----------

export interface ResultTable {
  header: string[];
  rows: string[][];
}

export interface FigureOut {
  name: string;
  svg: string;
  caption: string;
}

export interface AnalysisBase {
  kind: "describe" | "test" | "meta";
  /** The table name: the CSV is results/<name>.csv and cells are cited as {{<name>.<row>.<column>}}. */
  name: string;
  title: string;
  /** Plain-language lines for the screen and the command. */
  summary: string[];
  warnings: string[];
  table: ResultTable;
  figures: FigureOut[];
  /** Everything needed to repeat the analysis and to describe it in a methods section. */
  record: Record<string, unknown>;
}

const fix = (v: number | null | undefined, d = 4): string => (v === null || v === undefined || !Number.isFinite(v) ? "" : String(+v.toFixed(d)));
const pStr = (p: number | null | undefined): string => (p === null || p === undefined || !Number.isFinite(p) ? "" : p >= 0.0001 ? p.toFixed(4) : p.toExponential(2));
const sig = (v: number | null | undefined, d = 4): string => (v === null || v === undefined || !Number.isFinite(v) ? "" : String(+v.toPrecision(d)));
export const fmtP = (p: number): string => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);
const ci = (i: Interval | null) => (i ? `${fix(i.value, 3)} (${fix(i.level * 100, 0)}% CI ${i.lower === null ? "n/a" : fix(i.lower, 3)} to ${i.upper === null ? "n/a" : fix(i.upper, 3)})` : "");

// ---------- descriptives ----------

export interface DescribeSpec {
  /** Columns to describe; all of them when empty. */
  columns?: string[];
  /** Describe each numeric column within the levels of this column. */
  by?: string;
  name?: string;
}

export interface NumericSummary extends Descriptives {
  name: string;
  type: "numeric";
  group?: string;
}
export interface CategoricalSummary {
  name: string;
  type: "categorical";
  n: number;
  missing: number;
  levels: { value: string; count: number; percent: number }[];
}
export interface DescribeResult {
  variables: (NumericSummary | CategoricalSummary)[];
}
export interface DescribeAnalysis extends AnalysisBase {
  kind: "describe";
  result: DescribeResult;
}

export function runDescribe(ds: Dataset, spec: DescribeSpec = {}): DescribeAnalysis {
  const picked = spec.columns?.length ? spec.columns.map((n) => col(ds, n, "a variable to describe")) : ds.columns.map((_, i) => i);
  const byIdx = spec.by ? col(ds, spec.by, "the grouping column") : -1;
  const levels = byIdx >= 0 ? [...new Set(ds.rows.map((_, r) => cell(ds, r, byIdx)).filter(Boolean))].sort() : [""];
  const variables: (NumericSummary | CategoricalSummary)[] = [];
  const total = ds.rows.length;
  for (const c of picked) {
    if (c === byIdx) continue;
    const raw = ds.rows.map((_, r) => cell(ds, r, c));
    const filled = raw.filter(Boolean);
    const nums = raw.map(toNumber);
    const isNumeric = filled.length > 0 && filled.every((v) => toNumber(v) !== null);
    if (isNumeric) {
      for (const lv of levels) {
        const vals = ds.rows.flatMap((_, r) => (byIdx < 0 || cell(ds, r, byIdx) === lv ? (nums[r] === null ? [] : [nums[r]!]) : []));
        const count = byIdx < 0 ? total : ds.rows.filter((_, r) => cell(ds, r, byIdx) === lv).length;
        variables.push({ name: ds.columns[c]!, type: "numeric", ...(byIdx >= 0 ? { group: lv } : {}), ...describe(vals, count) });
      }
    } else {
      const counts = new Map<string, number>();
      for (const v of filled) counts.set(v, (counts.get(v) ?? 0) + 1);
      variables.push({
        name: ds.columns[c]!,
        type: "categorical",
        n: filled.length,
        missing: total - filled.length,
        levels: [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count, percent: (count / filled.length) * 100 })),
      });
    }
  }
  if (!variables.length) throw new Error("There is nothing to describe: choose at least one column other than the grouping column.");
  const header = ["variable", "n", "missing", "mean", "sd", "sem", "median", "q1", "q3", "iqr", "min", "max", "percent"];
  const rows: string[][] = [];
  const summary: string[] = [];
  for (const v of variables) {
    if (v.type === "numeric") {
      const label = v.group !== undefined ? `${v.name} ${v.group}` : v.name;
      rows.push([label, String(v.n), String(v.missing), sig(v.mean), sig(v.sd), sig(v.sem), sig(v.median), sig(v.q1), sig(v.q3), sig(v.iqr), sig(v.min), sig(v.max), ""]);
      summary.push(`${label}: n = ${v.n}${v.missing ? ` (${v.missing} missing)` : ""}, mean ${sig(v.mean, 3) || "n/a"}, SD ${sig(v.sd, 3) || "n/a"}, median ${sig(v.median, 3) || "n/a"} (IQR ${sig(v.q1, 3) || "?"} to ${sig(v.q3, 3) || "?"}).`);
    } else {
      for (const l of v.levels) rows.push([`${v.name} ${l.value}`, String(l.count), String(v.missing), "", "", "", "", "", "", "", "", "", sig(l.percent, 4)]);
      summary.push(`${v.name}: ${v.levels.slice(0, 6).map((l) => `${l.value} ${l.count} (${l.percent.toFixed(1)}%)`).join(", ")}${v.levels.length > 6 ? ", …" : ""}${v.missing ? `; ${v.missing} missing` : ""}.`);
    }
  }
  return {
    kind: "describe",
    name: spec.name ? slug(spec.name) : "descriptives",
    title: "Descriptive statistics",
    summary,
    warnings: [],
    table: { header, rows },
    figures: [],
    record: { tool: "statistics", analysis: "describe", columns: variables.map((v) => v.name), by: spec.by ?? null, quartiles: "type 7 (linear interpolation)", sd: "sample SD (n - 1)", missing: "empty or non-numeric cells are counted as missing and left out" },
    result: { variables },
  };
}

// ---------- tests ----------

export const TESTS = ["welch", "student", "paired", "mann-whitney", "pearson", "spearman", "anova", "welch-anova", "kruskal", "chi-square", "fisher"] as const;
export type TestName = (typeof TESTS)[number];

/** What each test needs and how it is named: shown on the screen and by `urt statistics test --help`. */
export const TEST_INFO: Record<TestName, { label: string; needs: string }> = {
  welch: { label: "Welch's t test (two groups, default)", needs: "a numeric column (value) and a column that splits it into 2 groups (group)" },
  student: { label: "Student's t test (two groups, equal variances)", needs: "value and group (2 groups)" },
  paired: { label: "Paired t test", needs: "two numeric columns, one pair per row (x, y)" },
  "mann-whitney": { label: "Mann-Whitney U test (two groups, ranks)", needs: "value and group (2 groups)" },
  pearson: { label: "Pearson correlation", needs: "two numeric columns (x, y)" },
  spearman: { label: "Spearman rank correlation", needs: "two numeric columns (x, y)" },
  anova: { label: "One-way ANOVA (3 or more groups)", needs: "value and group" },
  "welch-anova": { label: "Welch's ANOVA (3 or more groups, unequal variances)", needs: "value and group" },
  kruskal: { label: "Kruskal-Wallis test (3 or more groups, ranks)", needs: "value and group" },
  "chi-square": { label: "Chi-square test of independence", needs: "two categorical columns (x, y)" },
  fisher: { label: "Fisher's exact test (2 x 2)", needs: "two categorical columns with 2 levels each (x, y)" },
};

export interface TestSpec {
  test: TestName;
  /** Numeric outcome column (group tests). */
  value?: string;
  /** Grouping column (group tests). */
  group?: string;
  x?: string;
  y?: string;
  alpha?: number;
  yates?: boolean;
  name?: string;
}

export interface TestAnalysis extends AnalysisBase {
  kind: "test";
  result: TestResult & { dropped: number };
}

function groupsOf(ds: Dataset, valueCol: number, groupCol: number): { groups: Group[]; dropped: number } {
  const map = new Map<string, number[]>();
  let dropped = 0;
  const nums = numbers(ds, valueCol);
  ds.rows.forEach((_, r) => {
    const g = cell(ds, r, groupCol);
    const v = nums[r] ?? null;
    if (!g || v === null) return void dropped++;
    if (!map.has(g)) map.set(g, []);
    map.get(g)!.push(v);
  });
  return { groups: [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, values]) => ({ name, values })), dropped };
}

function pairsOf(ds: Dataset, xc: number, yc: number): { x: number[]; y: number[]; dropped: number } {
  const a = numbers(ds, xc);
  const b = numbers(ds, yc);
  const x: number[] = [];
  const y: number[] = [];
  let dropped = 0;
  ds.rows.forEach((_, r) => {
    if (a[r] === null || b[r] === null) dropped++;
    else {
      x.push(a[r]!);
      y.push(b[r]!);
    }
  });
  return { x, y, dropped };
}

export function runTest(ds: Dataset, spec: TestSpec): TestAnalysis {
  const alpha = spec.alpha ?? DEFAULT_ALPHA;
  if (!(alpha > 0 && alpha < 1)) throw new Error("The significance level (alpha) must be between 0 and 1, for example 0.05.");
  const t = spec.test;
  if (!TESTS.includes(t)) throw new Error(`Unknown test "${t}". Tests: ${TESTS.join(", ")}.`);
  let result: TestResult;
  let dropped = 0;
  let labelParts: string[];
  const twoGroups = (groups: Group[]) => {
    if (groups.length !== 2) throw new Error(`${TEST_INFO[t].label} compares exactly 2 groups, but "${spec.group}" has ${groups.length}${groups.length ? ` (${groups.map((g) => g.name).join(", ")})` : ""}. For 3 or more groups use anova, welch-anova or kruskal.`);
    return groups;
  };
  if (t === "welch" || t === "student" || t === "mann-whitney" || t === "anova" || t === "welch-anova" || t === "kruskal") {
    const vc = col(ds, spec.value, "the numbers to compare (value)");
    const gc = col(ds, spec.group, "the groups (group)");
    const g = groupsOf(ds, vc, gc);
    dropped = g.dropped;
    labelParts = [ds.columns[vc]!, "by", ds.columns[gc]!];
    if (t === "welch" || t === "student" || t === "mann-whitney") {
      const [a, b] = twoGroups(g.groups) as [Group, Group];
      const run = t === "welch" ? welchT : t === "student" ? studentT : mannWhitney;
      result = run(a.values, b.values, { alpha });
      result.assumptions.forEach((c) => {
        if (c.group === "group 1") c.group = a.name;
        if (c.group === "group 2") c.group = b.name;
      });
      result.warnings = result.warnings.map((w) => w.replace("(group 1)", `(${a.name})`).replace("(group 2)", `(${b.name})`));
      result.details = { ...result.details, group1: a.name, group2: b.name };
    } else {
      result = (t === "anova" ? oneWayAnova : t === "welch-anova" ? welchAnova : kruskalWallis)(g.groups, { alpha });
    }
  } else if (t === "paired" || t === "pearson" || t === "spearman") {
    const xc = col(ds, spec.x, "the first column (x)");
    const yc = col(ds, spec.y, "the second column (y)");
    const p = pairsOf(ds, xc, yc);
    dropped = p.dropped;
    labelParts = [ds.columns[xc]!, "and", ds.columns[yc]!];
    result = (t === "paired" ? pairedT : t === "pearson" ? pearson : spearman)(p.x, p.y, { alpha });
    result.assumptions.forEach((c) => {
      if (c.group === "column 1") c.group = ds.columns[xc]!;
      if (c.group === "column 2") c.group = ds.columns[yc]!;
    });
  } else {
    const xc = col(ds, spec.x, "the first categorical column (x)");
    const yc = col(ds, spec.y, "the second categorical column (y)");
    const a: string[] = [];
    const b: string[] = [];
    ds.rows.forEach((_, r) => {
      const u = cell(ds, r, xc);
      const v = cell(ds, r, yc);
      if (!u || !v) dropped++;
      else {
        a.push(u);
        b.push(v);
      }
    });
    labelParts = [ds.columns[xc]!, "and", ds.columns[yc]!];
    const tab = crossTab(a, b);
    if (t === "fisher") {
      if (tab.rows.length !== 2 || tab.cols.length !== 2) throw new Error(`Fisher's exact test needs two variables with exactly 2 levels each; "${ds.columns[xc]}" has ${tab.rows.length} and "${ds.columns[yc]}" has ${tab.cols.length}. Use the chi-square test for larger tables.`);
      result = fisherExact(tab.counts[0]![0]!, tab.counts[0]![1]!, tab.counts[1]![0]!, tab.counts[1]![1]!, { alpha });
    } else result = chiSquare(tab, { alpha, yates: spec.yates });
    result.details = { ...result.details, rows: tab.rows.join(" | "), columns: tab.cols.join(" | ") };
  }

  const name = spec.name ? slug(spec.name) : slug(`${t} ${labelParts.join(" ")}`);
  const warnings = [...result.warnings, ...(dropped ? [`${dropped} row(s) were left out because a needed cell is empty or not a number.`] : [])];
  const header = ["item", "statistic", "df", "df2", "p", "estimate", "estimate_lower", "estimate_upper", "effect", "effect_lower", "effect_upper", "n"];
  const [df1, df2] = Array.isArray(result.df) ? result.df : [result.df, null];
  const rows: string[][] = [
    [
      "test",
      sig(result.statistic),
      sig(df1),
      sig(df2),
      pStr(result.p),
      sig(result.estimate?.value),
      sig(result.estimate?.lower),
      sig(result.estimate?.upper),
      sig(result.effect?.value),
      sig(result.effect?.lower),
      sig(result.effect?.upper),
      String(result.n.reduce((a, b) => a + b, 0)),
    ],
  ];
  for (const c of result.assumptions) {
    if (c.statistic === null && c.p === null) continue;
    rows.push([slug(`${c.test} ${c.group ?? ""}`), sig(c.statistic), "", "", pStr(c.p), "", "", "", "", "", "", ""]);
  }
  const summary = [
    `${result.test}: ${result.statisticName === "none (exact test)" ? "" : `${result.statisticName} = ${sig(result.statistic, 4)}, `}${df1 !== null ? `df = ${Array.isArray(result.df) ? `${sig(df1)}, ${sig(df2)}` : sig(df1)}, ` : ""}${fmtP(result.p)}.`,
    ...(result.estimate ? [`${result.estimate.name}: ${ci(result.estimate)}.`] : []),
    ...(result.effect ? [`${result.effect.name}: ${ci(result.effect)}.`] : []),
    result.method,
    ...result.assumptions.filter((a) => a.p !== null || a.passed === null).map((a) => `Check, ${a.name.toLowerCase()}${a.group ? ` (${a.group})` : ""}, ${a.test}: ${a.note}`),
    ...(result.suggestion && result.warnings.length ? [`Alternative: ${result.suggestion}`] : []),
  ];
  return {
    kind: "test",
    name,
    title: result.test,
    summary,
    warnings,
    table: { header, rows },
    figures: [],
    record: {
      tool: "statistics",
      analysis: "test",
      test: result.test,
      method: result.method,
      options: { test: t, value: spec.value ?? null, group: spec.group ?? null, x: spec.x ?? null, y: spec.y ?? null, alpha, yates: spec.yates ?? false },
      n: result.n,
      rowsLeftOut: dropped,
      effect: result.effect ? { name: result.effect.name, method: result.effect.method, level: result.effect.level } : null,
      assumptionChecks: result.assumptions.map((a) => ({ name: a.name, test: a.test, group: a.group ?? null, statistic: a.statistic, p: a.p, passed: a.passed })),
      warnings,
      suggestion: result.suggestion,
    },
    result: { ...result, dropped },
  };
}

// ---------- meta-analysis ----------

export const MEASURES = ["OR", "RR", "RD", "MD", "SMD", "GEN"] as const;
export type Measure = (typeof MEASURES)[number];

export const MEASURE_INFO: Record<Measure, { label: string; log: boolean; needs: string }> = {
  OR: { label: "Odds ratio (analysed as the log odds ratio)", log: true, needs: "events and non-events (or group sizes) in each group: a, b, c, d or a, n1, c, n2" },
  RR: { label: "Risk ratio (analysed as the log risk ratio)", log: true, needs: "events and non-events (or group sizes) in each group: a, b, c, d or a, n1, c, n2" },
  RD: { label: "Risk difference", log: false, needs: "events and non-events (or group sizes) in each group: a, b, c, d or a, n1, c, n2" },
  MD: { label: "Mean difference", log: false, needs: "m1, sd1, n1, m2, sd2, n2" },
  SMD: { label: "Standardised mean difference (Hedges' g)", log: false, needs: "m1, sd1, n1, m2, sd2, n2" },
  GEN: { label: "Effects you already have", log: false, needs: "yi and either vi (variance) or sei (standard error)" },
};

export const MetaSpec = z.object({
  measure: z.enum(MEASURES),
  /** Column names for the inputs of the measure. */
  columns: z.record(z.string(), z.string()).default({}),
  label: z.string().optional(),
  subgroup: z.string().optional(),
  model: z.enum(["fixed", "random"]).default("random"),
  tauMethod: z.enum(TAU_METHODS as [string, ...string[]]).default("REML"),
  ci: z.enum(CI_METHODS as [string, ...string[]]).default("wald"),
  level: z.number().gt(0).lt(1).default(0.95),
  predictionDf: z.enum(["k-2", "k-1", "z"]).default("k-2"),
  /** Variance of a mean difference: "unequal" (no common SD) or "pooled". */
  variance: z.enum(["unequal", "pooled"]).default("unequal"),
  /** Continuity correction for empty cells: the amount, and when to add it. */
  add: z.number().min(0).default(0.5),
  addTo: z.enum(["only0", "all", "none"]).default("only0"),
  leaveOneOut: z.boolean().default(false),
  name: z.string().optional(),
  title: z.string().optional(),
});
export type MetaSpecInput = z.input<typeof MetaSpec>;

export interface MetaAnalysisOut extends AnalysisBase {
  kind: "meta";
  result: {
    measure: Measure;
    scale: "log" | "identity";
    pooled: MetaResult;
    egger: EggerResult;
    subgroups: SubgroupResult | null;
    leaveOneOut: LeaveOneOutRow[] | null;
    dropped: { row: number; reason: string }[];
  };
}

function studiesFrom(ds: Dataset, s: z.output<typeof MetaSpec>): { studies: MetaStudy[]; notes: string[]; dropped: { row: number; reason: string }[] } {
  const c = s.columns;
  const need = (key: string, what: string) => col(ds, c[key], what);
  const labelCol = s.label ? col(ds, s.label, "the study label") : -1;
  const subCol = s.subgroup ? col(ds, s.subgroup, "the subgroup") : -1;
  const get = (idx: number) => numbers(ds, idx);
  const inputs: Record<string, (number | null)[]> = {};
  const want: string[] = s.measure === "OR" || s.measure === "RR" || s.measure === "RD" ? ["a", "c"] : s.measure === "GEN" ? ["yi"] : ["m1", "sd1", "n1", "m2", "sd2", "n2"];
  for (const k of want) inputs[k] = get(need(k, `${k} (${MEASURE_INFO[s.measure].needs})`));
  if (s.measure === "OR" || s.measure === "RR" || s.measure === "RD") {
    if (c.b && c.d) {
      inputs.b = get(need("b", "b"));
      inputs.d = get(need("d", "d"));
    } else if (c.n1 && c.n2) {
      const n1 = get(need("n1", "n1"));
      const n2 = get(need("n2", "n2"));
      inputs.b = n1.map((v, i) => (v === null || inputs.a![i] === null ? null : v - inputs.a![i]!));
      inputs.d = n2.map((v, i) => (v === null || inputs.c![i] === null ? null : v - inputs.c![i]!));
    } else throw new Error(`For ${s.measure}, choose the non-event columns (b and d) or the group sizes (n1 and n2) as well as a and c.`);
  }
  if (s.measure === "GEN") {
    if (c.vi) inputs.vi = get(need("vi", "vi"));
    else if (c.sei) inputs.vi = get(need("sei", "sei")).map((v) => (v === null ? null : v * v));
    else throw new Error("For ready-made effects, choose the variance column (vi) or the standard-error column (sei) as well as yi.");
  }
  const notes: string[] = [];
  const dropped: { row: number; reason: string }[] = [];
  const studies: MetaStudy[] = [];
  ds.rows.forEach((_, r) => {
    const get1 = (k: string) => inputs[k]![r] ?? null;
    const keys = Object.keys(inputs);
    if (keys.some((k) => get1(k) === null)) return void dropped.push({ row: r + 2, reason: "a needed cell is empty or not a number" });
    let e: Effect;
    try {
      if (s.measure === "GEN") e = { yi: get1("yi")!, vi: get1("vi")!, notes: [] };
      else if (s.measure === "MD" || s.measure === "SMD") {
        const g = { m1: get1("m1")!, sd1: get1("sd1")!, n1: get1("n1")!, m2: get1("m2")!, sd2: get1("sd2")!, n2: get1("n2")! };
        e = s.measure === "MD" ? meanDifference(g, s.variance) : standardisedMeanDifference(g);
      } else e = binaryEffect({ a: get1("a")!, b: get1("b")!, c: get1("c")!, d: get1("d")! }, s.measure, { add: s.add, to: s.addTo });
    } catch (err) {
      return void dropped.push({ row: r + 2, reason: (err as Error).message });
    }
    const label = labelCol >= 0 ? cell(ds, r, labelCol) || `row ${r + 2}` : `Study ${r + 1}`;
    if (!(e.vi > 0) || !Number.isFinite(e.yi) || !Number.isFinite(e.vi)) return void dropped.push({ row: r + 2, reason: "the effect or its variance cannot be computed from these numbers" });
    if (e.notes.length) notes.push(`${label}: ${e.notes.join(", ")}`);
    const sub = subCol >= 0 ? cell(ds, r, subCol) : "";
    studies.push({ label, yi: e.yi, vi: e.vi, ...(subCol >= 0 ? { subgroup: sub || "(blank)" } : {}) });
  });
  return { studies, notes, dropped };
}

export function runMeta(ds: Dataset, input: MetaSpecInput): MetaAnalysisOut {
  const s = MetaSpec.parse(input);
  const { studies, notes, dropped } = studiesFrom(ds, s);
  if (!studies.length) throw new Error("No row has all the numbers this analysis needs.");
  const info = MEASURE_INFO[s.measure];
  const opts = { model: s.model, tauMethod: s.tauMethod as (typeof TAU_METHODS)[number], ci: s.ci as (typeof CI_METHODS)[number], level: s.level, predictionDf: s.predictionDf };
  const pooled = metaAnalysis(studies, opts);
  const egger = eggerTest(studies);
  const subgroups = s.subgroup ? subgroupAnalysis(studies, opts) : null;
  const loo = s.leaveOneOut ? leaveOneOut(studies, opts) : null;
  const warnings = [...pooled.warnings, ...(subgroups?.warnings ?? []), ...(dropped.length ? [`${dropped.length} row(s) were left out: ${dropped.slice(0, 5).map((d) => `row ${d.row} (${d.reason})`).join("; ")}${dropped.length > 5 ? "; …" : ""}.`] : []), ...(notes.length ? [`Continuity correction: ${notes.slice(0, 5).join("; ")}${notes.length > 5 ? "; …" : ""}.`] : [])];
  if (s.measure === "SMD" && studies.some((x) => Math.abs(x.yi) > 2)) warnings.push("One or more standardised differences are larger than 2. Check that standard deviations (not standard errors) were entered.");
  if (!egger.ok) warnings.push(`Funnel plot and Egger's test not done: ${egger.reason}`);

  // The table the writer cites.
  const header = ["item", "estimate", "se", "ci_lower", "ci_upper", "statistic", "df", "p", "tau2", "tau2_lower", "tau2_upper", "i2", "h2", "q", "q_df", "q_p", "k", "weight", "ratio", "ratio_lower", "ratio_upper"];
  const row = (label: string, v: Record<string, string>): string[] => [label, ...header.slice(1).map((h) => v[h] ?? "")];
  const ex = (v: number) => (info.log ? sig(Math.exp(v), 4) : "");
  const rows: string[][] = [];
  rows.push(row("pooled", { estimate: sig(pooled.estimate), se: sig(pooled.se), ci_lower: sig(pooled.ciLower), ci_upper: sig(pooled.ciUpper), statistic: sig(pooled.statistic), df: sig(pooled.df), p: pStr(pooled.p), k: String(pooled.k), ratio: ex(pooled.estimate), ratio_lower: ex(pooled.ciLower), ratio_upper: ex(pooled.ciUpper) }));
  if (pooled.predictionInterval) rows.push(row("prediction", { ci_lower: sig(pooled.predictionInterval.lower), ci_upper: sig(pooled.predictionInterval.upper), df: sig(pooled.predictionInterval.df), ratio_lower: ex(pooled.predictionInterval.lower), ratio_upper: ex(pooled.predictionInterval.upper) }));
  rows.push(row("heterogeneity", { tau2: sig(pooled.tau2), tau2_lower: sig(pooled.tau2Lower), tau2_upper: sig(pooled.tau2Upper), i2: sig(pooled.i2), h2: sig(pooled.h2), q: sig(pooled.q), q_df: String(pooled.qDf), q_p: pStr(pooled.qP), k: String(pooled.k) }));
  if (egger.ok) rows.push(row("egger", { estimate: sig(egger.intercept), se: sig(egger.se), statistic: sig(egger.t), df: String(egger.df), p: pStr(egger.p), k: String(pooled.k) }));
  for (const g of subgroups?.groups ?? []) rows.push(row(`subgroup ${g.name}`, { estimate: sig(g.result.estimate), se: sig(g.result.se), ci_lower: sig(g.result.ciLower), ci_upper: sig(g.result.ciUpper), statistic: sig(g.result.statistic), df: sig(g.result.df), p: pStr(g.result.p), tau2: sig(g.result.tau2), i2: sig(g.result.i2), q: sig(g.result.q), q_df: String(g.result.qDf), q_p: pStr(g.result.qP), k: String(g.k), ratio: ex(g.result.estimate), ratio_lower: ex(g.result.ciLower), ratio_upper: ex(g.result.ciUpper) }));
  if (subgroups?.between) rows.push(row("subgroup difference", { q: sig(subgroups.between.q), q_df: String(subgroups.between.df), q_p: pStr(subgroups.between.p), p: pStr(subgroups.between.p) }));
  for (const st of pooled.studies) rows.push(row(`study ${st.label}`, { estimate: sig(st.yi), se: sig(st.se), ci_lower: sig(st.ciLower), ci_upper: sig(st.ciUpper), weight: sig(st.weight, 3), ratio: ex(st.yi), ratio_lower: ex(st.ciLower), ratio_upper: ex(st.ciUpper) }));
  for (const l of loo ?? []) rows.push(row(`without ${l.omitted}`, { estimate: sig(l.estimate), ci_lower: sig(l.ciLower), ci_upper: sig(l.ciUpper), p: pStr(l.p), tau2: sig(l.tau2), i2: sig(l.i2), k: String(l.k), ratio: ex(l.estimate), ratio_lower: ex(l.ciLower), ratio_upper: ex(l.ciUpper) }));

  const measureLabel = s.measure === "OR" ? "Odds ratio" : s.measure === "RR" ? "Risk ratio" : s.measure === "RD" ? "Risk difference" : s.measure === "MD" ? "Mean difference" : s.measure === "SMD" ? "Hedges' g" : "Effect";
  const title = s.title ?? `Meta-analysis of ${measureLabel.toLowerCase()}`;
  const tf = info.log ? ("exp" as const) : ("identity" as const);
  const figures: FigureOut[] = [{ name: "forest", svg: forestPlot(pooled, { transform: tf, measureLabel, title }), caption: `Forest plot of ${pooled.k} studies: ${measureLabel.toLowerCase()} with ${Math.round(s.level * 100)}% confidence intervals; the diamond is the pooled estimate${pooled.predictionInterval ? " and the bar below it the prediction interval" : ""}.` }];
  if (egger.ok) {
    const f = funnelPlot(pooled, { transform: tf, measureLabel });
    if (f.ok) figures.push({ name: "funnel", svg: f.svg, caption: `Funnel plot of ${pooled.k} studies: each point is a study; the dashed lines are the 95% limits expected from sampling error alone around the pooled estimate.` });
  }

  const pr = (v: number) => (info.log ? Math.exp(v) : v);
  const rd = (v: number) => sig(pr(v), 3);
  const summary = [
    `${pooled.model === "fixed" ? "Fixed-effect" : "Random-effects"} pooled ${measureLabel.toLowerCase()}: ${rd(pooled.estimate)} (${Math.round(s.level * 100)}% CI ${rd(pooled.ciLower)} to ${rd(pooled.ciUpper)}), ${pooled.statisticName} = ${sig(pooled.statistic, 3)}${pooled.df !== null ? ` (df ${pooled.df})` : ""}, ${fmtP(pooled.p)}; ${pooled.k} studies.`,
    ...(info.log ? [`On the log scale: ${sig(pooled.estimate, 4)} (SE ${sig(pooled.se, 4)}).`] : []),
    `Heterogeneity: Q = ${sig(pooled.q, 4)} on ${pooled.qDf} df (${fmtP(pooled.qP)}), I\u00b2 = ${sig(pooled.i2, 3)}%, H\u00b2 = ${sig(pooled.h2, 3)}${pooled.model === "random" ? `, tau\u00b2 = ${sig(pooled.tau2, 4)}${pooled.tau2Lower !== null ? ` (${Math.round(s.level * 100)}% CI ${sig(pooled.tau2Lower, 3)} to ${sig(pooled.tau2Upper, 3)})` : ""}` : ""}.`,
    ...(pooled.predictionInterval ? [`Prediction interval: ${rd(pooled.predictionInterval.lower)} to ${rd(pooled.predictionInterval.upper)} (${pooled.predictionInterval.method}).`] : []),
    ...(egger.ok ? [`Egger's test for funnel-plot asymmetry: intercept ${sig(egger.intercept, 3)}, ${fmtP(egger.p)}.`] : []),
    ...(subgroups ? [`Subgroup difference: Q = ${sig(subgroups.between!.q, 3)} on ${subgroups.between!.df} df, ${fmtP(subgroups.between!.p)}.`] : []),
    pooled.method,
  ];
  return {
    kind: "meta",
    name: s.name ? slug(s.name) : "metaanalysis",
    title,
    summary,
    warnings,
    table: { header, rows },
    figures,
    record: {
      tool: "statistics",
      analysis: "meta-analysis",
      method: pooled.method,
      options: { ...opts, measure: s.measure, scale: info.log ? "log" : "identity", variance: s.measure === "MD" ? s.variance : s.measure === "SMD" ? "large-sample (metafor LS)" : null, continuityCorrection: info.log || s.measure === "RD" ? { add: s.add, to: s.addTo } : null, subgroup: s.subgroup ?? null, leaveOneOut: s.leaveOneOut, columns: s.columns },
      studies: pooled.k,
      rowsLeftOut: dropped,
      warnings,
      predictionInterval: pooled.predictionInterval ? { method: pooled.predictionInterval.method, df: pooled.predictionInterval.df } : null,
      small_study_tests: egger.ok ? egger.method : egger.reason,
      referenceValues: "Pinned in packages/core/test/statistics/meta.test.ts against metafor's published output for dat.bcg and dat.normand1999",
    },
    result: { measure: s.measure, scale: info.log ? "log" : "identity", pooled, egger, subgroups, leaveOneOut: loo, dropped },
  };
}

export type Analysis = DescribeAnalysis | TestAnalysis | MetaAnalysisOut;

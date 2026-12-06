// Figures drawn from the researcher's result tables.
//
// The researcher's tables decide the chart; a model never draws anything. A chart is described by a small,
// closed specification (this file). Rules pick a default (figure-data.ts), a validator refuses charts that
// would mislead (figure-rules.ts), and our own SVG code draws them (figure-render.ts). A model may only
// choose from the closed list of chart types and write the title sentence (figure-model.ts).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { paths } from "./project.ts";

/** The only charts that exist. No pie, no 3-D, no area, no second axis. */
export const CHART_TYPES = ["dot", "line", "bar", "heatmap", "forest"] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const CHART_NAMES: Record<ChartType, string> = {
  dot: "Dot or strip plot",
  line: "Line plot",
  bar: "Grouped bar chart",
  heatmap: "Heatmap",
  forest: "Forest plot",
};

/** What the bars or intervals mean. A figure may not draw them without one of these. */
export const ERROR_KINDS = ["sd", "sem", "ci"] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

const SeriesSpec = z.strictObject({
  /** The table column holding the values of this series. */
  column: z.string().min(1),
  /** Name in the legend, when it should differ from the column name. */
  label: z.string().optional(),
  /** Column holding a symmetric half-width (a standard deviation, a standard error). */
  spread: z.string().optional(),
  /** Columns holding the two ends of an interval. */
  low: z.string().optional(),
  high: z.string().optional(),
  /** The spread is written inside the cell: "0.81 ± 0.02". */
  inlineSpread: z.boolean().optional(),
});
export type SeriesSpec = z.infer<typeof SeriesSpec>;

export const FigureSpec = z
  .strictObject({
    /** File-name safe, unique in the project. */
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "use lower-case letters, digits, - and _"),
    /** The file name of a CSV in results/, without ".csv". */
    table: z.string().min(1),
    chart: z.enum(CHART_TYPES),
    /** One sentence. Numbers in it must be {{table.row.col}} references. */
    title: z.string().optional(),
    titleBy: z.enum(["researcher", "model"]).optional(),
    /** Who chose the chart type. "model" triggers the publisher's AI-use disclosure for figures. */
    chartBy: z.enum(["rules", "researcher", "model"]).default("rules"),
    /** The model that chose the chart or wrote the title, as it appears in the disclosure. */
    aiModel: z.string().optional(),
    /** Column that gives the categories or the x values. Left out: the row labels (first column). */
    x: z.string().optional(),
    series: z.array(SeriesSpec).default([]),
    /** Columns that each hold one replicate of the same measurement ("Run 1", "Run 2", …). */
    replicates: z.array(z.string()).optional(),
    /** Replicates only: the interval the code computes from them. */
    interval: z.enum(["sd", "sem", "ci", "none"]).optional(),
    /** What the table's spread or interval columns are. Required when the figure has error bars. */
    errorKind: z.enum(ERROR_KINDS).optional(),
    ciLevel: z.number().min(50).max(99.9).optional(),
    /** Group size: a column of the table, or one number the researcher states. */
    n: z.strictObject({ column: z.string().optional(), value: z.number().int().positive().optional() }).optional(),
    unit: z.string().optional(),
    xLabel: z.string().optional(),
    valueLabel: z.string().optional(),
    /** Value axis range [min, max]. Bars always include zero. */
    range: z.tuple([z.number(), z.number()]).optional(),
    /** Figures with the same panel id are siblings and share one value-axis range. */
    panel: z.string().optional(),
    /** Stars are drawn only when the table supplies both the p-value and the name of the test. */
    significance: z.strictObject({ p: z.string(), test: z.string(), correction: z.string().optional() }).optional(),
    /** Forest plots: where the line of no effect is (0 for differences, 1 for ratios). */
    reference: z.number().optional(),
    /** Heatmaps: one colour scale for the whole table, or one per column. */
    normalize: z.enum(["table", "column"]).optional(),
    /** Export profile id (see figure-profiles.ts) and column width ("single", "double", or millimetres). */
    profile: z.string().optional(),
    width: z.union([z.string(), z.number().positive()]).optional(),
    /** A sentence the researcher wants at the end of the caption. */
    note: z.string().optional(),
  })
  .refine((s) => s.series.length > 0 || (s.replicates?.length ?? 0) >= 2, { message: "give at least one series, or two or more replicate columns" });
export type FigureSpec = z.infer<typeof FigureSpec>;
export type FigureSpecInput = z.input<typeof FigureSpec>;

export type IssueSeverity = "error" | "warning" | "info";
export interface FigureIssue {
  rule: string;
  severity: IssueSeverity;
  message: string;
  fix?: string;
  /** The figure it is about, when known. */
  figure?: string;
}

/** The pre-render validator's rules. Listed in docs/FIGURES.md. */
export const FIGURE_RULES: Record<string, { title: string; severity: IssueSeverity }> = {
  FIG001: { title: "Table, column or value the figure needs is missing", severity: "error" },
  FIG002: { title: "Chart the tool does not draw (pie, 3-D, dual axes)", severity: "error" },
  FIG003: { title: "Bars that do not start at zero", severity: "error" },
  FIG004: { title: "Error bars without a stated kind (SD, SEM or CI)", severity: "error" },
  FIG005: { title: "Error bars without the group size n", severity: "error" },
  FIG006: { title: "The table never says what the bars are", severity: "error" },
  FIG007: { title: "Sibling panels with different axis ranges", severity: "error" },
  FIG008: { title: "Significance marks without the test and p-value in the table", severity: "error" },
  FIG009: { title: "Bars on a small sample (n below 5)", severity: "warning" },
  FIG010: { title: "Forest plot without an interval", severity: "error" },
  FIG011: { title: "Heatmap over columns on different scales", severity: "warning" },
  FIG012: { title: "Line plot with fewer than three points", severity: "warning" },
  FIG013: { title: "Bars of single values with no group size", severity: "info" },
  FIG014: { title: "Title with an invalid reference or a typed number", severity: "error" },
  FIG015: { title: "More series than distinct markers", severity: "warning" },
  FIG016: { title: "Title longer than the publisher allows", severity: "warning" },
  FIG017: { title: "Publisher profile not confirmed", severity: "info" },
};

export const figureIssue = (rule: string, message: string, fix?: string, figure?: string): FigureIssue => ({ rule, severity: FIGURE_RULES[rule]!.severity, message, fix, figure });

// ---------- requests the tool refuses ----------

const NOT_OFFERED = /^(pie|donut|doughnut|area|stacked[-_ ]?area|radar|3d|3-d|bubble|surface|violin|box|boxplot)$/i;
const SECOND_AXIS_KEY = /^(y2|yright|y_right|secondaryaxis|secondary_axis|dualaxis|dual_axis|rightaxis|right_axis|axis2|twinaxis|twin_axis)$/i;
const THREE_D_KEY = /^(3d|is3d|three_d|depth|perspective|zaxis|z_axis|elevation)$/i;

/** Looks at a spec as the researcher wrote it, before the schema: names what is refused and why, instead of a schema error. */
export function rejectedRequests(raw: unknown, figure?: string): FigureIssue[] {
  const out: FigureIssue[] = [];
  const add = (m: string, fix: string) => out.push(figureIssue("FIG002", m, fix, figure));
  const walk = (node: unknown, key = "") => {
    if (Array.isArray(node)) return node.forEach((v) => walk(v, key));
    if (!node || typeof node !== "object") {
      if (key.toLowerCase() === "chart" && typeof node === "string" && NOT_OFFERED.test(node)) add(`"${node}" charts are not drawn. Only ${CHART_TYPES.join(", ")} exist.`, "Pick one of the five chart types; a table or a dot plot shows the same numbers without the distortion.");
      if (/^(axis|yaxis|y_axis)$/i.test(key) && typeof node === "string" && /^(right|secondary|second|y2)$/i.test(node)) add("A second (right-hand) value axis is not drawn.", "Draw two figures and give them the same panel id so they share one axis range.");
      if (/^dimensions?$/i.test(key) && (node === 3 || node === "3")) add("3-D charts are not drawn.", "Use a heatmap for a two-way grid.");
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (SECOND_AXIS_KEY.test(k) && v) add(`"${k}": a second value axis is not drawn.`, "Draw two figures and give them the same panel id so they share one axis range.");
      else if (THREE_D_KEY.test(k) && v) add(`"${k}": 3-D charts are not drawn.`, "Remove it; use a heatmap for a two-way grid.");
      else walk(v, k);
    }
  };
  walk(raw);
  return out;
}

// ---------- storage ----------

export interface FigureFile {
  specs: FigureSpec[];
  issues: FigureIssue[];
}

/** Reads figures.json from the project folder. A bad entry is reported and skipped; the others stay usable. */
export function loadFigureSpecs(dir: string): FigureFile {
  const file = paths(dir).figures;
  if (!existsSync(file)) return { specs: [], issues: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return { specs: [], issues: [figureIssue("FIG001", `figures.json is not valid JSON: ${(e as Error).message}`)] };
  }
  const list = Array.isArray(raw) ? raw : (raw as { figures?: unknown })?.figures;
  if (!Array.isArray(list)) return { specs: [], issues: [figureIssue("FIG001", 'figures.json must hold {"figures": [ … ]}')] };
  const specs: FigureSpec[] = [];
  const issues: FigureIssue[] = [];
  const seen = new Set<string>();
  list.forEach((item, i) => {
    const name = typeof item?.id === "string" ? item.id : `#${i + 1}`;
    const refused = rejectedRequests(item, name);
    if (refused.length) return void issues.push(...refused);
    const parsed = FigureSpec.safeParse(item);
    if (!parsed.success) return void issues.push(figureIssue("FIG001", `Figure ${name}: ${z.prettifyError(parsed.error).replace(/\n/g, " ")}`, undefined, name));
    if (seen.has(parsed.data.id)) return void issues.push(figureIssue("FIG001", `Two figures are called "${parsed.data.id}".`, "Give each figure its own id.", name));
    seen.add(parsed.data.id);
    specs.push(parsed.data);
  });
  return { specs, issues };
}

export function saveFigureSpecs(dir: string, specs: FigureSpec[]): string {
  const file = paths(dir).figures;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ figures: specs }, null, 2) + "\n", "utf8");
  return file;
}

/** The disclosure wording of a model's part in a figure: "chart type chosen", "title written", or both. */
export function modelRole(spec: FigureSpec): "chart" | "title" | "both" | null {
  const chart = spec.chartBy === "model";
  const title = !!spec.title && spec.titleBy === "model";
  return chart && title ? "both" : chart ? "chart" : title ? "title" : null;
}

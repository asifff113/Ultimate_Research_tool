// The validator that runs before any figure is drawn. A chart that breaks a rule with severity "error" is not
// rendered. The rules come from the research report: Weissgerber 2015 (bars hide the data), Krzywinski and Altman
// (say what the bars are), Rougier 2014 (show the full range, no 3-D).

import type { Project } from "./project.ts";
import { evaluateRef, findStrayNumbers, REF_RE } from "./refs.ts";
import { type FigureIssue, type FigureSpec, figureIssue } from "./figures.ts";
import { type Resolved, resolveFigure, statesKind } from "./figure-data.ts";
import { CHECK_SITE, findProfile } from "./figure-profiles.ts";
import { MARKER_SHAPES } from "./svg.ts";

type Ctx = Pick<Project, "tables" | "cells" | "config" | "notesNumbers">;

/** Smallest group size for which bars are not flagged. Weissgerber found a median of four per group. */
export const SMALL_N = 5;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Names from the table that may contain digits ("Recall@20") and so are not typed numbers in a title. */
function tableNames(d: Resolved): string[] {
  const captionTokens = (d.caption ?? "").split(/\s+/).map((t) => t.replace(/^[^\w]+|[^\w]+$/g, "")).filter((t) => /\d/.test(t) && /[A-Za-z]/.test(t));
  return [d.table.rowHeader, ...d.table.columns, ...d.table.rows.map((r) => r.label), ...d.series.map((s) => s.name), ...captionTokens].filter(Boolean).sort((a, b) => b.length - a.length);
}

/** Problems with a title: references that do not resolve and numbers typed by hand. A model's title may contain no bare number at all. */
export function titleIssues(ctx: Pick<Ctx, "cells" | "notesNumbers">, title: string, names: string[], strict: boolean, figure?: string): FigureIssue[] {
  const out: FigureIssue[] = [];
  for (const m of title.matchAll(REF_RE)) {
    try {
      evaluateRef(m[1]!, ctx.cells);
    } catch (e) {
      out.push(figureIssue("FIG014", `The title uses {{${m[1]}}}, which is not a value from your tables (${(e as Error).message}).`, undefined, figure));
    }
  }
  let bare = title.replace(REF_RE, " ");
  bare = bare.replace(/(?<![\w-])[A-Za-z][\w-]*@\d+(?![\w])/g, " ");
  for (const name of names) bare = bare.split(name).join(" ");
  if (strict) {
    if (/\d/.test(bare)) out.push(figureIssue("FIG014", "A number in the title is not a {{table.row.col}} reference.", "Write the number as a reference, or leave it out.", figure));
  } else for (const s of findStrayNumbers(bare, ctx.notesNumbers)) if (!s.inNotes) out.push(figureIssue("FIG014", `The title has a typed number (${s.number}) that is neither a reference nor in your notes.`, undefined, figure));
  return out;
}

/** Everything the validator can say about one figure. Data problems come first; the rest needs resolved data. */
export function validateFigure(ctx: Ctx, spec: FigureSpec, siblings: FigureSpec[] = []): { issues: FigureIssue[]; data?: Resolved } {
  const { data, issues } = resolveFigure(ctx, spec);
  if (!data) return { issues };
  const add = (rule: string, message: string, fix?: string) => issues.push(figureIssue(rule, message, fix, spec.id));
  const table = data.table;
  const caption = ctx.config.tables[table.name]?.caption ?? "";

  // Bars start at zero: the length of a bar is its value.
  if (spec.chart === "bar" && spec.range && (spec.range[0] > 0 || spec.range[1] < 0)) add("FIG003", `The value axis starts at ${spec.range[0]}: bars must include zero.`, "Remove range, or use a dot plot, whose axis may start anywhere.");

  // Error bars: a kind, an n, and the table saying so.
  const tableBars = spec.series.some((s) => s.spread || s.low || s.high || s.inlineSpread);
  if (spec.chart === "forest" && !(spec.series[0]?.low && spec.series[0]?.high)) add("FIG010", "A forest plot needs the two ends of each interval (low and high columns).", 'Add "low" and "high" to the series.');
  if (tableBars || spec.chart === "forest") {
    if (!spec.errorKind) add("FIG004", "The figure draws intervals but does not say whether they are SD, SEM or CI.", 'Set "errorKind" to "sd", "sem" or "ci".');
    else {
      const texts = [...spec.series.flatMap((s) => [s.column, s.spread, s.low, s.high]).filter((x): x is string => !!x), caption];
      if (!statesKind(spec.errorKind, texts) && !(spec.errorKind === "ci" && spec.chart === "forest" && /\bci\b|confidence/i.test(texts.join(" "))))
        add("FIG006", `The table does not say that its spread columns are ${spec.errorKind.toUpperCase()}: neither a column name nor the caption mentions it.`, `Rename the column (for example "Accuracy ${spec.errorKind.toUpperCase()}") or state it in the table's caption in urt.yaml.`);
    }
    if (data.n.every((n) => n === undefined)) add("FIG005", "The figure draws intervals but the group size n is not stated.", 'Add a column named n to the table and set "n": {"column": "n"}, or state it with "n": {"value": 5}.');
  }
  if (spec.errorKind && !tableBars && spec.chart !== "forest") add("FIG004", `"errorKind" is set but no series has a spread or interval column.`, 'Add "spread" (or "low" and "high") to a series, or remove errorKind.');

  // Stars: both the test and the p-value, from the table.
  if (spec.significance) {
    const s = data.significance!;
    const missing = data.categories.filter((_, i) => s.p[i] === null || !s.test[i]);
    if (missing.length === data.categories.length) add("FIG008", "Significance marks need a p-value and the name of the test for each row; the table supplies neither.", "Add a p-value column and a test column to the table.");
    else if (missing.length) add("FIG008", `No p-value or test name for ${missing.length} of ${data.categories.length} rows (${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", …" : ""}).`, "Fill both cells for every row that is compared, or leave the stars out.");
  }

  // Small samples hide behind bars.
  if (spec.chart === "bar") {
    const ns = data.n.filter((n): n is number => n !== undefined);
    if (ns.length && Math.min(...ns) < SMALL_N) add("FIG009", `Bars with n = ${Math.min(...ns)} in at least one group hide the data (Weissgerber et al., 2015).`, "Show the individual points: use the dot or strip plot.");
    else if (!ns.length && !data.interval) add("FIG013", "Each bar is a single value: the table gives no group size.", "That is fine for benchmark tables; say so in the caption (the figure does) or use a dot plot.");
  }

  if (spec.chart === "heatmap" && spec.normalize !== "column") {
    const units = new Set(data.series.map((s) => s.unit ?? ""));
    const tops = data.series.map((s) => Math.max(...s.points.map((p) => Math.abs(p?.value ?? 0))));
    if (units.size > 1 || Math.max(...tops) > 10 * Math.max(1e-9, Math.min(...tops))) add("FIG011", "The columns differ in unit or in size by more than a factor of ten, so one colour scale would hide the smaller ones.", 'Set "normalize": "column" to scale each column on its own, or draw the columns separately.');
  }
  if (spec.chart === "line" && data.categories.length < 3) add("FIG012", "A line through two points says nothing about the shape between them.", "Use a dot plot.");
  if (spec.chart !== "heatmap" && data.series.length > MARKER_SHAPES.length) add("FIG015", `${data.series.length} series: only ${MARKER_SHAPES.length} marker shapes stay distinct in greyscale.`, "Split the figure.");

  // Siblings share one axis range.
  if (spec.panel) {
    const mine = spec.range ? spec.range.join("–") : "";
    for (const other of siblings.filter((s) => s.panel === spec.panel && s.id !== spec.id)) {
      const theirs = other.range ? other.range.join("–") : "";
      if (mine !== theirs && spec.id < other.id) add("FIG007", `Panels ${spec.id} and ${other.id} are siblings (panel "${spec.panel}") but set different ranges.`, "Remove the range from both: the tool then uses one range that covers them all.");
    }
  }

  // The title.
  const profile = findProfile(spec.profile);
  if (spec.title) {
    issues.push(...titleIssues(ctx, spec.title, tableNames(data), spec.titleBy === "model", spec.id));
    const shown = spec.title.replace(REF_RE, "0");
    if (profile.titleWordLimit && words(shown) > profile.titleWordLimit) add("FIG016", `The title has ${words(shown)} words; ${profile.label} allows ${profile.titleWordLimit}.`);
  }
  if (profile.unconfirmed.length) add("FIG017", `${profile.label} profile: ${CHECK_SITE} for ${profile.unconfirmed.join(", ")}.`);
  return { issues, data };
}

/** Validates every spec, with siblings seen by each other. */
export function validateAll(ctx: Ctx, specs: FigureSpec[]): Map<string, { issues: FigureIssue[]; data?: Resolved }> {
  return new Map(specs.map((s) => [s.id, validateFigure(ctx, s, specs)]));
}

export const hasErrors = (issues: FigureIssue[]) => issues.some((i) => i.severity === "error");

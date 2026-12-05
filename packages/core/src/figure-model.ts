// The model's two small jobs in figures, both optional, both checked, both with a rule-based fallback:
//   1. choose a chart type from the closed list and map columns (validated JSON);
//   2. write the title sentence, with every number as a {{table.row.col}} reference.
// It calls only structured() from llm.ts. It never sees or writes SVG, code, or numbers that end up in a chart.

import { z } from "zod";
import type { Project } from "./project.ts";
import { type ChatModel, structured } from "./llm.ts";
import type { Table } from "./tables.ts";
import { CHART_TYPES, type FigureSpec } from "./figures.ts";
import { type Resolved, analyseTable } from "./figure-data.ts";
import { hasErrors, titleIssues, validateFigure } from "./figure-rules.ts";

type Ctx = Pick<Project, "tables" | "cells" | "config" | "notesNumbers">;

export const ChartChoice = z.object({
  chart: z.enum(CHART_TYPES),
  /** The column that gives the categories or x values; an empty string means the row labels. */
  x: z.string(),
  /** Columns that hold the values to plot. */
  y: z.array(z.string()).min(1),
});
export type ChartChoice = z.infer<typeof ChartChoice>;

/** How a model is named in the disclosure: the same wording the AI-use statement uses. */
export const modelLabel = (m: ChatModel) => `${m.model}${m.remote ? ` (${m.provider})` : ", run locally"}`;

/** What the model is told about a table: column kinds and the first rows. No more than a reader of the CSV would see. */
export function tableSummary(table: Table, caption?: string): string {
  const info = analyseTable(table);
  const lines = [`Table "${table.name}"${caption ? `: ${caption}` : ""}`, `Row labels are in the column "${table.rowHeader}".`];
  for (const c of info.cols) lines.push(`- column "${c.header}": ${c.role}${c.unit ? `, unit ${c.unit}` : ""}${c.numeric ? ", numeric" : ""}`);
  if (info.repeatedLabels) lines.push("Some row labels repeat: the rows are replicates of the same condition.");
  lines.push("", "First rows (CSV):", [table.rowHeader, ...table.columns].join(","), ...table.rows.slice(0, 12).map((r) => [r.label, ...r.cells].join(",")));
  return lines.join("\n");
}

const CHOICE_SYSTEM = `You choose how to plot one results table. You do not draw it and you do not write code.
Reply with JSON: chart (one of dot, line, bar, heatmap, forest), x (the column that gives the categories or x values, or "" for the row labels), y (the columns that hold the values to plot).
Guidance: dot is the safe default for conditions with one value each, and for replicates; line only when the first column is an ordered quantity such as size, time or step; heatmap only for a grid of similar values in three or more columns; forest only for estimates with lower and upper interval columns; bar only when the researcher compares a few groups and a baseline at zero matters.
Never mix columns with different units in one chart. Use only the column names you were given.`;

/**
 * Asks the model to choose the chart. Anything that fails validation (unknown column, a chart the table cannot
 * support, a rule of the validator) is dropped and the rule-based spec is returned unchanged.
 */
export async function chooseChart(ctx: Ctx, base: FigureSpec, model: ChatModel): Promise<{ spec: FigureSpec; used: boolean; why?: string }> {
  const table = ctx.tables.find((t) => t.name === base.table);
  if (!table) return { spec: base, used: false, why: "no such table" };
  let choice: ChartChoice;
  try {
    choice = await structured(model, ChartChoice, { system: CHOICE_SYSTEM, user: tableSummary(table, ctx.config.tables[table.name]?.caption), maxTokens: 400 }, 1);
  } catch (e) {
    return { spec: base, used: false, why: (e as Error).message };
  }
  const measures = new Set(analyseTable(table).measures.map((m) => m.header.toLowerCase()));
  const byName = (name: string) => table.columns.find((c) => c.toLowerCase() === name.trim().toLowerCase());
  const y = choice.y.map(byName);
  if (!base.replicates && y.some((c) => !c || !measures.has(c.toLowerCase()))) return { spec: base, used: false, why: "the model named a column that is not a numeric column of the table" };
  const x = choice.x.trim() === "" || choice.x.trim().toLowerCase() === table.rowHeader.toLowerCase() ? undefined : byName(choice.x);
  if (choice.x.trim() !== "" && !x && choice.x.trim().toLowerCase() !== table.rowHeader.toLowerCase()) return { spec: base, used: false, why: "the model named an unknown x column" };
  const series = base.replicates ? base.series : (y as string[]).map((column) => base.series.find((s) => s.column === column) ?? { column });
  const bars = series.some((s) => s.spread || s.low || s.high || s.inlineSpread);
  const candidate: FigureSpec = { ...base, chart: choice.chart, series, x, chartBy: "model", ...(bars || choice.chart === "forest" ? {} : { errorKind: undefined }) };
  const { issues } = validateFigure(ctx, candidate);
  if (hasErrors(issues)) return { spec: base, used: false, why: issues.find((i) => i.severity === "error")!.message };
  return { spec: { ...candidate, aiModel: modelLabel(model) }, used: true };
}

const TITLE_SYSTEM = `You write the one-sentence title of a figure in a research paper. Name what is plotted and by what, in at most 15 words.
You may not type any number. If a number belongs in the title, copy one of the references you are given, exactly, for example {{main.ours.accuracy}}.
Do not interpret the result, do not claim an effect, and do not use words such as significantly or clearly.`;
const Title = z.object({ title: z.string().min(3).max(240) });

/** Asks the model for a title. Rejected (and the caller keeps the rule-based one) if a reference fails or a number is typed. */
export async function proposeTitle(ctx: Ctx, spec: FigureSpec, data: Resolved, model: ChatModel): Promise<{ spec: FigureSpec; used: boolean; why?: string }> {
  const refs = data.shownRefs.slice(0, 24).map((r) => `{{${r}}} = ${ctx.cells.get(r)?.raw ?? ""}`);
  const user = `Chart: ${spec.chart}. Plotted: ${data.series.map((s) => s.name).join(", ")} by ${data.xLabel}.\nTable caption: ${data.caption ?? "(none)"}\nValues you may reference:\n${refs.join("\n")}`;
  let title: string;
  try {
    title = (await structured(model, Title, { system: TITLE_SYSTEM, user, maxTokens: 200 }, 1)).title.trim();
  } catch (e) {
    return { spec, used: false, why: (e as Error).message };
  }
  const names = [data.table.rowHeader, ...data.table.columns, ...data.table.rows.map((r) => r.label), ...data.series.map((s) => s.name)].filter(Boolean).sort((a, b) => b.length - a.length);
  const bad = titleIssues(ctx, title, names, true, spec.id);
  if (bad.length) return { spec, used: false, why: bad[0]!.message };
  if (title.split(/\s+/).length > 25 || /significantly|clearly|proves?\b/i.test(title)) return { spec, used: false, why: "the title is too long or claims an effect" };
  return { spec: { ...spec, title, titleBy: "model", aiModel: modelLabel(model) }, used: true };
}

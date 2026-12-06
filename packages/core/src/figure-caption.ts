// Captions, alt text and source-data CSV, all built from the spec's fields and the table.
// Nothing here is written by a model, except a title the researcher accepted (checked by figure-rules.ts).

import type { Project } from "./project.ts";
import { renderRefs } from "./refs.ts";
import { CHART_NAMES } from "./figures.ts";
import { type Resolved, defaultTitle } from "./figure-data.ts";
import { valueScale } from "./figure-render.ts";

const sentence = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ");
  return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}` : "";
};
const list = (items: string[]) => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const KIND_NAME = { sd: "standard deviation (SD)", sem: "standard error of the mean (SEM)", ci: "confidence interval (CI)" } as const;

export interface Caption {
  /** The one-sentence title, references filled in. */
  title: string;
  /** What is plotted, what the marks show, n, test and correction. */
  body: string;
  /** Title and body together, ready for a manuscript. */
  text: string;
  alt: string;
}

/** The sentence under the title that says what the marks are. */
function marks(d: Resolved): string[] {
  const { spec } = d;
  const out: string[] = [];
  const names = d.series.map((s) => s.name);
  const unit = d.unit ? ` Values are in ${d.unit}.` : "";
  switch (spec.chart) {
    case "dot":
      out.push(d.replicate ? `Strip plot: each open circle is one replicate and each filled marker is the mean of its group.${unit}` : `Dot plot: each marker is the value in the table for one ${d.table.rowHeader.toLowerCase() || "row"}${names.length > 1 ? `; shapes and colours mark ${list(names)}` : ""}.${unit}`);
      break;
    case "line":
      out.push(`Line plot: markers are the values in the table and lines join them${names.length > 1 ? `; shapes and dashes mark ${list(names)}` : ""}.${unit}`);
      break;
    case "bar":
      out.push(`Grouped bars show ${d.replicate ? "the mean of each group" : "the value in the table"}${names.length > 1 ? `; fills mark ${list(names)}` : ""}.${unit}`);
      break;
    case "heatmap":
      out.push(`Heatmap: colour and the number in each cell show the value in the table${spec.normalize === "column" ? "; each column has its own colour scale" : "; one colour scale covers all columns"}.${unit}`);
      break;
    case "forest":
      out.push(`Forest plot: squares show the estimates and horizontal lines the intervals; the dashed line marks ${spec.reference ?? 0}.${unit}`);
      break;
  }
  if (d.spec.chart !== "heatmap") {
    if (d.interval) {
      const lvl = d.interval.kind === "ci" ? `${d.interval.level ?? 95}% ` : "";
      out.push(`Error bars show the ${lvl}${KIND_NAME[d.interval.kind]}${d.interval.source === "computed" ? ", computed from the replicates" : ", as given in the table"}.`);
    } else if (spec.chart !== "forest") out.push("There are no error bars: each value is a single number from the table.");
  }
  return out;
}

function groupSizes(d: Resolved): string | undefined {
  const known = d.n.map((n, i) => (n === undefined ? null : ([d.categories[i]!, n] as const))).filter((x): x is readonly [string, number] => x !== null);
  if (!known.length) return undefined;
  const sizes = new Set(known.map(([, n]) => n));
  const what = d.replicate ? "replicates" : "observations";
  if (sizes.size === 1) return `n = ${known[0]![1]} ${what} per group.`;
  return `n (${what}) = ${known.map(([c, n]) => `${c}: ${n}`).join("; ")}.`;
}

function testSentence(d: Resolved): string | undefined {
  const s = d.significance;
  if (!s) return undefined;
  const tests = s.tests.length ? list(s.tests) : "the test named in the table";
  const corr = s.correction ? ` ${sentence(s.correction)}` : "";
  return `Stars mark p < .05 (*), p < .01 (**) and p < .001 (***) from ${tests}; rows without stars are not significant at .05.${corr}`.replace(/\.\./g, ".");
}

export function buildCaption(p: Pick<Project, "cells">, d: Resolved, o: { sourceFile?: string; extra?: string } = {}): Caption {
  const rendered = d.spec.title ? renderRefs(d.spec.title, p.cells).text : defaultTitle(d);
  const title = sentence(rendered);
  const parts = [...marks(d), groupSizes(d), testSentence(d), d.spec.panel ? "Panels with the same value axis share one range." : undefined, d.spec.note ? sentence(d.spec.note) : undefined, o.sourceFile ? `Source data: ${o.sourceFile}.` : undefined, o.extra].filter((x): x is string => !!x);
  const body = parts.join(" ");
  return { title, body, text: `${title} ${body}`, alt: altText(d) };
}

// ---------- alt text ----------

const trend = (values: number[]) => {
  const up = values.every((v, i) => i === 0 || v >= values[i - 1]!);
  const down = values.every((v, i) => i === 0 || v <= values[i - 1]!);
  return up && !down ? "rises at every step" : down && !up ? "falls at every step" : up && down ? "stays level" : "does not move in one direction";
};

/** A description of the picture for someone who cannot see it. It states layout and extremes, so it differs from the caption. */
export function altText(d: Resolved): string {
  const { spec } = d;
  const kind = CHART_NAMES[spec.chart];
  const axis = d.unit ? `${d.valueLabel} (${d.unit})` : d.valueLabel;
  const extremes = (si: number) => {
    const pts = d.series[si]!.points.map((pt, i) => (pt ? { label: d.categories[i]!, v: pt.value, text: pt.text } : null)).filter((x): x is { label: string; v: number; text: string } => x !== null);
    if (!pts.length) return "";
    const hi = pts.reduce((a, b) => (b.v > a.v ? b : a));
    const lo = pts.reduce((a, b) => (b.v < a.v ? b : a));
    return `${d.series.length > 1 ? `${d.series[si]!.name}: ` : ""}highest ${hi.label} (${hi.text}), lowest ${lo.label} (${lo.text})`;
  };
  const rows = d.categories.length;
  if (spec.chart === "heatmap") {
    const cells = d.series.flatMap((s) => s.points.map((pt, i) => (pt ? { r: d.categories[i]!, c: s.name, v: pt.value, text: pt.text } : null))).filter((x): x is { r: string; c: string; v: number; text: string } => x !== null);
    const hi = cells.reduce((a, b) => (b.v > a.v ? b : a));
    const lo = cells.reduce((a, b) => (b.v < a.v ? b : a));
    return `${kind} with ${rows} rows (${list(d.categories)}) and ${d.series.length} columns (${list(d.series.map((s) => s.name))}). Darker purple is lower and yellow is higher. The highest cell is ${hi.r}, ${hi.c} (${hi.text}); the lowest is ${lo.r}, ${lo.c} (${lo.text}).`;
  }
  const sc = valueScale(d);
  const head = `${kind}. The value axis shows ${axis} from ${sc.lo} to ${sc.hi}. `;
  if (spec.chart === "forest") {
    const s = d.series[0]!;
    const crossing = d.categories.filter((_, i) => {
      const pt = s.points[i];
      const ref = spec.reference ?? 0;
      return pt && pt.low !== undefined && pt.high !== undefined && pt.low <= ref && pt.high >= ref;
    });
    return `${head}${rows} estimates are listed top to bottom (${list(d.categories)}), each with a horizontal interval and a dashed line at ${spec.reference ?? 0}. ${extremes(0)}. ${crossing.length ? `The interval crosses the dashed line for ${list(crossing)}.` : "No interval crosses the dashed line."}`;
  }
  if (spec.chart === "line") {
    const first = d.series.map((s) => `${s.name} ${trend(s.points.filter((x): x is NonNullable<typeof x> => !!x).map((x) => x.value))}`);
    return `${head}The horizontal axis shows ${d.xLabel}: ${list(d.categories)}. ${first.join("; ")}. ${d.series.map((_, i) => extremes(i)).join("; ")}.`;
  }
  const orient = spec.chart === "dot" ? `Rows, top to bottom, are ${d.table.rowHeader.toLowerCase() || "the rows"}: ${list(d.categories)}.` : `Groups along the horizontal axis are ${d.table.rowHeader.toLowerCase() || "the rows"}: ${list(d.categories)}.`;
  const lead = d.series.length > 1 ? `${d.series.length} series (${list(d.series.map((s) => s.name))}) are drawn with different shapes or fills. ` : "";
  return `${head}${orient} ${lead}${d.series.map((_, i) => extremes(i)).join("; ")}.${d.interval ? ` Whiskers show the ${d.interval.kind.toUpperCase()}.` : ""}`;
}

export function altDiffersFromCaption(c: Caption): boolean {
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9@.]+/g) ?? []);
  const a = words(c.alt);
  const b = words(c.text);
  if (c.alt.trim() === c.text.trim() || c.alt.trim() === c.title.trim()) return false;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / (a.size + b.size - shared) < 0.7;
}

// ---------- source data ----------

const csvField = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The table columns the figure draws, plus the mean and interval the code computed from replicates. */
export function sourceCsv(d: Resolved): string {
  const { table } = d;
  const cols = d.sourceColumns;
  const computed = d.interval?.source === "computed";
  const head = cols.map((c) => (c === -1 ? table.rowHeader : table.columns[c]!));
  if (computed) head.push("Mean", `${d.interval!.kind.toUpperCase()} low`, `${d.interval!.kind.toUpperCase()} high`, "n");
  const lines = [head.map(csvField).join(",")];
  const firstOf = new Map(d.rowsOf.map((rows, ci) => [rows[0]!, ci]));
  table.rows.forEach((r, ri) => {
    const cells = cols.map((c) => (c === -1 ? r.label : (r.cells[c] ?? "")));
    if (computed) {
      const ci = firstOf.get(ri);
      const pt = ci === undefined ? undefined : d.series[0]?.points[ci];
      cells.push(...(pt ? [pt.text, pt.low === undefined ? "" : String(Math.round(pt.low * 1000) / 1000), pt.high === undefined ? "" : String(Math.round(pt.high * 1000) / 1000), String(pt.n ?? "")] : ["", "", "", ""]));
    }
    lines.push(cells.map(csvField).join(","));
  });
  return lines.join("\n") + "\n";
}

// Figures in the paper: numbering, files, and what each export format gets.
// HTML and Markdown embed the SVG; LaTeX gets pgfplots; Word gets the caption and a pointer to the SVG file
// (a PNG for Word needs @resvg/resvg-wasm, which is waiting for the owner's approval).

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Project } from "./project.ts";
import type { Draft } from "./writer.ts";
import { type FigureSpec, type FigureIssue, loadFigureSpecs, modelRole } from "./figures.ts";
import { type Resolved } from "./figure-data.ts";
import { hasErrors, validateAll } from "./figure-rules.ts";
import { type FigureProfile, findProfile, profileFileName, profileWidth } from "./figure-profiles.ts";
import { type Caption, buildCaption, sourceCsv } from "./figure-caption.ts";
import { renderFigureSvg, valueScale } from "./figure-render.ts";
import { type TexOptions, TEX_PACKAGES, figureTex, texColors } from "./figure-tex.ts";
import { esc } from "./svg.ts";
import type { DiagramItem } from "./diagram-export.ts";
import { cachedDiagrams } from "./diagram-cache.ts";

/** How a figure is cited in the text: `[fig:recall-by-dataset]`, shown as "Figure 2". "Figure 2" and "Fig. 2" typed by hand also count. */
export const FIG_RE = /\[fig:([a-z0-9][a-z0-9_-]*)\]/g;

export interface FigureItem {
  spec: FigureSpec;
  data: Resolved;
  /** Position in figures.json, from 1. */
  number: number;
  profile: FigureProfile;
  widthMm: number;
  heightMm: number;
  svg: string;
  caption: Caption;
  tex: string;
  csv: string;
  issues: FigureIssue[];
  /** Paths relative to the output folder. */
  files: { svg: string; csv: string; tex: string; caption: string };
}

/** A figure placed in the paper: a chart drawn from a table, or a method diagram. */
export type PlacedFigure = FigureItem | DiagramItem;
export const isDiagram = (f: PlacedFigure): f is DiagramItem => (f as DiagramItem).kind === "diagram";

export interface FigurePlan {
  /** Charts drawn from result tables. */
  items: FigureItem[];
  /** Method diagrams (drawn by prepareDiagrams before the export). They are numbered first. */
  diagrams: DiagramItem[];
  /** Specs that failed the validator and were not drawn, with why. */
  skipped: { id: string; issues: FigureIssue[] }[];
  /** Every issue found, drawn or not. */
  issues: FigureIssue[];
}

type PlanContext = Pick<Project, "dir" | "tables" | "cells" | "config" | "notesNumbers" | "venue">;

export const EMPTY_PLAN: FigurePlan = { items: [], diagrams: [], skipped: [], issues: [] };

/** Every figure of the paper in order: the diagrams, then the charts. */
export const allFigures = (plan: FigurePlan): PlacedFigure[] => [...plan.diagrams, ...plan.items];

/** Validates every figure spec, draws those that pass, and builds their captions, TeX and source data. */
export function buildFigurePlan(p: PlanContext, o: { specs?: FigureSpec[] } = {}): FigurePlan {
  const loaded = o.specs ? { specs: o.specs, issues: [] } : loadFigureSpecs(p.dir);
  const drawn = cachedDiagrams(p);
  if (!loaded.specs.length && !loaded.issues.length) return drawn.items.length ? { ...EMPTY_PLAN, diagrams: drawn.items } : EMPTY_PLAN;
  const results = validateAll(p, loaded.specs);
  const issues: FigureIssue[] = [...loaded.issues];
  const ok = new Map<string, Resolved>();
  const skipped: FigurePlan["skipped"] = [];
  for (const spec of loaded.specs) {
    const r = results.get(spec.id)!;
    issues.push(...r.issues);
    if (r.data && !hasErrors(r.issues)) ok.set(spec.id, r.data);
    else skipped.push({ id: spec.id, issues: r.issues.filter((i) => i.severity === "error") });
  }
  // Siblings in a panel share the range that covers all of them.
  const ranges = new Map<string, [number, number]>();
  for (const d of ok.values()) {
    const panel = d.spec.panel;
    if (!panel || d.spec.chart === "heatmap") continue;
    const sc = valueScale(d);
    const [lo, hi] = ranges.get(panel) ?? [Infinity, -Infinity];
    ranges.set(panel, [Math.min(lo, sc.lo), Math.max(hi, sc.hi)]);
  }
  const items: FigureItem[] = [];
  loaded.specs.forEach((spec, i) => {
    const data = ok.get(spec.id);
    if (!data) return;
    const profile = findProfile(spec.profile);
    const widthMm = profileWidth(profile, spec.width);
    const number = drawn.count + i + 1;
    const svgName = profileFileName(profile, number, spec.id, "svg");
    const base = svgName.replace(/\.svg$/, "");
    const files = { svg: `figures/${svgName}`, csv: `figures/${base}_source_data.csv`, tex: `figures/${base}.tex`, caption: `figures/${base}.caption.md` };
    const extra = captionDisclosure(p, spec);
    const caption = buildCaption(p, data, { sourceFile: `${base}_source_data.csv`, extra });
    const range = spec.panel ? ranges.get(spec.panel) : undefined;
    const rendered = renderFigureSvg(data, { widthMm, textPt: profile.textPt.use, range, title: caption.title, desc: caption.alt });
    const texOpts: TexOptions = { widthMm, heightMm: rendered.heightMm, textPt: profile.textPt.use, range, caption: { title: caption.title, body: caption.body }, label: `fig:${spec.id}` };
    items.push({ spec, data, number, profile, widthMm, heightMm: rendered.heightMm, svg: rendered.svg, caption, tex: figureTex(data, texOpts), csv: sourceCsv(data), issues: results.get(spec.id)!.issues, files });
  });
  return { items, diagrams: drawn.items, skipped, issues };
}

// ---------- citing figures in the text ----------

/** `[fig:id]` → "Figure 2". An id with no figure is left visible so the author sees it. */
export function citeFigures(text: string, plan: FigurePlan, all: { id: string }[] = []): string {
  return text.replace(FIG_RE, (m, id: string) => {
    const item = allFigures(plan).find((x) => x.spec.id === id);
    if (item) return `Figure ${item.number}`;
    const at = all.findIndex((s) => s.id === id);
    return at >= 0 ? `Figure ${at + 1}` : m;
  });
}

/** Ids of the figures a piece of text cites, by token or by typed number ("Figure 2", "Fig. 2", "Figures 1 and 2"). */
export function figuresCited(text: string, specs: { id: string }[]): Set<string> {
  const ids = new Set<string>();
  for (const m of text.matchAll(FIG_RE)) if (specs.some((s) => s.id === m[1])) ids.add(m[1]!);
  for (const m of text.matchAll(/\b(?:Figs?\.?|Figures?)\s*((?:\d+(?:\s*(?:[-–,&]|and)\s*)?)+)/gi)) {
    const nums = [...m[1]!.matchAll(/\d+/g)].map((x) => Number(x[0]));
    for (const n of nums) if (specs[n - 1]) ids.add(specs[n - 1]!.id);
    const range = /(\d+)\s*[-–]\s*(\d+)/.exec(m[1]!);
    if (range) for (let n = Number(range[1]); n <= Number(range[2]); n++) if (specs[n - 1]) ids.add(specs[n - 1]!.id);
  }
  return ids;
}

/** Hands out each figure once, after the first paragraph that cites it. */
export class Placer {
  private done = new Set<string>();
  private plan: FigurePlan;
  constructor(plan: FigurePlan) {
    this.plan = plan;
  }
  after(paragraph: string): PlacedFigure[] {
    const ids = new Set<string>();
    for (const m of paragraph.matchAll(FIG_RE)) ids.add(m[1]!);
    // Numbers typed by hand refer to the position in figures.json, which the items keep in `number`.
    for (const m of paragraph.matchAll(/\b(?:Figs?\.?|Figures?)\s+(\d+)/gi)) {
      const it = allFigures(this.plan).find((i) => i.number === Number(m[1]));
      if (it) ids.add(it.spec.id);
    }
    const out = allFigures(this.plan).filter((i) => ids.has(i.spec.id) && !this.done.has(i.spec.id));
    out.forEach((i) => this.done.add(i.spec.id));
    return out;
  }
  /** Figures no paragraph cited, in order. */
  rest(): PlacedFigure[] {
    return allFigures(this.plan).filter((i) => !this.done.has(i.spec.id));
  }
}

// ---------- format fragments ----------

export const figureLabel = (i: PlacedFigure) => `Figure ${i.number}.`;

export function figureMarkdown(i: PlacedFigure): string {
  return `![${i.caption.alt.replace(/[\n\]]/g, " ")}](${i.files.svg})\n\n**${figureLabel(i)}** ${i.caption.text}\n`;
}

export function figureHtml(i: PlacedFigure): string {
  return `<figure id="fig-${esc(i.spec.id)}">${i.svg}<figcaption><strong>${esc(figureLabel(i))}</strong> ${esc(i.caption.text)}</figcaption></figure>`;
}

/** Word: the caption, and the line shown instead of the picture if it could not be rendered. */
export function figureWordLines(i: PlacedFigure): { caption: string; pointer: string } {
  return { caption: `${figureLabel(i)} ${i.caption.text}`, pointer: `[Figure ${i.number} could not be drawn into this file. It is saved as ${i.files.svg}: insert it as a picture.]` };
}

/** Preamble lines the LaTeX figures need, or none when the paper has no figures. */
export function texPreamble(plan: FigurePlan): string[] {
  return [...(plan.items.length ? [...TEX_PACKAGES, ...texColors()] : []), ...(plan.diagrams.length ? ["\\usepackage{graphicx}"] : [])];
}

export const figureTexEnv = (i: PlacedFigure) => i.tex;

// ---------- files ----------

export const FIGURE_CSS = `
figure{margin:1.6em 0;text-align:center}figure svg{max-width:100%;height:auto}
figcaption{font-size:.9em;text-align:left;margin-top:.5em}
`;

/** A page with every figure and caption, for reading outside the paper. */
export function figuresHtmlPage(p: Pick<Project, "config">, plan: FigurePlan): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.config.title)}: figures</title><style>body{font-family:Georgia,'Times New Roman',serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.5;color:#1d1d1f;background:#fff}${FIGURE_CSS}</style></head><body>\n<h1>${esc(p.config.title)}: figures</h1>\n${allFigures(plan).map(figureHtml).join("\n")}\n</body></html>\n`;
}

export function figuresMarkdown(p: Pick<Project, "config">, plan: FigurePlan): string {
  return [`# ${p.config.title}: figures`, "", ...allFigures(plan).flatMap((i) => [figureMarkdown(i), ""])].join("\n");
}

/** Writes each figure's SVG, pgfplots file, source data and caption, plus a page and a Markdown file with all of them. */
export function writeFigureFiles(p: Pick<Project, "config">, plan: FigurePlan, outDir: string): string[] {
  const written: string[] = [];
  const put = (rel: string, data: string) => {
    const file = join(outDir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data, "utf8");
    written.push(join("out", rel));
  };
  for (const i of plan.items) {
    put(i.files.svg, i.svg);
    put(i.files.csv, i.csv);
    put(i.files.tex, i.tex);
    put(i.files.caption, `# ${figureLabel(i)}\n\n${i.caption.text}\n\n**Alt text:** ${i.caption.alt}\n\n**Profile:** ${i.profile.label}, ${Math.round(i.widthMm * 10) / 10} mm wide.${i.profile.note ? ` ${i.profile.note}` : ""}\n`);
  }
  if (allFigures(plan).length) {
    put("figures.html", figuresHtmlPage(p, plan));
    put("figures.md", figuresMarkdown(p, plan));
  }
  return written;
}

// ---------- AI-use disclosure for figures ----------

export type FigureDisclosurePlace = "caption" | "legend" | "acknowledgments" | "statement";
/** Where each publisher wants a disclosure about figures (from the research report). Venues not listed use their AI-use statement. */
export const FIGURE_DISCLOSURE_PLACE: Record<string, FigureDisclosurePlace> = { elsevier: "caption", plos: "legend", ieee: "acknowledgments", acm: "acknowledgments" };

export const figurePlace = (p: Pick<Project, "venue">): FigureDisclosurePlace => FIGURE_DISCLOSURE_PLACE[p.venue?.id ?? ""] ?? "statement";

const ROLE_WORDS = { chart: "the chart type was chosen", title: "the title was written", both: "the chart type was chosen and the title was written" } as const;

/** A sentence for the caption (Elsevier) or the figure legend (PLOS), for one figure the model had a part in. */
export function captionDisclosure(p: Pick<Project, "venue" | "config">, spec: FigureSpec): string | undefined {
  const role = modelRole(spec);
  const place = figurePlace(p);
  if (!role || !p.config.disclosure || (place !== "caption" && place !== "legend")) return undefined;
  const what = role === "chart" ? "Chart type chosen" : role === "title" ? "Title written" : "Chart type chosen and title written";
  return `${what} with ${spec.aiModel ?? "a language model"}; the figure itself was drawn by code from the authors' table and checked by the authors.`;
}

/** A sentence for the AI-use statement or the acknowledgements, covering all figures a model had a part in. */
export function figureStatementLine(p: Pick<Project, "dir" | "venue" | "config">, specs: FigureSpec[] = loadFigureSpecs(p.dir).specs): string | undefined {
  if (!p.config.disclosure) return undefined;
  const place = figurePlace(p);
  if (place === "caption" || place === "legend") return undefined;
  const used = specs.filter((s) => modelRole(s));
  if (!used.length) return undefined;
  const roles = new Set(used.map((s) => modelRole(s)!));
  const what = roles.size === 1 ? ROLE_WORDS[[...roles][0]!] : "the chart type or the title was chosen by the model";
  const models = [...new Set(used.map((s) => s.aiModel ?? "a language model"))].join("; ");
  const n = used.length;
  return `For ${n === 1 ? "one figure" : `${n} figures`}, ${what} with ${models}; every figure was drawn by code from the authors' result tables, with the underlying data in the source-data files, and the authors checked each one.`;
}

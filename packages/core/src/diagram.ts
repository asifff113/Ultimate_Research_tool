// Method and pipeline diagrams.
//
// The researcher's notes decide what the diagram says; a model never draws anything. A diagram is a small, closed
// specification (this file): stages, nodes, edges, and for each node and edge the ids of the ledger's method claims
// that support it. Graphviz only places things (diagram-layout.ts); our own SVG code draws them in one of five
// themes (diagram-render.ts, diagram-themes.ts). A model may only propose the structure (diagram-model.ts), and a
// check drops whatever the notes never stated.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { paths } from "./project.ts";

export const DIAGRAM_SHAPES = ["card", "pages", "database", "model", "bubble", "thumbnail", "box", "circle"] as const;
export type DiagramShape = (typeof DIAGRAM_SHAPES)[number];
export const SHAPE_NAMES: Record<DiagramShape, string> = {
  card: "Card (icon, label and a few words)",
  pages: "Stack of pages (a corpus, a set of documents)",
  database: "Database (a cylinder)",
  model: "Model (a robot head)",
  bubble: "Speech bubble (text a model wrote)",
  thumbnail: "Thumbnail (your own picture from the project)",
  box: "Plain box",
  circle: "Circle (a decision, a start or an end)",
};

/** Colour roles. A theme gives each role its own tint, line and accent; the spec never carries a hex value. */
export const COLOR_ROLES = ["blue", "green", "orange", "purple", "rose", "teal", "grey"] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/** Marks that carry meaning in ML figures. Each one is drawn with an icon and gets an entry in the legend. */
export const BADGES = ["frozen", "trainable", "optional", "new"] as const;
export type Badge = (typeof BADGES)[number];
export const BADGE_TEXT: Record<Badge, string> = { frozen: "Frozen (weights not updated)", trainable: "Trainable (weights updated)", optional: "Optional step", new: "New in this work" };

export const EDGE_STYLES = ["solid", "dashed", "feedback"] as const;
export type EdgeStyle = (typeof EDGE_STYLES)[number];
export const EDGE_STYLE_TEXT: Record<EdgeStyle, string> = { solid: "Data flow", dashed: "Optional or indirect flow", feedback: "Feedback: output returns to an earlier step" };

export const DIAGRAM_THEMES = ["classic", "clean", "illustrated", "3d", "sketch"] as const;
export type DiagramThemeId = (typeof DIAGRAM_THEMES)[number];

const ID = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "start with a letter; use letters, digits, - and _");
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export const DiagramNode = z.strictObject({
  id: ID,
  label: z.string().trim().min(1).max(60),
  /** A few words under the label, five at most. */
  sub: z
    .string()
    .trim()
    .max(48)
    .refine((s) => words(s) <= 5, "at most five words")
    .optional(),
  /** An id of the bundled icon vocabulary (see `urt diagram icons`); a word that is not one is matched by keyword. */
  icon: z.string().max(40).optional(),
  shape: z.enum(DIAGRAM_SHAPES).default("card"),
  stage: ID.optional(),
  badges: z.array(z.enum(BADGES)).default([]),
  /** Thumbnails: a picture file in the project folder (PNG, JPEG or SVG). */
  image: z.string().max(200).optional(),
  /** A colour that carries meaning (not just grouping). It is explained in the legend through `key`. */
  color: z.enum(COLOR_ROLES).optional(),
  /** Ids of the ledger's method claims that state this component. */
  claimIds: z.array(z.string()).default([]),
});
export type DiagramNode = z.infer<typeof DiagramNode>;

export const DiagramEdge = z.strictObject({
  from: ID,
  to: ID,
  label: z.string().trim().max(40).optional(),
  style: z.enum(EDGE_STYLES).default("solid"),
  claimIds: z.array(z.string()).default([]),
});
export type DiagramEdge = z.infer<typeof DiagramEdge>;

export const DiagramStage = z.strictObject({
  id: ID,
  title: z.string().trim().min(1).max(48),
  /** Left out: the theme hands out colours in order. */
  color: z.enum(COLOR_ROLES).optional(),
});
export type DiagramStage = z.infer<typeof DiagramStage>;

export const DiagramSpec = z.strictObject({
  /** File-name safe, unique in the project. Cited in the text as [fig:id], like a data figure. */
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "use lower-case letters, digits, - and _"),
  /** The one-sentence title of the caption. Left out: a plain sentence built from the graph. */
  title: z.string().trim().max(240).optional(),
  /** A sentence the researcher wants at the end of the caption. */
  note: z.string().max(400).optional(),
  stages: z.array(DiagramStage).default([]),
  nodes: z.array(DiagramNode).min(1),
  edges: z.array(DiagramEdge).default([]),
  /** "auto" tries both and keeps the one whose text is largest in the column. */
  direction: z.enum(["auto", "LR", "TB"]).default("auto"),
  /** Long pipelines wrap onto more rows: "auto", "none", or the number of rows. */
  wrap: z.union([z.enum(["auto", "none"]), z.number().int().min(2).max(6)]).default("auto"),
  /** Chosen in the gallery (`urt diagram gallery`) and saved here. */
  theme: z.enum(DIAGRAM_THEMES).default("clean"),
  /** "auto": the single column when the diagram reads well there, else the double column. */
  width: z.union([z.string(), z.number().positive()]).default("auto"),
  profile: z.string().optional(),
  /** What a colour set with `node.color` means: one line per colour, shown in the legend. */
  key: z.array(z.strictObject({ color: z.enum(COLOR_ROLES), text: z.string().max(60) })).default([]),
  /** Groups of node ids that sit on the same rank (side by side across the flow). */
  align: z.array(z.array(ID).min(2)).default([]),
  /** Who proposed the structure. "model" triggers the publisher's AI-use disclosure for figures. */
  structureBy: z.enum(["researcher", "model"]).default("researcher"),
  /** The model that proposed it, as it appears in the disclosure. */
  aiModel: z.string().optional(),
});
export type DiagramSpec = z.infer<typeof DiagramSpec>;
export type DiagramSpecInput = z.input<typeof DiagramSpec>;

export type DiagramSeverity = "error" | "warning" | "info";
export interface DiagramIssue {
  rule: string;
  severity: DiagramSeverity;
  message: string;
  fix?: string;
  diagram?: string;
}

/** Checks that run before and after drawing. Listed in docs/DIAGRAMS.md. */
export const DIAGRAM_RULES: Record<string, { title: string; severity: DiagramSeverity }> = {
  DGM100: { title: "Diagram file or entry could not be read", severity: "error" },
  DGM101: { title: "Edge to a node that does not exist", severity: "error" },
  DGM102: { title: "Two nodes with the same id", severity: "error" },
  DGM103: { title: "Node in a stage that does not exist", severity: "warning" },
  DGM104: { title: "Node without a ledger claim", severity: "warning" },
  DGM105: { title: "Edge without a ledger claim", severity: "warning" },
  DGM106: { title: "Claim id that is not in the ledger, or not a method claim", severity: "warning" },
  DGM107: { title: "Overlapping nodes or labels", severity: "error" },
  DGM108: { title: "Text smaller than the minimum at the figure's width", severity: "warning" },
  DGM109: { title: "Edge that needs a label and has none", severity: "info" },
  DGM110: { title: "Colours that look alike to colour-blind readers or in greyscale", severity: "warning" },
  DGM111: { title: "Sub-label longer than five words", severity: "error" },
  DGM112: { title: "Thumbnail picture missing", severity: "error" },
  DGM113: { title: "Icon not in the vocabulary (matched to the nearest one)", severity: "info" },
  DGM114: { title: "More than seven nodes in a row, or more than four colours", severity: "info" },
  DGM116: { title: "Node that no edge touches", severity: "warning" },
  DGM117: { title: "Loop of solid edges without a feedback edge", severity: "warning" },
  DGM118: { title: "Colour used for meaning without an entry in the key", severity: "warning" },
};

export const diagramIssue = (rule: string, message: string, fix?: string, diagram?: string): DiagramIssue => ({ rule, severity: DIAGRAM_RULES[rule]!.severity, message, fix, diagram });

// ---------- storage ----------

export interface DiagramFile {
  specs: DiagramSpec[];
  issues: DiagramIssue[];
}

/** Reads diagrams.json from the project folder. A bad entry is reported and skipped; the others stay usable. */
export function loadDiagramSpecs(dir: string): DiagramFile {
  const file = paths(dir).diagrams;
  if (!existsSync(file)) return { specs: [], issues: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return { specs: [], issues: [diagramIssue("DGM100", `diagrams.json is not valid JSON: ${(e as Error).message}`)] };
  }
  const list = Array.isArray(raw) ? raw : (raw as { diagrams?: unknown })?.diagrams;
  if (!Array.isArray(list)) return { specs: [], issues: [diagramIssue("DGM100", 'diagrams.json must hold {"diagrams": [ … ]}')] };
  const specs: DiagramSpec[] = [];
  const issues: DiagramIssue[] = [];
  const seen = new Set<string>();
  list.forEach((item, i) => {
    const name = typeof item?.id === "string" ? item.id : `#${i + 1}`;
    const parsed = DiagramSpec.safeParse(item);
    if (!parsed.success) return void issues.push(diagramIssue("DGM100", `Diagram ${name}: ${z.prettifyError(parsed.error).replace(/\n/g, " ")}`, undefined, name));
    if (seen.has(parsed.data.id)) return void issues.push(diagramIssue("DGM100", `Two diagrams are called "${parsed.data.id}".`, "Give each diagram its own id.", name));
    seen.add(parsed.data.id);
    specs.push(parsed.data);
  });
  return { specs, issues };
}

export function saveDiagramSpecs(dir: string, specs: DiagramSpec[]): string {
  const file = paths(dir).diagrams;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ diagrams: specs }, null, 2) + "\n", "utf8");
  return file;
}

/** Adds a spec, or replaces the one with the same id. */
export function upsertDiagram(dir: string, spec: DiagramSpec): string {
  const { specs } = loadDiagramSpecs(dir);
  const at = specs.findIndex((s) => s.id === spec.id);
  if (at >= 0) specs[at] = spec;
  else specs.push(spec);
  return saveDiagramSpecs(dir, specs);
}

// ---------- structure helpers ----------

/** Sends nodes in topological order of their solid and dashed edges (feedback edges are ignored). Ties keep spec order. */
export function nodeOrder(spec: Pick<DiagramSpec, "nodes" | "edges">): string[] {
  const ids = spec.nodes.map((n) => n.id);
  const rank = new Map(ids.map((id, i) => [id, i]));
  const indeg = new Map(ids.map((id) => [id, 0]));
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of spec.edges) {
    if (e.style === "feedback" || !rank.has(e.from) || !rank.has(e.to) || e.from === e.to) continue;
    out.get(e.from)!.push(e.to);
    indeg.set(e.to, indeg.get(e.to)! + 1);
  }
  const ready = ids.filter((id) => indeg.get(id) === 0);
  const result: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => rank.get(a)! - rank.get(b)!);
    const id = ready.shift()!;
    result.push(id);
    for (const t of out.get(id)!) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) ready.push(t);
    }
  }
  for (const id of ids) if (!result.includes(id)) result.push(id); // a cycle of solid edges: keep spec order
  return result;
}

/** The ids of nodes on a cycle of non-feedback edges (empty when there is none). */
export function solidCycle(spec: Pick<DiagramSpec, "nodes" | "edges">): string[] {
  const order = nodeOrder(spec);
  const seen = new Set<string>();
  const indeg = new Map(spec.nodes.map((n) => [n.id, 0]));
  for (const e of spec.edges) if (e.style !== "feedback" && indeg.has(e.to) && indeg.has(e.from) && e.from !== e.to) indeg.set(e.to, indeg.get(e.to)! + 1);
  const stack = [...indeg].filter(([, d]) => d === 0).map(([id]) => id);
  while (stack.length) {
    const id = stack.pop()!;
    seen.add(id);
    for (const e of spec.edges) {
      if (e.from !== id || e.style === "feedback" || !indeg.has(e.to) || e.from === e.to) continue;
      indeg.set(e.to, indeg.get(e.to)! - 1);
      if (indeg.get(e.to) === 0) stack.push(e.to);
    }
  }
  return order.filter((id) => !seen.has(id));
}

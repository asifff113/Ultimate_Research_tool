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
import { isSymbolic, wordCount } from "./diagram-rich.ts";

export const DIAGRAM_SHAPES = ["card", "pages", "database", "model", "bubble", "thumbnail", "box", "circle", "text", "code", "chat", "tokens", "stack", "cards", "matrix", "cuboid", "diamond", "join", "dots"] as const;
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
  text: "Text snippet (a real sentence with highlighted spans)",
  code: "Code card (lines of code with coloured tokens)",
  chat: "Chat (alternating speech bubbles)",
  tokens: "Token strip (a row of token cells)",
  stack: "Stacked blocks (the layers of a block, with an optional repeat bracket)",
  cards: "Card stack (N copies, such as experts)",
  matrix: "Matrix or mask grid",
  cuboid: "Cuboid (a tensor)",
  diamond: "Diamond (a decision)",
  join: "Join (a small circle: OR, AND, +)",
  dots: 'Dots ("…", more of the same)',
};
/** Shapes a model may propose: the ones that need no body of their own. */
export const PLANNER_SHAPES = ["card", "pages", "database", "model", "bubble", "box", "circle", "cards", "cuboid", "diamond", "join", "dots"] as const;

/** Colour roles. A theme gives each role its own tint, line and accent; the spec never carries a hex value. */
export const COLOR_ROLES = ["blue", "green", "orange", "purple", "rose", "teal", "grey"] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/** Marks that carry meaning in ML figures. Each one is drawn with an icon and gets an entry in the legend. */
export const BADGES = ["frozen", "trainable", "optional", "new"] as const;
export type Badge = (typeof BADGES)[number];
export const BADGE_TEXT: Record<Badge, string> = { frozen: "Frozen (weights not updated)", trainable: "Trainable (weights updated)", optional: "Optional step", new: "New in this work" };

/** Arrow classes: what an arrow means. Each gets a colour and a line pattern, and an entry in the legend. */
export const EDGE_KINDS = ["data", "operation", "gradient", "control"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];
export const EDGE_KIND_TEXT: Record<EdgeKind, string> = { data: "Data", operation: "Operation (forward pass)", gradient: "Gradient (backward pass)", control: "Control signal" };

export const EDGE_STYLES = ["solid", "dashed", "feedback"] as const;
export type EdgeStyle = (typeof EDGE_STYLES)[number];
export const EDGE_STYLE_TEXT: Record<EdgeStyle, string> = { solid: "Data flow", dashed: "Optional or indirect flow", feedback: "Feedback: output returns to an earlier step" };

export const DIAGRAM_THEMES = ["classic", "clean", "illustrated", "3d", "sketch"] as const;
export type DiagramThemeId = (typeof DIAGRAM_THEMES)[number];

const ID = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/, "start with a letter; use letters, digits, - and _");

export const DiagramNode = z.strictObject({
  id: ID,
  label: z.string().trim().min(1).max(60),
  /** A few words under the label, five at most. */
  sub: z
    .string()
    .trim()
    .max(72)
    .refine((s) => wordCount(s) <= 5 || isSymbolic(s), "at most five words, unless it is symbols or values")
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
  /** Text and code cards: the body. {{word|blue}} marks a highlighted span or a coloured token; a newline starts a line. */
  body: z.string().max(700).optional(),
  /** Chat: the turns, drawn as alternating bubbles. */
  turns: z.array(z.strictObject({ who: z.enum(["user", "assistant", "system"]), text: z.string().max(220) })).max(6).optional(),
  /** Token strips: the tokens. Stacks: the blocks. */
  items: z.array(z.string().max(40)).max(24).optional(),
  /** Card stacks: how many copies (shown as a stack and "×N"). */
  count: z.number().int().min(2).max(999).optional(),
  /** Matrices: rows, columns and a pattern, or explicit cells ("1" filled, "0" empty, "2" highlighted). Thumbnails: a mosaic of rows × columns. */
  grid: z
    .strictObject({
      rows: z.number().int().min(1).max(12),
      cols: z.number().int().min(1).max(12),
      pattern: z.enum(["full", "causal", "diagonal", "checker", "blocks", "random"]).optional(),
      cells: z.array(z.string().max(12)).max(12).optional(),
    })
    .optional(),
  /** Thumbnails: a box or a mask over the picture, as fractions of its width and height. */
  overlay: z.strictObject({ kind: z.enum(["box", "mask"]), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.02).max(1), h: z.number().min(0.02).max(1), color: z.enum(COLOR_ROLES).optional() }).optional(),
  /** Thumbnails: letters on the picture (the first sits on the overlay's corner). */
  callouts: z.array(z.string().max(3)).max(6).optional(),
  /** Thumbnails: "screenshot" draws a window frame. */
  frame: z.enum(["photo", "screenshot"]).optional(),
  /** A count shown inside the node, as "n = 1,200". */
  n: z.union([z.number(), z.string().max(24)]).optional(),
  /** A step number on the node's corner. */
  step: z.number().int().min(1).max(99).optional(),
  /** A repeat marker: "×L", "N×". Stacks get a bracket; other nodes a ghost copy and a tag. */
  repeat: z.string().max(12).optional(),
  /** "hero": the one block that is the point, drawn about 1.3 times larger. */
  size: z.enum(["normal", "hero"]).optional(),
});
export type DiagramNode = z.infer<typeof DiagramNode>;

export const DiagramEdge = z.strictObject({
  from: ID,
  to: ID,
  label: z.string().trim().max(40).optional(),
  style: z.enum(EDGE_STYLES).default("solid"),
  claimIds: z.array(z.string()).default([]),
  /** What the arrow means; drawn in a colour and pattern of its own, with a legend. */
  kind: z.enum(EDGE_KINDS).optional(),
  /** A step number on the arrow. */
  step: z.number().int().min(1).max(99).optional(),
});
export type DiagramEdge = z.infer<typeof DiagramEdge>;

export const DiagramStage = z.strictObject({
  id: ID,
  title: z.string().trim().min(1).max(48),
  /** Left out: the theme hands out colours in order. */
  color: z.enum(COLOR_ROLES).optional(),
  /** A stage inside another stage (an interface inside an environment). */
  parent: ID.optional(),
  /** A phase band: a strip with the title along the left edge, as in PRISMA and CONSORT. */
  band: z.boolean().optional(),
});
export type DiagramStage = z.infer<typeof DiagramStage>;

/** What one diagram is made of; a figure's panels each have one. */
const bodyFields = {
  stages: z.array(DiagramStage).default([]),
  nodes: z.array(DiagramNode).default([]),
  edges: z.array(DiagramEdge).default([]),
  /** "auto" tries both and keeps the one whose text is largest in the column. */
  direction: z.enum(["auto", "LR", "TB"]).default("auto"),
  /** Long pipelines wrap onto more rows: "auto", "none", or the number of rows. */
  wrap: z.union([z.enum(["auto", "none"]), z.number().int().min(2).max(6)]).default("auto"),
  /** What a colour set with `node.color` means: one line per colour, shown in the legend. */
  key: z.array(z.strictObject({ color: z.enum(COLOR_ROLES), text: z.string().max(60) })).default([]),
  /** Groups of node ids that sit on the same rank (side by side across the flow). */
  align: z.array(z.array(ID).min(2)).default([]),
  /** What each arrow class means, when the default wording does not fit. */
  arrowKey: z.array(z.strictObject({ kind: z.enum(EDGE_KINDS), text: z.string().max(60) })).default([]),
};

/** One diagram inside a multi-panel figure: drawn on its own and placed in the grid at the same scale as the others. */
export const DiagramPanel = z.strictObject({
  id: ID,
  /** The panel's heading, after its letter: "(a) Title". */
  title: z.string().trim().max(120).optional(),
  ...bodyFields,
  nodes: z.array(DiagramNode).min(1),
});
export type DiagramPanel = z.infer<typeof DiagramPanel>;

export const DiagramSpec = z
  .strictObject({
    /** File-name safe, unique in the project. Cited in the text as [fig:id], like a data figure. */
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "use lower-case letters, digits, - and _"),
    /** The one-sentence title of the caption. Left out: a plain sentence built from the graph. */
    title: z.string().trim().max(240).optional(),
    /** A sentence the researcher wants at the end of the caption. */
    note: z.string().max(400).optional(),
    ...bodyFields,
    /** Chosen in the gallery (`urt diagram gallery`) and saved here. */
    theme: z.enum(DIAGRAM_THEMES).default("clean"),
    /** "auto": the single column when the diagram reads well there, else the double column. */
    width: z.union([z.string(), z.number().positive()]).default("auto"),
    profile: z.string().optional(),
    /** Who proposed the structure. "model" triggers the publisher's AI-use disclosure for figures. */
    structureBy: z.enum(["researcher", "model"]).default("researcher"),
    /** The model that proposed it, as it appears in the disclosure. */
    aiModel: z.string().optional(),
    /** A multi-panel figure: several diagrams in one grid, lettered (a), (b), (c), at one scale. `nodes` is then left empty. */
    panels: z.array(DiagramPanel).max(12).default([]),
    /** The grid of panels: the columns ("auto" tries one to three) and whether the letters are drawn. */
    grid: z.strictObject({ cols: z.union([z.literal("auto"), z.number().int().min(1).max(4)]).default("auto"), letters: z.boolean().default(true) }).optional(),
    /** Headings shared by the rows (down the left) and the columns (along the top) of the grid. */
    rowLabels: z.array(z.string().max(40)).max(8).default([]),
    colLabels: z.array(z.string().max(40)).max(8).default([]),
    /** Zoom-in callouts: a dashed region on a node of one panel, with lines out to another panel that shows it in detail. */
    zoom: z.array(z.strictObject({ panel: ID, node: ID, to: ID })).max(4).default([]),
  })
  .refine((s) => s.nodes.length > 0 || s.panels.length > 0, { message: "a diagram needs at least one node (or panels that have them)", path: ["nodes"] });
export type DiagramSpec = z.infer<typeof DiagramSpec>;
/** What a writer or a parser hands over: `nodes` is always there (a multi-panel figure has an empty list). */
export type DiagramSpecInput = Omit<z.input<typeof DiagramSpec>, "nodes"> & { nodes: z.input<typeof DiagramNode>[] };

/** The diagrams a spec is made of: itself, or one per panel of a multi-panel figure. */
export function bodies(spec: DiagramSpec): DiagramSpec[] {
  if (!spec.panels.length) return [spec];
  return spec.panels.map((p) => DiagramSpec.parse({ ...p, id: `${spec.id}-${p.id.toLowerCase()}`, theme: spec.theme, profile: spec.profile, structureBy: spec.structureBy, aiModel: spec.aiModel }));
}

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
  DGM119: { title: "Character the theme's bundled font does not have", severity: "warning" },
  DGM120: { title: "Counts in a flow chart that do not add up", severity: "warning" },
  DGM121: { title: "Flow-chart box label to check against the published figure", severity: "info" },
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

// Worked examples for the diagram planner: 20 specs re-described from real paper figures (the source link is in each
// spec's `note`), plus five written for the newer pieces. The planner shows the model two or three of them, chosen by
// how much they share with the researcher's method claims, so a small local model sees a shape to copy, not a list of
// rules alone. Examples are shown in the planner's own reply format, compact, with placeholder claim ids.

import { readFileSync, readdirSync } from "node:fs";
import type { DiagramSpec } from "./diagram.ts";

export interface ExampleInfo {
  file: string;
  level: number;
  title: string;
  tags: string[];
  nodes: number;
  edges: number;
  stages: number;
  theme: string;
  source: string;
}

const DIR = new URL("../assets/diagram-examples/", import.meta.url);
let cache: { info: ExampleInfo[]; specs: Map<string, DiagramSpec> } | undefined;

/** The bundled example specs, as files in assets/diagram-examples (01-….json to 25-….json). */
export function exampleFiles(): string[] {
  return readdirSync(DIR).filter((f) => /^\d+-.*\.json$/.test(f)).sort();
}

/** One bundled example, as written (an unparsed spec; its claim ids are placeholders). */
export function loadExampleSpec(file: string): DiagramSpec {
  const raw = JSON.parse(readFileSync(new URL(file, DIR), "utf8")) as { diagrams: DiagramSpec[] };
  return raw.diagrams[0]!;
}

function load() {
  if (cache) return cache;
  const info = JSON.parse(readFileSync(new URL("index.json", DIR), "utf8")) as ExampleInfo[];
  const specs = new Map<string, DiagramSpec>();
  for (const f of exampleFiles()) specs.set(f, loadExampleSpec(f));
  cache = { info: info.filter((i) => specs.has(i.file)), specs };
  return cache;
}

/** Information about every example that has an entry in index.json. */
export const exampleInfo = (): ExampleInfo[] => load().info;

const STOP = new Set("the a an of and or to in on for with is are was were by from as at it its this that these those be can using uses use then into than also each per one two three".split(" "));
const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 -]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(ing|ed|es|s)$/, ""));

/** Words that suggest a layout: the example whose tags fit the claims shows the layout the researcher needs. */
const CUES: [RegExp, string][] = [
  [/\b(loop|iterat|repeat|feedback|refine|critique)/i, "loop"],
  [/\b(gradient|backprop|train|fine-?tun|loss|optimi[sz]er)/i, "feedback"],
  [/\b(pipeline|workflow|step|stage|then)\b/i, "pipeline"],
  [/\b(screen|include|exclude|record|participant|random|enrol)/i, "flow"],
  [/\b(agent|tool|controller|plan)/i, "agent"],
  [/\b(retriev|index|graph|corpus|embedding)/i, "retrieval"],
  [/\b(encoder|decoder|attention|layer|token|transformer)/i, "architecture"],
];

/**
 * The `n` examples that share most with the claims: words of the claims against each example's title, tags and
 * source note, plus a bonus for matching layout cues. Smaller examples win ties, to keep the prompt short.
 */
export function pickExamples(claimsText: string, n = 2, o: { maxNodes?: number } = {}): ExampleInfo[] {
  const want = new Set(words(claimsText));
  const cues = new Set(CUES.filter(([re]) => re.test(claimsText)).map(([, c]) => c));
  const maxNodes = o.maxNodes ?? 9;
  const scored = load()
    .info.filter((i) => i.nodes <= maxNodes)
    .map((i) => {
      const have = new Set(words(`${i.title} ${i.tags.join(" ")}`));
      let score = 0;
      for (const w of have) if (want.has(w)) score += 1;
      for (const t of i.tags) for (const c of cues) if (t.includes(c)) score += 1.5;
      return { i, score: score - i.nodes * 0.02 };
    })
    .sort((a, b) => b.score - a.score);
  const out: ExampleInfo[] = [];
  for (const { i } of scored) {
    // two examples of the same kind teach nothing new
    if (out.some((o2) => o2.tags.some((t) => i.tags.includes(t)) && o2.level === i.level)) continue;
    out.push(i);
    if (out.length === n) break;
  }
  return out;
}

/**
 * An example in the planner's reply format, on one line each for nodes and edges. Claim ids are written as m1, m2, ...
 * and the prompt says they are only illustrative.
 */
export function exampleForPrompt(file: string): string {
  let s = load().specs.get(file) as unknown as {
    title?: string;
    stages?: { id: string; title: string }[];
    nodes: { id: string; label: string; sub?: string; icon?: string; shape?: string; stage?: string; badges?: string[]; claimIds?: string[] }[];
    edges: { from: string; to: string; label?: string; style?: string; kind?: string; claimIds?: string[] }[];
    panels?: { nodes: NonNullable<unknown>[]; edges: NonNullable<unknown>[]; title?: string }[];
  };
  // a multi-panel example is shown as one flat structure: the planner proposes nodes and arrows, the panels are ours
  if (s.panels?.length) {
    s = { ...s, nodes: s.panels.flatMap((p) => p.nodes) as typeof s.nodes, edges: s.panels.flatMap((p) => p.edges) as typeof s.edges };
  }
  const pick = <T extends object>(o: T, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k, v]) => keys.includes(k) && v !== undefined && !(Array.isArray(v) && !v.length)));
  const nodes = s.nodes.map((n) => pick({ ...n, claims: n.claimIds }, ["id", "label", "sub", "icon", "shape", "stage", "badges", "claims"]));
  const edges = s.edges.map((e) => pick({ ...e, claims: e.claimIds }, ["from", "to", "label", "style", "kind", "claims"]));
  return JSON.stringify({ title: s.title, ...(s.stages?.length ? { stages: s.stages.map((x) => pick(x, ["id", "title"])) } : {}), nodes, edges });
}

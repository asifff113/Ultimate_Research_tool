// The model's one job in diagrams: propose the structure (boxes, arrows, stages) from the ledger's method claims.
// It calls only structured() from llm.ts. It never sees or writes SVG or coordinates. Whatever it proposes is checked
// before anything is drawn: a node or arrow that cites no method claim of the ledger is dropped, an icon that is not in
// the vocabulary is mapped to the nearest one by keyword, and the researcher approves the arrows as plain text.

import { z } from "zod";
import { BADGES, DiagramSpec, EDGE_KINDS, EDGE_STYLES, PLANNER_SHAPES, type DiagramSpecInput } from "./diagram.ts";
import { exampleForPrompt, pickExamples } from "./diagram-examples.ts";
import { isSymbolic } from "./diagram-rich.ts";
import { hasIcon, iconVocabulary, matchIcon } from "./diagram-icons.ts";
import { modelLabel } from "./figure-model.ts";
import { type ChatModel, structured } from "./llm.ts";

export interface ClaimLike {
  id: string;
  type: string;
  text: string;
}

const Proposal = z.object({
  title: z.string().optional(),
  stages: z.array(z.object({ id: z.string(), title: z.string() })).default([]),
  nodes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      sub: z.string().optional(),
      icon: z.string().optional(),
      shape: z.string().optional(),
      stage: z.string().optional(),
      badges: z.array(z.string()).default([]),
      claims: z.array(z.string()).default([]),
    }),
  ),
  edges: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      label: z.string().optional(),
      style: z.string().optional(),
      kind: z.string().optional(),
      claims: z.array(z.string()).default([]),
    }),
  ),
});
export type Proposal = z.infer<typeof Proposal>;

export interface Proposed {
  spec: DiagramSpec;
  /** What the checks removed or changed, in plain language, for the researcher to see. */
  notes: string[];
  /** The arrows as numbered plain text, for the approval step. */
  edgeList: string;
}

const slug = (s: string, fallback: string) => {
  const t = s.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  if (!t) return fallback;
  return /^[A-Za-z]/.test(t) ? t : `n${t}`;
};
const clip = (s: string, n: number) => s.trim().split(/\s+/).slice(0, n).join(" ");

/**
 * Turns a proposal into a valid spec: keeps only what the ledger's method claims support. Pure, so it can be tested
 * without a model.
 */
export function sanitizeProposal(raw: Proposal, claims: ClaimLike[], id: string, model?: string): Proposed {
  const notes: string[] = [];
  const method = new Set(claims.filter((c) => c.type === "method").map((c) => c.id));
  const cited = (list: string[]) => [...new Set(list.filter((c) => method.has(c)))];

  const taken = new Set<string>();
  const remap = new Map<string, string>(); // the model's id -> ours
  const nodes: DiagramSpecInput["nodes"] = [];
  for (const n of raw.nodes) {
    const label = n.label.trim();
    if (!label) continue;
    const ok = cited(n.claims);
    if (!ok.length) {
      notes.push(`Dropped "${label}": it cites no method claim from the ledger.`);
      continue;
    }
    let nid = slug(n.id || label, `n${nodes.length + 1}`);
    while (taken.has(nid)) nid += "_";
    taken.add(nid);
    remap.set(n.id, nid);
    let icon = n.icon?.trim() || undefined;
    if (icon && !hasIcon(icon)) {
      const m = matchIcon(icon) ?? matchIcon(label);
      notes.push(m ? `Icon "${icon}" for "${label}" is not in the vocabulary; "${m.id}" is used.` : `Icon "${icon}" for "${label}" is not in the vocabulary; none is drawn.`);
      icon = m?.id;
    }
    // a note is five words of prose, or up to twelve when it is symbols and values (k = 5, T = 0.7)
    const sub = n.sub ? clip(n.sub, isSymbolic(n.sub) ? 12 : 5) : undefined;
    if (n.sub && sub !== n.sub.trim()) notes.push(`The note under "${label}" was cut to ${isSymbolic(n.sub) ? "twelve" : "five"} words.`);
    const shape = (PLANNER_SHAPES as readonly string[]).includes(n.shape ?? "") ? (n.shape as (typeof PLANNER_SHAPES)[number]) : "card";
    nodes.push({
      id: nid,
      label: label.slice(0, 60),
      ...(sub ? { sub: sub.slice(0, 48) } : {}),
      ...(icon ? { icon } : {}),
      shape,
      ...(n.stage ? { stage: slug(n.stage, "stage") } : {}),
      badges: [...new Set(n.badges.filter((b) => (BADGES as readonly string[]).includes(b)))] as (typeof BADGES)[number][],
      claimIds: ok,
    });
  }

  const edges: DiagramSpecInput["edges"] = [];
  const seen = new Set<string>();
  for (const e of raw.edges) {
    const from = remap.get(e.from);
    const to = remap.get(e.to);
    if (!from || !to) {
      notes.push(`Dropped the arrow ${e.from} → ${e.to}: one end is not a node that survived the checks.`);
      continue;
    }
    const ok = cited(e.claims);
    if (!ok.length) {
      notes.push(`Dropped the arrow ${e.from} → ${e.to}: it cites no method claim from the ledger.`);
      continue;
    }
    const key = `${from}>${to}`;
    if (seen.has(key) || from === to) continue;
    seen.add(key);
    const style = (EDGE_STYLES as readonly string[]).includes(e.style ?? "") ? (e.style as (typeof EDGE_STYLES)[number]) : "solid";
    const kind = (EDGE_KINDS as readonly string[]).includes(e.kind ?? "") ? (e.kind as (typeof EDGE_KINDS)[number]) : undefined;
    edges.push({ from, to, ...(e.label?.trim() ? { label: e.label.trim().slice(0, 40) } : {}), style, ...(kind ? { kind } : {}), claimIds: ok });
  }

  const usedStages = new Set(nodes.map((n) => n.stage).filter(Boolean));
  const stages: NonNullable<DiagramSpecInput["stages"]> = [];
  for (const s of raw.stages) {
    const sid = slug(s.id, "stage");
    if (usedStages.has(sid) && !stages.some((x) => x.id === sid)) stages.push({ id: sid, title: s.title.trim().slice(0, 48) || sid });
  }
  for (const n of nodes) if (n.stage && !stages.some((s) => s.id === n.stage)) n.stage = undefined;

  const spec = DiagramSpec.parse({
    id,
    ...(raw.title?.trim() ? { title: raw.title.trim().slice(0, 240) } : {}),
    stages,
    nodes,
    edges,
    structureBy: "model",
    ...(model ? { aiModel: model } : {}),
  });
  return { spec, notes, edgeList: edgeListText(spec) };
}

/** The arrows as plain numbered lines, so the researcher can approve what the picture will say before it is drawn. */
export function edgeListText(spec: DiagramSpec): string {
  const label = new Map(spec.nodes.map((n) => [n.id, n.label]));
  const lines: string[] = [];
  if (spec.stages.length) {
    for (const [i, s] of spec.stages.entries()) lines.push(`Stage ${i + 1}: ${s.title} (${spec.nodes.filter((n) => n.stage === s.id).map((n) => n.label).join(", ")})`);
    lines.push("");
  }
  const orphans = spec.nodes.filter((n) => !spec.edges.some((e) => e.from === n.id || e.to === n.id));
  spec.edges.forEach((e, i) => {
    const how = e.style === "feedback" ? " [feedback]" : e.style === "dashed" ? " [optional]" : "";
    lines.push(`${i + 1}. ${label.get(e.from)} → ${label.get(e.to)}${e.label ? ` (${e.label})` : ""}${how}   [${e.claimIds.join(", ")}]`);
  });
  for (const n of orphans) lines.push(`   ${n.label} (no arrows)   [${n.claimIds.join(", ")}]`);
  return lines.join("\n");
}

const SYSTEM = `You propose the structure of a method diagram for a research paper. You do not draw anything and you do not write code or coordinates.
Reply with JSON: title (one sentence), stages (id, title: groups of steps, optional), nodes (id, label, sub, icon, shape, stage, badges, claims), edges (from, to, label, style, kind, claims).
Rules:
- Use only components and connections that the numbered method claims state. Every node and every edge lists the ids of the claims that state it (claims). Do not invent steps.
- label: two to four words. sub: at most five words, or a short symbol or value (k = 5, X_v) if a claim gives one.
- icon: one id from the icon list below. Never invent an id.
- shape: card (default), pages (a corpus or documents), database, model (a neural network), bubble (text a model wrote), box, circle (a start or end), cards (a set of N items), cuboid (a tensor), diamond (a yes/no decision), join (OR/AND merge), dots (and so on).
- badges: "frozen" for a model whose weights are not updated, "trainable" for one that is, "optional", "new". Only if a claim says so.
- edges: style is solid, dashed (optional or indirect) or feedback (an output that returns to an earlier step). kind (optional): operation (a forward step), gradient (backward pass), data (what is passed) or control (a signal that decides). Give a short label on every edge that joins a branch, merges or returns. Name training stages on the arrow, not the box, when the nodes are model checkpoints.
- Prefer 5 to 12 nodes, two to four stages, and at most one feedback loop unless the claims name several. A strip left to right is the normal shape.
- If the claims give one concrete example (a sentence, a prompt, an image), make it the first node and the last.
- Use stages only when the claims name phases. Mark what is new in this work with the "new" badge and nothing else.
- If more than 12 steps are stated, draw the main flow only and say in title that a second diagram should zoom in on the rest.
- Do not draw result charts, tables or numbers of results; those belong in the chart module. Draw the method.`;

/** Two or three worked examples that resemble the claims, in the reply format (claim ids are illustrative). */
export function examplesText(methods: ClaimLike[]): string[] {
  const picks = pickExamples(methods.map((c) => c.text).join(" "), methods.length > 4 ? 2 : 3);
  if (!picks.length) return [];
  return ["", "Examples of good structures for other methods (claim ids here are only illustrative; use the real ones above):", ...picks.map((p) => exampleForPrompt(p.file))];
}

/**
 * Asks the model for the structure, then checks it against the ledger. Throws if the model gives nothing usable;
 * the caller can fall back to drawing the diagram by hand.
 */
export async function proposeDiagram(claims: ClaimLike[], model: ChatModel, id: string): Promise<Proposed> {
  const methods = claims.filter((c) => c.type === "method");
  if (!methods.length) throw new Error("The ledger has no method claims to draw from. Describe the method in your notes, then run `urt ledger`.");
  const user = [
    "Method claims:",
    ...methods.map((c) => `- ${c.id}: ${c.text}`),
    "",
    "Icon ids (id: keywords):",
    iconVocabulary(),
    ...examplesText(methods),
  ].join("\n");
  const raw = await structured(model, Proposal, { system: SYSTEM, user, maxTokens: 2500 }, 1);
  const out = sanitizeProposal(raw, claims, id, modelLabel(model));
  if (!out.spec.nodes.length) throw new Error("The model's proposal cited no method claim, so nothing was kept.");
  return out;
}

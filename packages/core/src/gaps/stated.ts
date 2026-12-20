// What the authors themselves say is missing: their limitations and future work, with the quote and the paper.
// This list is kept apart from the grid's gaps (nothing here is inferred), and each item names its source.
// Read from the matrix's limitations column; when the matrix has none, a model may be asked to quote them,
// and what it quotes is checked against the paper's text (grounding): a quote that is not there is dropped.

import { z } from "zod";
import { chunkListing, groundClaims, hashPrompt, recordRun, type ClaimInput } from "../grounding/index.ts";
import type { Library } from "../library/index.ts";
import type { ChatModel } from "../llm.ts";
import { structured } from "../llm.ts";
import { cellOf, type Column, type Matrix } from "../matrix/model.ts";
import { isKnown } from "./model.ts";

export const STATED_KINDS = ["limitation", "future work"] as const;
export type StatedKind = (typeof STATED_KINDS)[number];

export interface StatedItem {
  workId: number;
  kind: StatedKind;
  theme: string;
  /** One sentence the authors wrote (or, for a cell you typed, your value). */
  text: string;
  /** The words as the paper has them. Empty when you typed the value yourself. */
  quote: string;
  passage: string;
  section: string;
  page: number;
  /** "column": from a matrix column. "quoted": quoted by a model and checked against the paper. */
  origin: "column" | "quoted";
  /** The matrix column, for items from a column. */
  column: string;
  /** The status of the cell it came from ("extracted", "checked by you", "edited by you"), or "checked against the paper" for a quoted one. */
  status: string;
  fromAbstract: boolean;
  /** Set when a model suggested the theme instead of the rules below. */
  themeBy: "rules" | "model";
}

export interface Theme {
  name: string;
  /** Matches a sentence when its folded text contains any of these as a regular expression. */
  patterns: string[];
}

/** Themes by plain rules. Editable by passing your own list. */
export const STATED_THEMES: Theme[] = [
  { name: "Sample size", patterns: ["\\bsmall(?:er)? (?:sample|number|group)", "sample size", "underpowered", "\\bstatistical power\\b", "\\bfew (?:participants|students|studies|pupils)"] },
  { name: "One place or group (may not generalise)", patterns: ["generali[sz]", "\\b(?:one|single|a single) (?:university|school|polytechnic|college|campus|site|setting|country|region|town|district|institution)", "other (?:colleges|campuses|settings|populations|schools|countries|groups)", "carry over", "representative", "external validity", "older students"] },
  { name: "Self-reported measures", patterns: ["self[- ]?report", "\\bdiary\\b", "questionnaire", "recall bias", "relies on the student", "\\bsurvey\\b"] },
  { name: "Short follow-up", patterns: ["follow[- ]?up", "(?:one|single|only) (?:term|year|semester|academic year)", "short(?:er)? (?:duration|period|term)", "longer[- ]term", "long[- ]term"] },
  { name: "Confounding or cause not shown", patterns: ["confound", "residual", "observational", "causal", "cannot (?:tell|show|prove|say|rule)", "could not (?:tell|show|prove|rule)", "not randomi[sz]ed", "reverse"] },
  { name: "Who took part or dropped out", patterns: ["voluntary", "selection", "response", "attrition", "drop[- ]?out", "missing data", "lost to", "non[- ]?respon"] },
  { name: "How things were measured", patterns: ["\\bmeasure", "\\bproxy\\b", "\\bdevice", "actigraph", "validated", "instrument"] },
];

export const OTHER_THEME = "Other";

const FUTURE = /\bfuture (?:work|research|studies|study|trials?|investigations?)\b|\bfurther (?:research|work|studies|study|trials?|investigation)\b|\bshould (?:examine|test|explore|investigate|be (?:tested|examined|explored))\b|\bremains? to be\b|\bneeds? to be (?:tested|examined|explored|replicated)\b|\bwould be (?:useful|valuable|worth)\b/i;

export const statedKind = (sentence: string): StatedKind => (FUTURE.test(sentence) ? "future work" : "limitation");

/** The theme of a sentence by the rules: the one with the most matching patterns, or "Other". */
export function themeOf(sentence: string, themes: Theme[] = STATED_THEMES): string {
  const text = sentence.toLowerCase();
  let best = OTHER_THEME;
  let top = 0;
  for (const t of themes) {
    const n = t.patterns.filter((p) => new RegExp(p, "i").test(text)).length;
    if (n > top) (best = t.name), (top = n);
  }
  return best;
}

/** Splits text into sentences. Good enough for limitations paragraphs; a sentence is never changed, only cut out. */
export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z"“'‘(])/)
    .map((s) => s.trim())
    .filter((s) => s.split(" ").length >= 3);
}

const STATED_NAME = /limitation|future[- ]work|further research|future research/i;

/** The columns that hold what the authors say is missing: the ones you chose, or the ones named like it. */
export function statedColumns(m: Matrix, chosen: string[] = []): Column[] {
  if (chosen.length) return m.columns.filter((c) => chosen.includes(c.id) || chosen.includes(c.name));
  return m.columns.filter((c) => STATED_NAME.test(c.id) || STATED_NAME.test(c.name));
}

/**
 * The limitations and future work of the matrix, one item per sentence, in the order of the rows. The sentence
 * is cut from the cell's checked quote, so it is the authors' own words; a cell you typed has no quote and is
 * shown as your value. Cells that are not known (not found, dropped) give no item.
 */
export function statedFromMatrix(m: Matrix, chosen: string[] = [], themes: Theme[] = STATED_THEMES): StatedItem[] {
  const out: StatedItem[] = [];
  for (const col of statedColumns(m, chosen)) {
    for (const w of m.works) {
      const c = cellOf(m, w, col.id);
      if (!isKnown(c)) continue;
      const source = c.quote || c.value;
      const parts = sentences(source);
      for (const s of parts.length ? parts : [source.trim()]) {
        out.push({ workId: w, kind: statedKind(s), theme: themeOf(s, themes), text: s, quote: c.quote ? s : "", passage: c.passage, section: c.section, page: c.page, origin: "column", column: col.name, status: c.status, fromAbstract: c.fromAbstract, themeBy: "rules" });
      }
    }
  }
  return out;
}

export interface StatedGroup {
  theme: string;
  items: StatedItem[];
}

/** Groups by theme, the largest group first and "Other" last. Always labelled "stated by the authors" when shown. */
export function groupByTheme(items: StatedItem[]): StatedGroup[] {
  const by = new Map<string, StatedItem[]>();
  for (const i of items) by.set(i.theme, [...(by.get(i.theme) ?? []), i]);
  return [...by.entries()]
    .map(([theme, list]) => ({ theme, items: list }))
    .sort((a, b) => Number(a.theme === OTHER_THEME) - Number(b.theme === OTHER_THEME) || b.items.length - a.items.length || a.theme.localeCompare(b.theme));
}

export const STATED_LABEL = "Stated by the authors";

// ---------- when the matrix has no limitations column ----------

const Reply = z.object({ items: z.array(z.object({ kind: z.string(), text: z.string(), quote: z.string(), passage: z.string() })) });

const SYSTEM = "You list what the authors of one research paper say about the limits of their own study and about what future work is needed. You use only the passages given. Every item has the exact words from the passages. You add nothing the authors did not say.";

export interface QuotedOptions {
  model: ChatModel;
  /** Only these works (default: every row of the matrix). */
  workIds?: number[];
  /** Characters of passages shown per paper (default 8000). */
  budget?: number;
  say?: (s: string) => void;
  now?: () => Date;
}

/**
 * Asks the model to quote the limitations and future work of each paper, and keeps only what is in the paper:
 * each item's quote must be found in that paper's text or abstract (grounding), and its numbers must be in the
 * passage. What fails is counted and dropped, never shown.
 */
export async function quoteStated(lib: Library, m: Matrix, opts: QuotedOptions): Promise<{ items: StatedItem[]; dropped: number; calls: number; runIds: string[] }> {
  const say = opts.say ?? (() => {});
  const budget = opts.budget ?? 8000;
  const items: StatedItem[] = [];
  const runIds: string[] = [];
  let dropped = 0;
  let calls = 0;
  for (const [i, workId] of (opts.workIds ?? m.works).entries()) {
    const work = lib.getWork(workId);
    if (!work || work.removed) continue;
    say(`Paper ${i + 1}: ${work.title}`);
    const hits = lib.search("limitations limitation future work further research weaknesses caveats", { workIds: [workId], limit: 6 });
    let used = 0;
    const kept = hits.filter((h) => (used += h.text.length) <= budget);
    const listing = [chunkListing(kept), work.abstract ? `[Title] ${work.title}\n[Abstract] ${work.abstract}` : ""].filter(Boolean).join("\n\n");
    if (!listing) continue;
    const prompt = {
      system: SYSTEM,
      user: `Paper: ${work.title}\n\nPassages (the only text you may use):\n${listing}\n\nList the limitations the authors state, and the future work they call for. For every item give:\n- kind: "limitation" or "future work"\n- text: one sentence in your words that says what the authors say (no numbers that the quote does not have)\n- quote: the exact words from ONE passage, copied character for character (at least 20 characters)\n- passage: the id of that passage, for example "P7"\nIf the passages state none, give an empty list.`,
    };
    calls++;
    let reply: z.infer<typeof Reply>;
    try {
      reply = await structured(opts.model, Reply, prompt);
    } catch {
      say("  the model did not answer; nothing kept for this paper");
      continue;
    }
    const claims: ClaimInput[] = reply.items.map((x) => ({ sentence: x.text, workId, quote: x.quote, ...(/^P\d+$/i.test(x.passage.trim()) ? { passage: x.passage.trim() } : {}) }));
    const grounded = groundClaims(lib, claims);
    const run = recordRun(lib, { tool: "gaps", provider: opts.model.provider, model: opts.model.model, temperature: 0, prompt: `${prompt.system}\n\n${prompt.user}`, query: `stated limitations: ${work.title}`, chunks: kept.map((h) => h.chunkId), claims: grounded, extra: { matrix: m.id, workId, promptHash: hashPrompt(prompt.user) } }, (opts.now ?? (() => new Date()))());
    runIds.push(run.id);
    grounded.forEach((g, k) => {
      if (g.status !== "kept" || !g.passage) return void dropped++;
      const kind: StatedKind = /future/i.test(reply.items[k]!.kind) ? "future work" : "limitation";
      items.push({ workId, kind, theme: themeOf(g.quote), text: g.sentence, quote: g.quote, passage: g.passage.passage, section: g.passage.section, page: g.passage.page, origin: "quoted", column: "", status: "checked against the paper", fromAbstract: g.passage.fromAbstract, themeBy: "rules" });
    });
  }
  return { items, dropped, calls, runIds };
}

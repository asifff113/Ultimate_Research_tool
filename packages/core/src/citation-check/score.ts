// Error rates: the checks run on a hand-made gold set, and precision and recall are reported for every class.
// A gold file is JSON lines, one pair per line:
//   {"id":"d01","kind":"draft","sentence":"...","passage":"...","label":"supported"}
//   {"id":"c01","kind":"citing","sentence":"...","intents":["result"],"label":"supports"}
// "draft" pairs go through the same model, quote check and number check as a real draft (the passage stands in
// for the cited work); "citing" pairs go through the rule of citing.ts and need no model. No single accuracy
// number is given: a rate for one class says little about another.

import { z } from "zod";
import { findQuote } from "../grounding/quotes.ts";
import type { ChatModel } from "../llm.ts";
import { labelCiting } from "./citing.ts";
import { judgeCitation, settleCitation } from "./judge.ts";
import { CITING_LABELS, DRAFT_LABELS, type CitationCheckKind } from "./model.ts";

export const CitationGoldItem = z.discriminatedUnion("kind", [
  z.object({ id: z.string().min(1), kind: z.literal("draft"), sentence: z.string().min(1), passage: z.string().min(1), label: z.enum(DRAFT_LABELS) }),
  z.object({ id: z.string().min(1), kind: z.literal("citing"), sentence: z.string().min(1), intents: z.array(z.string()).default([]), label: z.enum(CITING_LABELS) }),
]);
export type CitationGoldItem = z.infer<typeof CitationGoldItem>;

/** Reads a gold file. A line that is not valid names its number. */
export function parseCitationGold(text: string): CitationGoldItem[] {
  const out: CitationGoldItem[] = [];
  const ids = new Set<string>();
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`Line ${i + 1} of the gold file is not JSON.`);
    }
    const parsed = CitationGoldItem.safeParse(raw);
    if (!parsed.success) throw new Error(`Line ${i + 1} of the gold file is not a valid pair: ${z.prettifyError(parsed.error).split("\n")[0]}`);
    if (ids.has(parsed.data.id)) throw new Error(`Line ${i + 1}: the id "${parsed.data.id}" is used twice.`);
    ids.add(parsed.data.id);
    out.push(parsed.data);
  });
  return out;
}

export interface CitationClassScore {
  label: string;
  /** Pairs of the gold set with this label. */
  support: number;
  /** Pairs the check gave this label. */
  predicted: number;
  correct: number;
  /** correct / predicted; null when nothing was given this label. */
  precision: number | null;
  /** correct / support; null when the gold set has none. */
  recall: number | null;
}

export interface CitationKindScore {
  kind: CitationCheckKind;
  pairs: number;
  classes: CitationClassScore[];
  /** confusion[gold][given]: how many pairs. */
  confusion: Record<string, Record<string, number>>;
  /** Pairs given a label other than the gold one. */
  wrong: { id: string; gold: string; given: string; detail: string }[];
  /** How the labels were made: "rule" or "provider:model". */
  by: string;
}

export interface CitationScore {
  draft: CitationKindScore | null;
  citing: CitationKindScore | null;
  notes: string[];
}

function scoreKind(kind: CitationCheckKind, labels: readonly string[], rows: { id: string; gold: string; given: string; detail: string }[], by: string): CitationKindScore {
  const confusion: Record<string, Record<string, number>> = {};
  for (const g of labels) confusion[g] = Object.fromEntries(labels.map((l) => [l, 0]));
  for (const r of rows) confusion[r.gold]![r.given] = (confusion[r.gold]![r.given] ?? 0) + 1;
  const classes = labels.map((label): CitationClassScore => {
    const support = rows.filter((r) => r.gold === label).length;
    const predicted = rows.filter((r) => r.given === label).length;
    const correct = rows.filter((r) => r.gold === label && r.given === label).length;
    return { label, support, predicted, correct, precision: predicted ? correct / predicted : null, recall: support ? correct / support : null };
  });
  return { kind, pairs: rows.length, classes, confusion, wrong: rows.filter((r) => r.gold !== r.given), by };
}

/**
 * Runs the checks on the gold pairs. `model` is needed for draft pairs only; without it they are skipped and the
 * result says so. Citing pairs are labelled by the rule, so their numbers are exact and repeatable.
 */
export async function scoreCitationGold(items: CitationGoldItem[], opts: { model?: ChatModel; say?: (s: string) => void } = {}): Promise<CitationScore> {
  const notes: string[] = [];
  const draft = items.filter((i): i is Extract<CitationGoldItem, { kind: "draft" }> => i.kind === "draft");
  const citing = items.filter((i): i is Extract<CitationGoldItem, { kind: "citing" }> => i.kind === "citing");

  let draftScore: CitationKindScore | null = null;
  if (draft.length && !opts.model) notes.push(`${draft.length} draft pair${draft.length === 1 ? " was" : "s were"} not scored: they need a model (--provider, --model).`);
  else if (draft.length) {
    const rows: { id: string; gold: string; given: string; detail: string }[] = [];
    for (const [n, it] of draft.entries()) {
      opts.say?.(`Scoring draft pair ${n + 1} of ${draft.length}`);
      const doc = { name: it.id, title: it.id, passages: [{ id: "P1", section: "", page: 0, text: it.passage }] };
      let given: string;
      let detail: string;
      try {
        const j = await judgeCitation(opts.model!, it.sentence, `[P1] ${it.passage}`);
        const s = settleCitation(j, it.sentence, (quote, passage) => {
          const p = findQuote(doc, quote, passage.replace(/[[\]\s]/g, "").toUpperCase());
          return p ? { ok: true, text: p.text, info: null } : { ok: false, reason: "the quote is not in the passage" };
        });
        given = s.label;
        detail = s.reason || s.why;
      } catch (e) {
        given = "cannot check";
        detail = `no usable answer: ${(e as Error).message.split("\n")[0]}`;
      }
      rows.push({ id: it.id, gold: it.label, given, detail });
    }
    draftScore = scoreKind("draft", DRAFT_LABELS, rows, `${opts.model!.provider}:${opts.model!.model}`);
  }

  const citingScore = citing.length
    ? scoreKind("citing", CITING_LABELS, citing.map((it) => {
        const d = labelCiting(it.sentence, it.intents);
        return { id: it.id, gold: it.label, given: d.label, detail: `${d.rule}${d.cues.length ? `: ${d.cues.join(", ")}` : ""}` };
      }), "rule")
    : null;
  if (!items.length) notes.push("The gold file has no pairs.");
  return { draft: draftScore, citing: citingScore, notes };
}

const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);

/** The score as text: per class precision and recall with the counts behind them, then the confusion table and the pairs that were wrong. */
export function formatCitationScore(s: CitationScore): string {
  const out: string[] = [];
  for (const k of [s.draft, s.citing]) {
    if (!k) continue;
    out.push(`${k.kind === "draft" ? "Draft check" : "Citing statements"}: ${k.pairs} pairs, labelled by ${k.by}`);
    out.push(`  ${"class".padEnd(14)}${"gold".padStart(5)}${"given".padStart(7)}${"right".padStart(7)}${"precision".padStart(11)}${"recall".padStart(8)}`);
    for (const c of k.classes) out.push(`  ${c.label.padEnd(14)}${String(c.support).padStart(5)}${String(c.predicted).padStart(7)}${String(c.correct).padStart(7)}${pct(c.precision).padStart(11)}${pct(c.recall).padStart(8)}`);
    out.push("  rows are the gold label, columns the label given:");
    out.push(`  ${"".padEnd(14)}${k.classes.map((c) => c.label.padStart(14)).join("")}`);
    for (const c of k.classes) out.push(`  ${c.label.padEnd(14)}${k.classes.map((d) => String(k.confusion[c.label]![d.label] ?? 0).padStart(14)).join("")}`);
    if (k.wrong.length) {
      out.push("  wrong:");
      for (const w of k.wrong) out.push(`    ${w.id}: gold ${w.gold}, given ${w.given}${w.detail ? ` (${w.detail})` : ""}`);
    }
    out.push("");
  }
  for (const n of s.notes) out.push(n);
  return `${out.join("\n").trimEnd()}\n`;
}

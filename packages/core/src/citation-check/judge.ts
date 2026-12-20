// The judge: one sentence of a draft and the passages of the work it cites go to a model, which says whether the
// work backs the sentence and shows the words that decide it. `settleCitation` then keeps the label only when those words
// are really in the work. Nothing here asks a model whether a quote exists; code looks.

import { z } from "zod";
import { checkNumbers } from "../grounding/numbers.ts";
import { structured, type ChatModel } from "../llm.ts";
import type { DraftLabel } from "./model.ts";

export const CitationJudgementSchema = z.object({
  label: z.enum(["supported", "partly", "not supported", "silent"]),
  /** The paragraph id the quote is in, such as P7. */
  passage: z.string(),
  /** Exact words from that paragraph. Empty when the label is silent. */
  quote: z.string(),
  /** One sentence in plain words. */
  why: z.string(),
});
export type CitationJudgement = z.infer<typeof CitationJudgementSchema>;

export const JUDGE_SYSTEM = `You check whether a cited paper backs a sentence from someone's draft. You use only the passages given, which come from that paper. You never use what you know about the paper from anywhere else.`;

export const JUDGE_INSTRUCTIONS = `Decide how the passages relate to the sentence, and answer with exactly one label:
- "supported": a passage says what the sentence says: the same finding, in the same direction, and with the same numbers where the sentence has numbers.
- "partly": a passage says part of what the sentence says, or says it more narrowly or more weakly, or with different numbers, or the sentence adds something the passages do not say.
- "not supported": the passages are about the same thing but say something different from the sentence, or the opposite.
- "silent": the passages say nothing about what the sentence claims.
The sentence may cite other papers too ("[cite: another paper]"). Judge only whether THIS paper's passages back what the sentence says; if the sentence joins several claims and the passages back only some, the label is "partly".

For every label except "silent" give:
- passage: the id of the passage the quote is in, such as P7
- quote: the words from that passage that decide the label, copied character for character (one sentence or less, at least a few words). For "not supported" quote the words that say something different. Never paraphrase inside "quote".
- why: one plain sentence saying why.
For "silent" give passage "", quote "" and a why.`;

/** The user message for one pair: the sentence and the passages, as a model sees them. */
export function judgePrompt(sentence: string, listing: string): string {
  return `Sentence from the draft:\n"${sentence}"\n\nPassages of the cited paper:\n${listing}\n\n${JUDGE_INSTRUCTIONS}`;
}

export async function judgeCitation(model: ChatModel, sentence: string, listing: string): Promise<CitationJudgement> {
  return structured(model, CitationJudgementSchema, { system: JUDGE_SYSTEM, user: judgePrompt(sentence, listing) });
}

/** Where a quote was found. `text` is the whole paragraph, `info` whatever the caller wants to keep about it. */
export type CitationLocated<T> = { ok: true; text: string; info: T } | { ok: false; reason: string };

export interface CitationSettled<T> {
  label: DraftLabel;
  quote: string;
  why: string;
  /** For cannot check: why. */
  reason: string;
  missingNumbers: string[];
  /** What the model said when its quote was dropped. */
  tried: { label: string; quote: string } | null;
  info: T | null;
}

/**
 * Turns the model's answer into a label. "Silent" is cannot check. Any other label needs its quote found in the
 * work (`locate`): if not, the pair becomes cannot check and says it was dropped. A sentence marked supported with a
 * number its passage lacks is lowered to partly (the rule for numbers in every tool: no number without its passage).
 */
export function settleCitation<T>(j: CitationJudgement, sentence: string, locate: (quote: string, passage: string) => CitationLocated<T>): CitationSettled<T> {
  if (j.label === "silent") return { label: "cannot check", quote: "", why: j.why, reason: "the passages that were found say nothing about what the sentence claims", missingNumbers: [], tried: null, info: null };
  const found = locate(j.quote, j.passage);
  if (!found.ok) return { label: "cannot check", quote: "", why: j.why, reason: `dropped: ${found.reason}`, missingNumbers: [], tried: { label: j.label, quote: j.quote }, info: null };
  let label: DraftLabel = j.label;
  let missing: string[] = [];
  if (label === "supported" || label === "partly") {
    const numbers = checkNumbers(sentence, found.text);
    missing = numbers.missing;
    if (!numbers.ok && label === "supported") label = "partly";
  }
  return { label, quote: j.quote.replace(/^["“'‘\s]+|["”'’\s]+$/g, ""), why: j.why, reason: "", missingNumbers: missing, tried: null, info: found.info };
}

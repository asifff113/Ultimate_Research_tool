// What an evidence answer is made of: one record per paper (its verdict with the quote that shows it, its design and
// sample size with theirs, whether it was retracted) and the run that holds them. The summary is not stored as a
// fact: it is computed from the papers by the published rule (rule.ts) whenever it is shown.

import { z } from "zod";
import { Work } from "../sources/types.ts";

export const VERDICTS = ["supports", "opposes", "mixed", "no finding", "not relevant"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const DESIGNS = ["meta-analysis", "RCT", "cohort", "case-control", "cross-sectional", "case report", "other"] as const;
export type Design = (typeof DESIGNS)[number];
export const DESIGN_LABELS: Record<Design, string> = { "meta-analysis": "meta-analysis or systematic review", RCT: "randomised controlled trial", cohort: "cohort study", "case-control": "case-control study", "cross-sectional": "cross-sectional study", "case report": "case report or case series", other: "other design" };

export const PaperResult = z.object({
  /** The record as the search returned it (its abstract is the text the model read). */
  work: Work,
  /** "kept": a verdict whose quote was found. "dropped": no verdict, with the reason. "retracted": left out of the summary. */
  status: z.enum(["kept", "dropped", "retracted"]),
  verdict: z.enum(VERDICTS).nullable(),
  /** One sentence on what the paper found about the question. */
  finding: z.string(),
  /** Words copied from the paper that show the verdict. */
  quote: z.string(),
  /** Paragraph id ("P2" is the abstract) and section where the quote was found. */
  passage: z.string(),
  section: z.string(),
  page: z.number(),
  design: z.enum(DESIGNS).nullable(),
  designQuote: z.string(),
  /** null when the paper does not state it, or the quote did not show it. */
  n: z.number().nullable(),
  nQuote: z.string(),
  /** What the model read: the abstract, or the library's licensed full text too. */
  basis: z.enum(["abstract", "full text"]),
  /** Why there is no verdict (dropped), why the paper is left out (retracted), or what was left out of a kept paper (a design or size whose quote was not found). */
  note: z.string(),
  /** What the model said when its quote could not be found, kept to show why it was refused. */
  rejected: z.object({ verdict: z.string(), quote: z.string() }).nullable(),
  /** "search record" (OpenAlex, PubMed or Europe PMC marked it) and/or "crossref" (an update notice). */
  retractedBy: z.array(z.string()),
  runId: z.string(),
});
export type PaperResult = z.infer<typeof PaperResult>;

export const EvidenceRun = z.object({
  version: z.literal(1),
  id: z.string(),
  question: z.string(),
  /** The searches as run (the user may have edited them). */
  queries: z.array(z.string()),
  sources: z.array(z.string()),
  /** UTC day of the search. */
  date: z.string(),
  created: z.string(),
  /** "provider:model" that read the papers. */
  model: z.string(),
  /** Which databases, which day, titles and abstracts or full text: one sentence. */
  coverage: z.string(),
  notes: z.array(z.string()),
  crossref: z.boolean(),
  papers: z.array(PaperResult),
  /** Ids in the run log (library/runs.jsonl) of the model calls, one per paper read. */
  runIds: z.array(z.string()),
});
export type EvidenceRun = z.infer<typeof EvidenceRun>;

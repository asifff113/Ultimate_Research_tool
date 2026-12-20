// Citation check: the labels, the rules in words, and the shapes of a report.
//
// Two checks live here, with two sets of labels:
//   - the DRAFT check: does the paper a sentence of your draft cites back that sentence?
//       supported | partly | not supported | cannot check
//   - CITING statements: how does a sentence of another paper that cites one of your library's works use it?
//       supports | contrasts | mentions
// A label of the draft check always comes with a quote from the cited work, or says why it cannot check.

import { z } from "zod";

export const DRAFT_LABELS = ["supported", "partly", "not supported", "cannot check"] as const;
export const CITING_LABELS = ["supports", "contrasts", "mentions"] as const;

export type DraftLabel = (typeof DRAFT_LABELS)[number];
export type CitingLabel = (typeof CITING_LABELS)[number];
export type CitationCheckKind = "draft" | "citing";
export type CitationLabel = DraftLabel | CitingLabel;

export const citationLabelsOf = (kind: CitationCheckKind): readonly string[] => (kind === "draft" ? DRAFT_LABELS : CITING_LABELS);

const DraftLabelSchema = z.enum(DRAFT_LABELS);

/** What the draft check does, in words the screen, the command and the docs all show. */
export const DRAFT_RULE = [
  "For every sentence of your draft that cites [@key], the cited work is looked up in your library and its best passages are found.",
  "A model (temperature 0) reads the sentence and those passages and answers: supported (the passage says what the sentence says), partly (it says part of it, something narrower or weaker, or different numbers), not supported (it is about the same thing but says something else), or says the passages are silent about it.",
  "Every label except silence must show a quote. A quote that is not word for word in the cited work is dropped, and the pair becomes \"cannot check (dropped: ...)\".",
  "Code then checks the sentence's numbers against the passage: a sentence marked supported with a number the passage does not have is lowered to partly.",
  "Full text is quoted only from a file with a recorded licence (or one you supplied yourself); otherwise the abstract is used and the result says so. A work that is not in your library, or has no text, is \"cannot check\" with the reason.",
  "Any label can be changed by you. Your corrections are kept and a new run never overwrites them.",
].join(" ");

/** The rule for citing statements. The cues themselves are listed in citing.ts and in docs/tools/citation-check.md. */
export const CITING_RULE = [
  "Each citing sentence is read by fixed word cues, in this order, and the first that applies decides.",
  "R1: a contrast cue (\"in contrast to\", \"failed to replicate\", \"inconsistent with\", \"contradicts\" ...) with no support cue gives contrasts.",
  "R2: a support cue (\"consistent with\", \"confirms\", \"replicates\", \"in line with\" ...) with no contrast cue gives supports, unless Semantic Scholar says the citation is a use of the method only.",
  "R3: a weak cue (\"similar to\", \"also found\" ...) gives supports only when Semantic Scholar's intent for the citation is result.",
  "R4: both kinds of cue in one sentence cannot be tied to this one citation, so it is left as mentions.",
  "R5: anything else is mentions. Semantic Scholar's intents (background, methodology, result) are used only in R2 and R3; no model is used.",
].join(" ");

// ---------- the draft report ----------

const Basis = z.enum(["full text", "abstract", "none"]);

export const DraftFinding = z.object({
  /** Stable id of the pair: the sentence's words and the citekey, so it survives edits elsewhere in the draft. */
  id: z.string(),
  sentenceId: z.string(),
  section: z.string(),
  paragraph: z.number(),
  /** The sentence as written in the draft, citations included. */
  sentence: z.string(),
  citekey: z.string(),
  /** null when the key is not in the library. */
  workId: z.number().nullable(),
  workTitle: z.string(),
  /** The label the check gave. */
  auto: DraftLabelSchema,
  /** The label shown: the check's, or yours when you corrected it. */
  label: DraftLabelSchema,
  /** The words of the cited work that show the label ("" for cannot check). */
  quote: z.string(),
  passage: z.string(),
  passageSection: z.string(),
  page: z.number(),
  /** The whole paragraph the quote is in, so the page can show it marked. */
  passageText: z.string(),
  basis: Basis,
  /** For cannot check: why. */
  reason: z.string(),
  /** The model's own reason for the label, in a sentence. Not checked; the quote is. */
  why: z.string(),
  /** Numbers of the sentence the passage does not have. */
  missingNumbers: z.array(z.string()),
  /** When a label was dropped for its quote: what the model said, kept so you can see it. */
  tried: z.object({ label: z.string(), quote: z.string() }).nullable(),
  source: z.string(),
  fetchedAt: z.string(),
  license: z.string(),
  licenseUrl: z.string(),
  correction: z.object({ label: DraftLabelSchema, was: DraftLabelSchema, time: z.string(), note: z.string() }).nullable(),
});
export type DraftFinding = z.infer<typeof DraftFinding>;

export const DraftCoverage = z.object({
  databases: z.string(),
  date: z.string(),
  pairs: z.number(),
  byLabel: z.record(z.string(), z.number()),
  fullText: z.number(),
  abstractOnly: z.number(),
  noText: z.number(),
  notInLibrary: z.number(),
  summary: z.string(),
});
export type DraftCoverage = z.infer<typeof DraftCoverage>;

export const DraftReport = z.object({
  version: z.literal(1),
  checked: z.string(),
  title: z.string(),
  /** "project <folder>" or "text". */
  source: z.string(),
  /** "provider:model". */
  model: z.string(),
  temperature: z.number(),
  /** The line of the run log (library/runs.jsonl) with the prompts and the checks. */
  runId: z.string(),
  rule: z.string(),
  findings: z.array(DraftFinding),
  coverage: DraftCoverage,
  notes: z.array(z.string()),
});
export type DraftReport = z.infer<typeof DraftReport>;

// ---------- citing statements ----------

export interface CitingItem {
  /** Stable id for corrections: the citing paper and the sentence. */
  id: string;
  citing: { title: string; authors: string[]; year: string; doi: string; url: string; s2: string };
  /** The sentence of the citing paper that holds the citation, as Semantic Scholar gives it. */
  context: string;
  intents: string[];
  isInfluential: boolean;
  auto: CitingLabel;
  label: CitingLabel;
  /** The rule that decided, "R1" ... "R5", and the cue words found. */
  rule: string;
  cues: string[];
  correction: { label: CitingLabel; was: CitingLabel; time: string; note: string } | null;
}

export interface CitingReport {
  /** False when nothing was fetched (no key, no identifier); `notes` says what is missing. */
  available: boolean;
  workId: number;
  workTitle: string;
  fetched: string;
  source: "Semantic Scholar";
  attribution: string;
  rule: string;
  /** Citing papers Semantic Scholar returned, and how many had no sentence to read. */
  citingPapers: number;
  withoutContext: number;
  items: CitingItem[];
  counts: Record<CitingLabel, number>;
  notes: string[];
}

export const SEMANTIC_SCHOLAR_ATTRIBUTION =
  "Citing sentences and intents come from Semantic Scholar (https://www.semanticscholar.org), fetched with your own API key under its terms. They are shown here and not stored; only your corrections are kept.";

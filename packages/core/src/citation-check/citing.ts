// Citing statements: for a work in your library, the sentences of other papers that cite it, each labelled
//   supports | contrasts | mentions
// by a plain rule over the sentence's wording, with Semantic Scholar's intent for the citation as one input.
// The sentences come from Semantic Scholar and need your own API key (SEMANTIC_SCHOLAR_API_KEY, kept in Models);
// without it nothing is fetched and the result says what is missing. Nothing is scraped, and the sentences are
// not stored: only your corrections are (corrections.ts). The rule is below and in docs/tools/citation-check.md.
//
// Honest limits: a sentence often cites several papers, and a cue word may be about another one; Semantic
// Scholar gives one list of intents per citing paper, not per sentence. The error rates on a hand-made set are
// printed by `urt citation-check score`.

import { resolveKey } from "../llm.ts";
import type { Fetcher } from "../scholar.ts";
import type { Library } from "../library/index.ts";
import type { LibraryWork } from "../library/model.ts";
import { getSemanticScholarCitations } from "../sources/semanticscholar.ts";
import { applyCitingCorrections, countCitationLabels, citationIdOf, readCitationCorrections, type CitationCorrection } from "./corrections.ts";
import { CITING_LABELS, CITING_RULE, SEMANTIC_SCHOLAR_ATTRIBUTION, type CitingItem, type CitingLabel, type CitingReport } from "./model.ts";

// ---------- the rule ----------

/** Cues that the citing paper disagrees with the cited one. */
export const CONTRAST_CUES: RegExp[] = [
  /\bin contrast (?:to|with)\b/gi,
  /\bcontrary to\b/gi,
  /\bunlike\b/gi,
  /\bat odds with\b/gi,
  /\bin disagreement (?:with)?\b/gi,
  /\b(?:fail(?:s|ed|ing)?|unable|could not|couldn't|did not|didn't|do not|does not|cannot|not)\s+(?:to\s+)?(?:replicate|reproduce|confirm)\b/gi,
  /\binconsistent with\b/gi,
  /\bnot (?:consistent|in line|in agreement|compatible) with\b/gi,
  /\bcontradict(?:s|ed|ing|ion)?\b/gi,
  /\bconflicts? with\b/gi,
  /\bdisagree(?:s|d|ing)?\b/gi,
  /\brefut(?:es|ed|ing|ation)\b/gi,
  /\b(?:challeng(?:es|ed|ing)|disput(?:es|ed|ing)|overstat(?:es|ed|ing))\s+(?:the\s+|this\s+|that\s+|its\s+|their\s+)?(?:findings?|results?|claims?|conclusions?|view|assumptions?|evidence|effects?)\b/gi,
  /\bcalls? into question\b/gi,
  /\b(?:do|does|did)\s+not\s+support\b/gi,
  /\bnot supported by\b/gi,
  /\bno support for\b/gi,
];

/** Cues that the citing paper agrees with the cited one. */
export const SUPPORT_CUES: RegExp[] = [
  /\b(?:consistent|in line|in agreement|congruent|in keeping|compatible) with\b/gi,
  /\bagree(?:s|d|ing)? with\b/gi,
  /\bconfirm(?:s|ed|ing)?\b/gi,
  /\bcorroborat(?:es|ed|ing|ion)?\b/gi,
  /\breplicat(?:e|es|ed|ing)\b/gi,
  /\bsupport(?:s|ed|ing)?\s+(?:the\s+|these\s+|this\s+)?(?:findings?|results?|claims?|hypothes[ie]s|view|idea|notion|conclusions?)\b/gi,
  /\bin support of\b/gi,
];

/** Weaker cues: they count only when Semantic Scholar's intent for the citation is "result". */
export const WEAK_SUPPORT_CUES: RegExp[] = [
  /\bas (?:shown|found|demonstrated|observed) (?:by|in)\b/gi,
  /\bsimilar(?:ly)? to\b/gi,
  /\bsimilar (?:results|findings|effects?|patterns?) (?:were |have been |has been )?(?:reported|found|observed)\b/gi,
  /\balso (?:found|reported|observed|showed|shown|demonstrated)\b/gi,
  /\blikewise\b/gi,
  /\bin the same direction\b/gi,
  /\bechoe?s?\b/gi,
  /\bextend(?:s|ed|ing)? the (?:findings?|results?)\b/gi,
];

const found = (patterns: RegExp[], text: string): string[] => patterns.flatMap((re) => [...text.matchAll(re)].map((m) => m[0].toLowerCase()));
const without = (patterns: RegExp[], text: string): string => patterns.reduce((t, re) => t.replace(re, " "), text);

export interface CitingDecision {
  label: CitingLabel;
  /** "R1" ... "R5": which step of the rule decided. */
  rule: string;
  /** The cue words found in the sentence that decided it. */
  cues: string[];
}

/** The rule of `CITING_RULE`, in code. Pure: the same sentence and intents always give the same label. */
export function labelCiting(context: string, intents: string[] = []): CitingDecision {
  const wanted = intents.map((i) => i.toLowerCase());
  const contrast = found(CONTRAST_CUES, context);
  // "not consistent with" is a contrast cue, so it is taken out before the support cues are looked for.
  const rest = without(CONTRAST_CUES, context);
  const methodOnly = wanted.length > 0 && wanted.every((i) => i === "methodology");
  const strong = methodOnly ? [] : found(SUPPORT_CUES, rest);
  const weak = wanted.includes("result") ? found(WEAK_SUPPORT_CUES, rest) : [];
  const support = [...strong, ...weak];
  if (contrast.length && support.length) return { label: "mentions", rule: "R4", cues: [...contrast, ...support] };
  if (contrast.length) return { label: "contrasts", rule: "R1", cues: contrast };
  if (strong.length) return { label: "supports", rule: "R2", cues: strong };
  if (weak.length) return { label: "supports", rule: "R3", cues: weak };
  return { label: "mentions", rule: "R5", cues: [] };
}

// ---------- fetching ----------

/** The identifier Semantic Scholar is asked for: its own id, else a DOI, arXiv id or PubMed id of the work. */
export function s2IdOf(work: Pick<LibraryWork, "s2" | "doi" | "arxiv" | "pmid">): string {
  if (work.s2) return `s2:${work.s2}`;
  if (work.doi) return `doi:${work.doi}`;
  if (work.arxiv) return `arxiv:${work.arxiv}`;
  if (work.pmid) return `pmid:${work.pmid}`;
  return "";
}

export interface CitationCitingOptions {
  /** Your Semantic Scholar key; read from the environment or Models when left out. "" means none. */
  key?: string;
  /** For tests: a fake network. */
  fetcher?: Fetcher;
  pause?: number;
  /** How many citing papers to ask for (default 200, at most 1000). */
  limit?: number;
  corrections?: Map<string, CitationCorrection>;
  now?: Date;
}

const empty = (work: LibraryWork, now: Date, notes: string[]): CitingReport => ({
  available: false,
  workId: work.id,
  workTitle: work.title,
  fetched: now.toISOString(),
  source: "Semantic Scholar",
  attribution: SEMANTIC_SCHOLAR_ATTRIBUTION,
  rule: CITING_RULE,
  citingPapers: 0,
  withoutContext: 0,
  items: [],
  counts: { supports: 0, contrasts: 0, mentions: 0 },
  notes,
});

/** The sentences that cite a work of the library, labelled. Needs the user's Semantic Scholar key; says what is missing when it cannot run. */
export async function citingStatements(lib: Library, workId: number, opts: CitationCitingOptions = {}): Promise<CitingReport> {
  const work = lib.getWork(workId);
  if (!work || work.removed) throw new Error(`No work number ${workId} in the library.`);
  const now = opts.now ?? new Date();
  const key = (opts.key ?? resolveKey("SEMANTIC_SCHOLAR_API_KEY") ?? "").trim();
  if (!key) return empty(work, now, ["Citing sentences need your own Semantic Scholar API key (SEMANTIC_SCHOLAR_API_KEY, which you can add under Models). Without it nothing was fetched: this tool does not scrape any website."]);
  const id = s2IdOf(work);
  if (!id) return empty(work, now, ["This work has no Semantic Scholar id, DOI, arXiv id or PubMed id in the library, so Semantic Scholar cannot be asked about it. Add one in the Library tool."]);

  let citations;
  try {
    citations = await getSemanticScholarCitations(id, { limit: opts.limit ?? 200, headers: { "x-api-key": key }, ...(opts.fetcher ? { fetcher: opts.fetcher } : {}), ...(opts.pause !== undefined ? { pause: opts.pause } : {}) });
  } catch (e) {
    return empty(work, now, [`Semantic Scholar did not answer: ${(e as Error).message.split("\n")[0]}`]);
  }

  const items: CitingItem[] = [];
  let withoutContext = 0;
  for (const c of citations) {
    if (!c.contexts.length) {
      withoutContext++;
      continue;
    }
    for (const context of new Set(c.contexts)) {
      const d = labelCiting(context, c.intents);
      items.push({
        id: citationIdOf(c.work.s2 || c.work.id || c.work.title, context),
        citing: { title: c.work.title, authors: c.work.authors, year: c.work.year, doi: c.work.doi, url: c.work.url, s2: c.work.s2 ?? "" },
        context,
        intents: c.intents,
        isInfluential: c.isInfluential,
        auto: d.label,
        label: d.label,
        rule: d.rule,
        cues: d.cues,
        correction: null,
      });
    }
  }
  const shown = applyCitingCorrections(items, opts.corrections ?? readCitationCorrections(lib.workspace));
  const counts = Object.fromEntries(CITING_LABELS.map((l) => [l, 0])) as Record<CitingLabel, number>;
  for (const [l, n] of Object.entries(countCitationLabels(shown.map((i) => i.label)))) counts[l as CitingLabel] = n;
  const notes: string[] = [];
  if (!citations.length) notes.push("Semantic Scholar returned no citing papers for this work (it may not know it, or nobody cites it yet).");
  if (withoutContext) notes.push(`${withoutContext} citing paper${withoutContext === 1 ? " has" : "s have"} no sentence in Semantic Scholar, so ${withoutContext === 1 ? "it is" : "they are"} not labelled.`);
  if (shown.length) notes.push("A sentence may cite several papers, and a cue word may be about another one. Semantic Scholar gives one list of intents per citing paper, not per sentence. Correct any label that is wrong.");
  return { available: true, workId: work.id, workTitle: work.title, fetched: now.toISOString(), source: "Semantic Scholar", attribution: SEMANTIC_SCHOLAR_ATTRIBUTION, rule: CITING_RULE, citingPapers: citations.length, withoutContext, items: shown, counts, notes };
}

// The grounding service: what every tool that writes about the library builds on.
//   - groundClaims: a model's sentences, each with the work and the quote that back it, are kept only when the
//     quote is in that work's text and the sentence has no number the passage lacks. Each drop says why.
//   - checkNumbers: the number rule on its own.
//   - chunkPassages, Embedder, run log: see the files beside this one.
// "Grounded or dropped": nothing here asks a model whether something is true; it only looks in the stored text.

import type { LibraryWork } from "../library/model.ts";
import type { ChunkHit } from "../library/search.ts";
import type { Library, LibraryFile, LicenseFilter } from "../library/index.ts";
import type { Passage, ReadableDocument } from "../reader.ts";
import { checkNumbers } from "./numbers.ts";
import { findQuote, flat, overclaimFlag, type OVERCLAIM_FLAG } from "./quotes.ts";

export * from "./chunk.ts";
export * from "./embed.ts";
export * from "./numbers.ts";
export { OVERCLAIM_FLAG, overclaimFlag, type ModelPoint } from "./quotes.ts";
export * from "./runlog.ts";

/** One sentence of a model's answer with what is said to back it. */
export interface ClaimInput {
  sentence: string;
  /** The work the quote is said to come from. */
  workId: number;
  /** Words copied from the work's text (an ellipsis "..." may join parts). At least 20 characters. */
  quote: string;
  /** The paragraph the model named ("P7"), tried first. */
  passage?: string;
}

/** A paragraph a quote was found in, with where it came from. */
export interface ResolvedPassage {
  workId: number;
  title: string;
  /** null when the quote is in the work's title or abstract rather than in a stored file. */
  fileId: number | null;
  fileName: string;
  /** "P7"; for the abstract, "P1" is the title and "P2" the abstract. */
  passage: string;
  section: string;
  page: number;
  /** The whole paragraph. */
  text: string;
  fromAbstract: boolean;
  source: string;
  fetchedAt: string;
  license: string;
  licenseUrl: string;
}

export type DropReason =
  /** The sentence is empty. */
  | "no-sentence"
  /** The work is not in the library, or has been removed. */
  | "unknown-work"
  /** The quote is shorter than 20 characters, too little to show anything. */
  | "quote-too-short"
  /** The quote is not in the named work. */
  | "quote-not-found"
  /** The quote is not in the named work but is in another one: attribution drift. See `foundIn`. */
  | "wrong-work"
  /** The sentence has a number that its passage does not have. See `missingNumbers`. */
  | "number-not-in-passage";

export interface GroundedClaim {
  claim: ClaimInput;
  status: "kept" | "dropped";
  /** The sentence without paragraph ids such as [P3], and the quote without its outer quotation marks. */
  sentence: string;
  quote: string;
  /** Where the quote was found: set when kept, and also when dropped for a number the passage lacks. */
  passage?: ResolvedPassage;
  reason?: DropReason;
  /** A kept claim whose wording needs a closer look. */
  flag?: typeof OVERCLAIM_FLAG;
  /** The reason in plain words. */
  detail: string;
  /** For "wrong-work": where the quote really is. */
  foundIn?: ResolvedPassage;
  /** For "number-not-in-passage": the numbers of the sentence that the passage lacks. */
  missingNumbers?: string[];
}

export interface GroundOptions {
  /** Check quotes only against text whose file has a recorded licence (true), an open one ("open"), or none (false). The abstract always counts. */
  licensed?: LicenseFilter;
  /** Leave out whole numbers from 0 to 9 when checking numbers (default: they are checked). */
  ignoreSingleDigits?: boolean;
}

const unquote = (q: string) => q.replace(/^["“'‘\s]+|["”'’\s]+$/g, "");

interface Source {
  doc: ReadableDocument;
  file: LibraryFile | null;
}

/** The work's title and abstract as two paragraphs ("P1" the title, "P2" the abstract), or null when it has neither. */
function abstractSource(work: LibraryWork): Source | null {
  const front = [work.title, work.abstract].filter(Boolean);
  return front.length ? { file: null, doc: { name: "abstract", title: work.title, passages: front.map((text, i) => ({ id: `P${i + 1}`, section: i ? "Abstract" : "Title", page: 0, text })) } } : null;
}

/** The work's stored texts and, last, its title and abstract. */
function sourcesOf(library: Library, work: LibraryWork, licensed?: LicenseFilter): Source[] {
  const out: Source[] = library.documentsOf(work.id, licensed === undefined ? {} : { licensed }).map(({ file, doc }) => ({ file, doc }));
  const front = abstractSource(work);
  return front ? [...out, front] : out;
}

function resolve(work: LibraryWork, s: Source, p: Passage): ResolvedPassage {
  const f = s.file;
  return {
    workId: work.id,
    title: work.title,
    fileId: f?.id ?? null,
    fileName: f?.name ?? "",
    passage: p.id,
    section: p.section,
    page: p.page,
    text: p.text,
    fromAbstract: !f,
    source: (f ? f.source : work.source) || "",
    fetchedAt: (f ? f.fetchedAt : work.fetchedAt) || "",
    license: (f ? f.license : work.license) || "",
    licenseUrl: (f ? f.licenseUrl : work.licenseUrl) || "",
  };
}

function locate(library: Library, work: LibraryWork, quote: string, claimed: string | undefined, licensed?: LicenseFilter): ResolvedPassage | null {
  for (const s of sourcesOf(library, work, licensed)) {
    const p = findQuote(s.doc, quote, claimed);
    if (p) return resolve(work, s, p);
  }
  return null;
}

/** Another work of the library whose text or abstract holds the quote, if any (looked for in the index, then in abstracts). */
function elsewhere(library: Library, quote: string, except: number): ResolvedPassage | null {
  for (const hit of library.search(quote, { limit: 30 })) {
    if (hit.workId === except) continue;
    // A quote lies inside one paragraph, so the chunk alone decides and no file has to be read.
    const doc = { name: hit.fileName, title: hit.title, passages: hit.passages };
    const p = findQuote(doc, quote);
    if (p) return resolve(library.getWork(hit.workId)!, { file: library.getFile(hit.fileId) ?? null, doc }, p);
  }
  for (const work of library.listWorks()) {
    const s = work.id === except || !work.abstract ? null : abstractSource(work);
    const p = s && findQuote(s.doc, quote);
    if (s && p) return resolve(work, s, p);
  }
  return null;
}

/**
 * Checks each claim against the library. A claim is kept only when its quote is in the named work (the stored
 * full text, or the title and abstract) and every number of its sentence is in the paragraph holding the quote.
 * Otherwise it is dropped with a reason: the quote is not in that work, or is in a different work (attribution
 * drift: a true sentence cited to the wrong paper, with the work it is really from), or a number is invented.
 * The result has one entry per claim, in the same order.
 */
export function groundClaims(library: Library, claims: ClaimInput[], opts: GroundOptions = {}): GroundedClaim[] {
  return claims.map((claim) => {
    const sentence = claim.sentence.replace(/\s*\[?\bP\d+\b\]?/g, "").trim();
    const quote = unquote(claim.quote ?? "");
    const base = { claim, sentence, quote };
    const drop = (reason: DropReason, detail: string, more: Partial<GroundedClaim> = {}): GroundedClaim => ({ ...base, status: "dropped", reason, detail, ...more });
    if (!sentence) return drop("no-sentence", "The sentence is empty.");
    const work = library.getWork(claim.workId);
    if (!work || work.removed) return drop("unknown-work", work ? `Work ${claim.workId} has been removed from the library.` : `There is no work ${claim.workId} in the library.`);
    if (flat(quote).replace(/\s*(?:\.\.\.|\[\.\.\.\])\s*/g, "").length < 20) return drop("quote-too-short", "The quote is shorter than 20 characters, which is too little to show anything.");
    const claimed = claim.passage?.replace(/[[\]\s]/g, "").toUpperCase();
    const passage = locate(library, work, quote, claimed, opts.licensed);
    if (!passage) {
      const other = elsewhere(library, quote, work.id);
      if (other) return drop("wrong-work", `The quote is not in "${work.title}". It is in "${other.title}" (work ${other.workId}, ${other.passage}): the sentence is cited to the wrong work.`, { foundIn: other });
      return drop("quote-not-found", `The quote is not in the text${work.abstract ? " or abstract" : ""} of "${work.title}".`);
    }
    const numbers = checkNumbers(sentence, passage.text, { ignoreSingleDigits: opts.ignoreSingleDigits });
    if (!numbers.ok) return drop("number-not-in-passage", `The sentence has ${numbers.missing.length === 1 ? "a number" : "numbers"} that the passage does not have: ${numbers.missing.join(", ")}.`, { passage, missingNumbers: numbers.missing });
    const flag = overclaimFlag(sentence, quote, passage.text);
    return { ...base, status: "kept", passage, ...(flag ? { flag } : {}), detail: "The quote is in the passage and the sentence's numbers are in it too." };
  });
}

/** The chunks a model was shown, as a prompt block: each paragraph with the id that goes into a claim's `passage`. */
export function chunkListing(hits: ChunkHit[]): string {
  return hits.map((h) => `[work ${h.workId}] ${h.title} (${h.section}${h.page ? `, page ${h.page}` : ""})\n${h.passages.map((p) => `[${p.id}] ${p.text}`).join("\n")}`).join("\n\n");
}

// Ask your library: a question over all your papers, answered in sentences that each name the paper, the passage
// and the exact quote behind them. The model writes; the library checks. A sentence is shown only when its quote
// is really in the work it cites and its numbers are in that passage (grounding/). The failure this guards against
// is attribution drift: a true sentence cited to the wrong paper. Nothing that fails is shown as part of the
// answer; it is listed apart, with the reason.
//
// What may be quoted: full text only from files with a recorded licence, or files the user supplied (any source but the fetched ones).
// Everything else is answered from the title and abstract, and the result says which it was.

import { z } from "zod";
import { chunkListing, groundClaims, recordRun, type ClaimInput, type DropReason, type GroundedClaim, type OVERCLAIM_FLAG, type ResolvedPassage } from "../grounding/index.ts";
import type { ChatModel } from "../llm.ts";
import { structured } from "../llm.ts";
import type { Library } from "../library/index.ts";
import { combineAnswers, multiPaperWorks, type AnswerDraft } from "./multi.ts";
import { isOpenLicense } from "../library/model.ts";
import type { ChunkHit } from "../library/search.ts";
import { flat, relevantPassages } from "../grounding/quotes.ts";
import type { Passage } from "../reader.ts";

export * from "./thread.ts";

/** Which works a question is about: a collection (its sub-collections count), a tag, or a list of works. All given limits apply together. */
export interface AskScope {
  collection?: number | string;
  tag?: string;
  works?: number[];
}

/** An earlier turn of a conversation, as the model sees it: the question and the sentences that were kept. */
export interface HistoryTurn {
  question: string;
  answer: string;
}

export interface AskOptions {
  model: ChatModel;
  scope?: AskScope;
  /** Which full text may be quoted: files with any recorded licence ("recorded", the default) or only open ones ("open"). The user's own files and abstracts always may. */
  licensed?: "recorded" | "open";
  say?: (s: string) => void;
  /** Earlier turns of the conversation. The model sees them; every new sentence is checked again. */
  history?: HistoryTurn[];
  /** How many chunks of text go to the model per request (default 8). */
  limit?: number;
  /** The temperature the model was built with, kept in the run log (the callers build it at 0). */
  temperature?: number;
  /** Written into the run log: the conversation this turn belongs to. */
  threadId?: string;
}

/** The place a sentence stands on: the work, the passage, the quote. */
export interface AnswerCitation {
  /** The number shown in the answer. */
  n: number;
  workId: number;
  title: string;
  citekey: string;
  authors: string[];
  year: string;
  fileId: number | null;
  fileName: string;
  /** "P7"; "P2" for the abstract, "P1" for the title. */
  passage: string;
  section: string;
  page: number;
  /** The words quoted, as checked. */
  quote: string;
  /** The whole paragraph the quote is in, so the page can show it with the quote marked. */
  text: string;
  /** What the sentence rests on. */
  basis: "full text" | "abstract";
  source: string;
  fetchedAt: string;
  license: string;
  licenseUrl: string;
}

export interface AnswerSentence {
  text: string;
  /** Number of its first citation in `citations`. */
  cite: number;
  /** All citation numbers when several are needed for this sentence. */
  cites?: number[];
  flag?: typeof OVERCLAIM_FLAG;
}

export type AskDropReason = DropReason | "not-licensed";

export interface AskDroppedSentence {
  sentence: string;
  quote: string;
  workId: number;
  workTitle: string;
  reason: AskDropReason;
  /** In plain words. */
  detail: string;
  /** For attribution drift: where the quote really is. */
  foundIn?: { workId: number; title: string; passage: string };
}

export interface ClosestPassage {
  workId: number;
  title: string;
  citekey: string;
  section: string;
  page: number;
  passage: string;
  text: string;
  basis: "full text" | "abstract";
}

export interface AskCoverage {
  /** Works the question was asked of (removed works are never counted). */
  worksInScope: number;
  /** Works with full text that may be quoted. */
  worksFullText: number;
  /** Works that have no quotable full text but have an abstract: answered from the abstract. */
  worksAbstractOnly: number;
  /** Works with neither: they cannot answer anything. */
  worksWithoutText: number;
  /** Chunks of quotable full text that were searched. */
  chunksSearched: number;
  /** Chunks left out because their file has no recorded licence (and is not the user's own). */
  chunksLeftOut: number;
  /** How much went to the model. */
  chunksShown: number;
  abstractsShown: number;
  /** What the answer rests on. */
  basis: "full text" | "abstract" | "full text and abstract" | "nothing";
  /** The same, in words. */
  summary: string;
}

export interface LibraryAnswer {
  question: string;
  /** False when the library does not answer: the model said so, or nothing it wrote could be checked. */
  found: boolean;
  /** The kept sentences with their citation numbers, or "Your library does not answer this." */
  answer: string;
  sentences: AnswerSentence[];
  citations: AnswerCitation[];
  dropped: AskDroppedSentence[];
  /** When nothing survived: the nearest passages, so the reader can look themselves. */
  closest: ClosestPassage[];
  coverage: AskCoverage;
  notes: string[];
  /** The line of the run log, `library/runs.jsonl`, that holds the prompt and every check. "" when no model was asked. */
  runId: string;
  /** "provider:model". */
  model: string;
  asked: string;
  scope: AskScope;
}

export const NO_ANSWER = "Your library does not answer this.";

const ModelAnswer = z.object({
  answered: z.boolean(),
  sentences: z.array(z.object({ sentence: z.string(), workId: z.number().int(), passage: z.string(), quote: z.string() })),
});

const SYSTEM = `You answer questions using only the passages given, which come from the user's own library of research papers. Every sentence of your answer is backed by an exact quote from one passage of one paper. If the passages do not answer the question, you say so.`;

const INSTRUCTIONS = `If the passages answer the question, set answered to true and answer in 1 to 6 sentences. If they do not, set answered to false and give no sentences. Never use knowledge that is not in the passages.

For every sentence give:
- sentence: your sentence, in plain words. It says only what its quote says, and it is about one paper.
- workId: the number after "work" in the heading of the passage (just the number)
- passage: the id of the passage it comes from, such as P7
- quote: the exact words from that passage that show it, copied character for character (one sentence or less, at least a few words). Never paraphrase inside "quote".
Copy numbers exactly. A sentence about one paper must not use words from another paper.`;

// ---------- which text may be used ----------

/** Where files fetched from the network come from: only these need a recorded licence. A file the user attached or imported is their own copy. */
export const FETCHED_SOURCES = ["europepmc", "unpaywall", "arxiv"];
const isFetched = (source: string) => FETCHED_SOURCES.includes(source);
/** Whether a file's text may be quoted in full. */
export function quotable(file: { license: string; source: string }, licensed: "recorded" | "open" = "recorded"): boolean {
  if (!isFetched(file.source)) return true;
  return licensed === "open" ? isOpenLicense(file.license) : !!file.license;
}

const FETCHED_SQL = FETCHED_SOURCES.map((x) => `'${x}'`).join(",");
const allowedSql = (licensed: "recorded" | "open") =>
  licensed === "open" ? `(f.source IS NULL OR f.source NOT IN (${FETCHED_SQL}) OR f.license GLOB 'CC0*' OR f.license GLOB 'CC-BY*' OR f.license = 'public-domain')` : `(f.source IS NULL OR f.source NOT IN (${FETCHED_SQL}) OR (f.license IS NOT NULL AND f.license != ''))`;

function scopedWorks(lib: Library, scope: AskScope) {
  const any = scope.collection !== undefined || scope.tag || scope.works;
  const works = lib.listWorks({ ...(scope.collection !== undefined ? { collection: scope.collection } : {}), ...(scope.tag ? { tag: scope.tag } : {}), ...(scope.works ? { ids: scope.works } : {}) });
  return { works, restricted: !!any };
}

function coverageOf(lib: Library, workIds: number[], licensed: "recorded" | "open", shown: { chunks: number; abstracts: number }, abstractOf: Map<number, boolean>): AskCoverage {
  const none = { worksInScope: workIds.length, worksFullText: 0, worksAbstractOnly: 0, worksWithoutText: 0, chunksSearched: 0, chunksLeftOut: 0, chunksShown: shown.chunks, abstractsShown: shown.abstracts };
  if (!workIds.length) return { ...none, basis: "nothing", summary: "There are no works in this scope." };
  const marks = workIds.map(() => "?").join(",");
  const rows = lib.db.prepare(`SELECT c.work_id AS work, ${allowedSql(licensed)} AS ok, COUNT(*) AS n FROM chunks c JOIN files f ON f.id = c.file_id WHERE c.work_id IN (${marks}) GROUP BY c.work_id, ok`).all(...workIds) as { work: number; ok: number; n: number }[];
  const full = new Set(rows.filter((r) => r.ok).map((r) => r.work));
  const chunksSearched = rows.filter((r) => r.ok).reduce((s, r) => s + r.n, 0);
  const chunksLeftOut = rows.filter((r) => !r.ok).reduce((s, r) => s + r.n, 0);
  const rest = workIds.filter((id) => !full.has(id));
  const abstractOnly = rest.filter((id) => abstractOf.get(id)).length;
  const base = { ...none, worksFullText: full.size, worksAbstractOnly: abstractOnly, worksWithoutText: rest.length - abstractOnly, chunksSearched, chunksLeftOut };
  const parts = [`${workIds.length} work${workIds.length === 1 ? "" : "s"} in scope`];
  if (full.size) parts.push(`${full.size} with full text that may be quoted (${chunksSearched} passage${chunksSearched === 1 ? "" : "s"} of text searched)`);
  if (abstractOnly) parts.push(`${abstractOnly} answered from the abstract only${chunksLeftOut ? " (some have a file without a recorded licence, which is not quoted)" : ""}`);
  if (base.worksWithoutText) parts.push(`${base.worksWithoutText} with no text at all`);
  const basis = full.size && abstractOnly ? "full text and abstract" : full.size ? "full text" : abstractOnly ? "abstract" : "nothing";
  return { ...base, basis, summary: `${parts.join("; ")}.` };
}

/** The abstracts of the works in scope that best match the question, as passages "P1" (title) and "P2" (abstract), like the grounding service reads them. */
function abstractHits(works: { id: number; title: string; abstract: string }[], question: string, skip: Set<number>, n: number) {
  const pool = works.filter((w) => w.abstract && !skip.has(w.id));
  if (!pool.length) return [];
  const doc = { name: "abstracts", title: "abstracts", passages: pool.map((w) => ({ id: `W${w.id}`, section: "Abstract", page: 0, text: `${w.title}. ${w.abstract}` })) };
  const best = relevantPassages(doc, question, n);
  const byId = new Map(pool.map((w) => [`W${w.id}`, w]));
  return best.map((p) => byId.get(p.id)!);
}

const abstractListing = (works: { id: number; title: string; abstract: string }[]) => works.map((w) => `[work ${w.id}] ${w.title} (Abstract)\n[P2] ${w.abstract}`).join("\n\n");

const historyText = (history: HistoryTurn[]) => (history.length ? `Earlier in this conversation:\n${history.map((t) => `Question: ${t.question}\nAnswer: ${t.answer}`).join("\n\n")}\n\nUse the earlier turns only to understand the new question. Your new sentences must still be backed by quotes from the passages below.\n\n` : "");

// ---------- the question ----------

/**
 * Answers a question from the library. Every sentence of the answer resolves to a quote stored in the work it
 * cites; the rest is dropped with a reason. See the top of the file.
 */
export async function askLibrary(lib: Library, question: string, opts: AskOptions): Promise<LibraryAnswer> {
  const q = question.trim();
  if (!q) throw new Error("Type a question.");
  const say = opts.say ?? (() => {});
  const licensed = opts.licensed ?? "recorded";
  const scope = opts.scope ?? {};
  const { works, restricted } = scopedWorks(lib, scope);
  const workIds = works.map((w) => w.id);
  const history = opts.history ?? [];
  const model = `${opts.model.provider}:${opts.model.model}`;
  const abstractOf = new Map(works.map((w) => [w.id, !!w.abstract]));
  const base = { question: q, sentences: [], citations: [], dropped: [], notes: [] as string[], model, asked: new Date().toISOString(), scope };
  const empty = (coverage: AskCoverage, notes: string[], closest: ClosestPassage[] = []): LibraryAnswer => ({ ...base, found: false, answer: NO_ANSWER, closest, coverage, notes, runId: "" });

  if (!workIds.length) return empty(coverageOf(lib, [], licensed, { chunks: 0, abstracts: 0 }, abstractOf), [restricted ? "No work of the library is in this scope." : "The library has no works yet. Import some papers first."]);

  // What to look in: the best chunks of quotable full text, and the best abstracts of the works that have none.
  say("Searching your library");
  const wanted = opts.limit ?? 8;
  // The previous question is part of the search, so that a short follow-up such as "and in adults?" finds its topic.
  const query = history.length ? `${history.at(-1)!.question} ${q}` : q;
  const multi = multiPaperWorks(lib, works, q);
  const search = (ids?: number[]) => lib.search(query, { limit: Math.max(wanted * 6, 40), ...(ids ? { workIds: ids } : {}) })
    .filter((h) => quotable(h, licensed)).slice(0, wanted);
  const globalHits = multi ? [] : search(restricted ? workIds : undefined);
  const contexts = multi ? multi.map((work) => {
    const hits = search([work.id]);
    const abstracts = hits.length && work.abstract ? [work] : abstractHits([work], query, new Set(), 1);
    return { hits, abstracts, workId: work.id };
  }) : [{
    hits: globalHits,
    abstracts: abstractHits(works, query, new Set(globalHits.map((h) => h.workId)), Math.max(2, Math.ceil(wanted / 2))),
    workId: undefined,
  }];
  const hits: ChunkHit[] = contexts.flatMap((c) => c.hits);
  const abstracts = contexts.flatMap((c) => c.abstracts);
  const coverage = coverageOf(lib, workIds, licensed, { chunks: hits.length, abstracts: abstracts.length }, abstractOf);
  const notes: string[] = [];
  if (coverage.chunksLeftOut) notes.push(`${coverage.chunksLeftOut} passage${coverage.chunksLeftOut === 1 ? "" : "s"} of text were not searched, because their file has no recorded licence and is not your own. Works whose only text is such a file are answered from their abstract.`);
  if (coverage.basis === "abstract") notes.push("This answer rests on abstracts only: no full text with a recorded licence was found for the works it draws on.");
  if (!hits.length && !abstracts.length) return empty(coverage, [...notes, "Nothing in your library mentions the words of your question."]);

  const closest = (): ClosestPassage[] => [
    ...hits.slice(0, 3).map((h) => closestOf(lib, h.workId, h.title, h.bestPassage, "full text")),
    ...abstracts.slice(0, Math.max(0, 3 - hits.length)).map((w) => closestOf(lib, w.id, w.title, { id: "P2", section: "Abstract", page: 0, text: w.abstract }, "abstract")),
  ];

  const prompts: string[] = [];
  const grounded: ReturnType<typeof checkOne>[] = [];
  const failed: unknown[] = [];
  let answered = false;
  let sentenceCount = 0;
  say(`Asking ${opts.model.provider} / ${opts.model.model}`);
  for (const ctx of contexts) {
    const passages = [chunkListing(ctx.hits), abstractListing(ctx.abstracts)].filter(Boolean).join("\n\n");
    if (!passages) continue;
    const perPaper = ctx.workId === undefined ? "" : "\n\nOnly one paper is shown. Answer the part of the question that this paper alone supports. If the question asks for a comparison or total, give only this paper’s finding or count, with its own quote. If the question names papers and this is a different paper, or it only reports another paper’s findings, say it does not answer.";
    const user = `${historyText(history)}Passages:\n${passages}\n\nQuestion: ${q}\n\n${INSTRUCTIONS}${perPaper}`;
    prompts.push(`${SYSTEM}\n\n${user}`);
    try {
      const reply = await structured(opts.model, ModelAnswer, { system: SYSTEM, user });
      if (!reply.answered) continue;
      answered = true;
      sentenceCount += reply.sentences.length;
      for (const claim of reply.sentences) grounded.push(checkOne(lib, claim, licensed, ctx.workId));
    } catch (error) {
      if (!multi) throw error;
      failed.push(error);
    }
  }

  say("Checking every sentence against its quote");
  const kept: AnswerDraft["sources"] = [];
  const dropped: AskDroppedSentence[] = [];
  for (const { g, drop } of grounded) {
    if (drop) dropped.push(drop);
    else if (g.passage && !kept.some((k) => flat(k.sentence) === flat(g.sentence) && (!multi || k.passage.workId === g.claim.workId))) {
      kept.push({ ...g, passage: g.passage });
    }
  }

  if (failed.length) {
    if (!kept.length) throw failed[0];
    notes.push(`The model could not read ${plural(failed.length, "paper")} in scope.`);
  }

  const combined = multi ? await combineAnswers(q, kept, opts.model) : undefined;
  if (combined?.prompt) prompts.push(combined.prompt);
  if (combined?.failed) notes.push("The model could not combine the results. The answer shows the checked findings from each paper.");
  const drafts = combined?.drafts ?? kept.map((g) => ({ text: g.sentence, sources: [g], flag: g.flag }));
  const log = recordRun(lib, {
    tool: "ask-library",
    provider: opts.model.provider,
    model: opts.model.model,
    temperature: opts.temperature ?? 0,
    prompt: prompts.join("\n\n-----\n\n"),
    query: q,
    chunks: hits.map((h) => h.chunkId),
    claims: grounded.map((g) => g.logged),
    extra: { scope, licensed, abstracts: abstracts.map((w) => w.id), thread: opts.threadId ?? null, answered, ...(multi ? { papers: multi.map((w) => w.id) } : {}) },
  });

  if (!drafts.length) {
    const why = !answered ? "The passages found do not answer the question." : `The model wrote ${plural(sentenceCount, "sentence")}, and none could be traced to a quote in the work it cited, so none is shown.`;
    return { ...base, found: false, answer: NO_ANSWER, dropped, closest: closest(), coverage, notes: [...notes, why, "The closest passages are listed below, so you can look for yourself."], runId: log.id };
  }

  const citations: AnswerCitation[] = [];
  const sentences: AnswerSentence[] = drafts.map(({ text, sources, flag }) => {
    const cites = [...new Set(sources.map(({ passage: p, quote }) => {
      const existing = citations.find((c) => c.workId === p.workId && c.fileId === p.fileId && c.passage === p.passage && flat(c.quote) === flat(quote));
      if (existing) return existing.n;
      const citation = citationOf(lib, citations.length + 1, p, quote);
      citations.push(citation);
      return citation.n;
    }))];
    return { text, cite: cites[0]!, ...(cites.length > 1 ? { cites } : {}), ...(flag ? { flag } : {}) };
  });
  if (dropped.length) notes.push(`${plural(dropped.length, "sentence")} from the model could not be traced to its quote and ${dropped.length === 1 ? "is" : "are"} not part of the answer.`);
  if (citations.some((c) => c.basis === "abstract") && coverage.basis !== "abstract") notes.push("Some citations rest on an abstract, not on full text.");
  return { ...base, found: true, answer: sentences.map((s) => `${s.text} ${(s.cites ?? [s.cite]).map((n) => `[${n}]`).join(" ")}${s.flag ? ` [${s.flag}]` : ""}`).join(" "), sentences, citations, dropped, closest: [], coverage, notes, runId: log.id };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function closestOf(lib: Library, workId: number, title: string, p: Passage, basis: "full text" | "abstract"): ClosestPassage {
  return { workId, title, citekey: lib.getWork(workId)?.citekey ?? "", section: p.section, page: p.page, passage: p.id, text: p.text, basis };
}

function citationOf(lib: Library, n: number, p: ResolvedPassage, quote: string): AnswerCitation {
  const w = lib.getWork(p.workId)!;
  return { n, workId: p.workId, title: w.title, citekey: w.citekey, authors: w.authors, year: w.year, fileId: p.fileId, fileName: p.fileName, passage: p.passage, section: p.section, page: p.page, quote, text: p.text, basis: p.fromAbstract ? "abstract" : "full text", source: p.source, fetchedAt: p.fetchedAt, license: p.license, licenseUrl: p.licenseUrl };
}

/**
 * Grounds one sentence, then applies the licence rule: a quote that is only in a file with no recorded licence
 * (and that is not the user's own) does not count. `logged` is what goes to the run log.
 */
function checkOne(lib: Library, claim: ClaimInput, licensed: "recorded" | "open", expectedWork?: number): { g: GroundedClaim; logged: GroundedClaim; drop?: AskDroppedSentence } {
  if (expectedWork !== undefined && expectedWork !== claim.workId) {
    const detail = "The sentence cites a different work from the paper shown.";
    const g: GroundedClaim = { claim, sentence: claim.sentence, quote: claim.quote, status: "dropped", reason: "wrong-work", detail };
    return { g, logged: g, drop: { ...claim, workTitle: lib.getWork(claim.workId)?.title ?? "", reason: "wrong-work", detail } };
  }
  let g = groundClaims(lib, [claim])[0]!;
  if (g.status === "kept" && !g.passage!.fromAbstract && !quotable(g.passage!, licensed)) {
    // The same words may also stand in a licensed file of the work: look there.
    const again = groundClaims(lib, [claim], { licensed: licensed === "open" ? "open" : true })[0]!;
    if (again.status === "kept") g = again;
    else {
      const detail = `The quote is only in a file of "${g.passage!.title}" that has no recorded licence, so it is not quoted in full. Add the licence, or attach your own copy, to use it.`;
      const dropped: GroundedClaim = { ...g, status: "dropped", reason: "quote-not-found", detail: `Left out (not licensed): ${detail}` };
      return { g, logged: dropped, drop: { sentence: g.sentence || claim.sentence, quote: g.quote, workId: claim.workId, workTitle: g.passage!.title, reason: "not-licensed", detail } };
    }
  }
  const x = g;
  if (x.status === "kept") return { g: x, logged: x };
  return {
    g: x,
    logged: x,
    drop: {
      sentence: x.sentence || claim.sentence,
      quote: x.quote,
      workId: claim.workId,
      workTitle: lib.getWork(claim.workId)?.title ?? "",
      reason: x.reason!,
      detail: x.detail,
      ...(x.foundIn ? { foundIn: { workId: x.foundIn.workId, title: x.foundIn.title, passage: x.foundIn.passage } } : {}),
    },
  };
}

/**
 * The answer as Markdown for a paper: each sentence followed by the citekey of its work, `[@key]`, which the
 * writer's reference list and the citation check understand. When nothing could be said, the plain sentence.
 */
export function answerMarkdown(a: LibraryAnswer): string {
  if (!a.found) return `${NO_ANSWER}\n`;
  const key = (n: number) => {
    const c = a.citations.find((citation) => citation.n === n);
    return c?.citekey || `work${c?.workId}`;
  };
  return `${a.sentences.map((s) => `${s.text}${s.flag ? ` [${s.flag}]` : ""} ${(s.cites ?? [s.cite]).map((n) => `[@${key(n)}]`).join(" ")}`).join(" ")}\n`;
}

/** The answer with its sources spelled out, for reading or saving: question, answer, then each citation with its quote. */
export function answerReport(a: LibraryAnswer): string {
  const out = [`**Question:** ${a.question}`, "", a.found ? a.answer : NO_ANSWER, ""];
  for (const c of a.citations) out.push(`${c.n}. ${c.authors.slice(0, 2).join(", ")}${c.authors.length > 2 ? " et al." : ""}${c.year ? ` (${c.year})` : ""}. ${c.title}. ${c.section}${c.page ? `, page ${c.page}` : ""} [${c.passage}]${c.basis === "abstract" ? " (abstract)" : ""}`, `   > "${c.quote}"`);
  if (a.dropped.length) {
    out.push("", "Left out, because they could not be traced:");
    for (const d of a.dropped) out.push(`- ${d.sentence} (${d.detail})`);
  }
  out.push("", `_${a.coverage.summary}${a.runId ? ` Run ${a.runId}.` : ""}_`);
  return `${out.join("\n")}\n`;
}

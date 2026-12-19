// Literature search: OpenAlex, arXiv, Semantic Scholar, PubMed, Europe PMC, and Unpaywall from a topic
// or from a paper's claims. Results are merged, grouped by theme, kept in a reading list, logged for
// PRISMA-S reporting, and added to a paper's refs.bib when the user chooses them.
// Only search words (and, if saved, the user's API keys or Unpaywall email) leave this computer.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type ChatModel, structured, resolveKey } from "./llm.ts";
import { normalizeDoi, squashTitle, type RequestOptions } from "./scholar.ts";
import { parseBib, lastName } from "./bib.ts";
import { appendLog, loadProject, paths, readState, writeState, type Project } from "./project.ts";
import { Ledger } from "./writer.ts";
import { getOpenAlexCitedBy, getOpenAlexReferences, getOpenAlexRelated, openAlexRef } from "./sources/openalex.ts";
import { openLibrary } from "./library/index.ts";
import { slug } from "./tables.ts";
import {
  Work,
  Citation,
  SOURCES as SOURCE_REGISTRY,
  getSourceInfo,
  OPENALEX,
  invertedAbstract,
  fromOpenAlex,
  searchOpenAlex,
  ARXIV,
  arxivSearchQuery,
  fromArxiv,
  searchArxiv,
  SEMANTIC_SCHOLAR_GRAPH,
  SEMANTIC_SCHOLAR_RECS,
  s2PaperId,
  s2PathId,
  fromSemanticScholar,
  searchSemanticScholar,
  getSemanticScholarPaper,
  getSemanticScholarCitations,
  getSemanticScholarReferences,
  recommendSemanticScholar,
  PUBMED,
  parsePubMedAbstracts,
  fromPubMed,
  searchPubMed,
  EUROPE_PMC,
  fromEuropePmc,
  searchEuropePmc,
  parseEuropePmcXml,
  fetchEuropePmcFullText,
  UNPAYWALL,
  lookupUnpaywall,
  enrichWithUnpaywall,
  mergeWorks,
  SEARCH_LOG_FILE,
  SearchRun,
  SearchLogEntry,
  searchLogPath,
  appendSearchLog,
  readSearchLog,
  renderSearchLog,
  type SourceInfo,
  type SourceId,
  type OaWork,
  type S2Paper,
  type PubMedArticleExtra,
  type EpmcResult,
  type FullTextSection,
  type FullTextPaper,
  type UnpaywallLocation,
  type UnpaywallLookup,
} from "./sources/index.ts";

export {
  Work,
  Citation,
  SOURCE_REGISTRY,
  getSourceInfo,
  OPENALEX,
  invertedAbstract,
  fromOpenAlex,
  searchOpenAlex,
  ARXIV,
  arxivSearchQuery,
  fromArxiv,
  searchArxiv,
  SEMANTIC_SCHOLAR_GRAPH,
  SEMANTIC_SCHOLAR_RECS,
  s2PaperId,
  s2PathId,
  fromSemanticScholar,
  searchSemanticScholar,
  getSemanticScholarPaper,
  getSemanticScholarCitations,
  getSemanticScholarReferences,
  recommendSemanticScholar,
  PUBMED,
  parsePubMedAbstracts,
  fromPubMed,
  searchPubMed,
  EUROPE_PMC,
  fromEuropePmc,
  searchEuropePmc,
  parseEuropePmcXml,
  fetchEuropePmcFullText,
  UNPAYWALL,
  lookupUnpaywall,
  enrichWithUnpaywall,
  mergeWorks,
  SEARCH_LOG_FILE,
  SearchRun,
  SearchLogEntry,
  searchLogPath,
  appendSearchLog,
  readSearchLog,
  renderSearchLog,
  type SourceInfo,
  type SourceId,
  type OaWork,
  type S2Paper,
  type PubMedArticleExtra,
  type EpmcResult,
  type FullTextSection,
  type FullTextPaper,
  type UnpaywallLocation,
  type UnpaywallLookup,
};

export { getOpenAlexCitedBy, getOpenAlexReferences, getOpenAlexRelated, openAlexRef };

export const SOURCES = ["openalex", "arxiv", "semanticscholar", "pubmed", "europepmc"] as const;
export type Source = (typeof SOURCES)[number];
// Semantic Scholar's keyless pool is shared by everyone and refuses most searches with HTTP 429, so it joins
// the defaults only when the user has saved their own free key; without one it can still be chosen by name.
export const defaultSources = (): Source[] => (resolveKey("SEMANTIC_SCHOLAR_API_KEY")?.trim() ? ["openalex", "arxiv", "semanticscholar"] : ["openalex", "arxiv"]);

const Theme = z.object({ name: z.string(), works: z.array(z.string()) });
export const Search = z.object({
  createdAt: z.string(),
  queries: z.array(z.object({ label: z.string(), words: z.string() })),
  sources: z.array(z.string()),
  works: z.array(Work),
  themes: z.array(Theme),
  /** "words in the results" or "provider:model". */
  groupedBy: z.string(),
  notes: z.array(z.string()),
  /** What each source returned for each query, and why a source failed. Searches saved before this was kept have none. */
  runs: z.array(SearchRun).default([]),
});
export type Search = z.infer<typeof Search>;

const STOP = new Set(
  "the a an and or of in on for to with without from by at as is are was were be been being have has had this that these those we our their its it into over under between among using use used based can may might not no than then also such more most less least new study studies paper approach method methods results result analysis effect effects model models data research toward towards via versus vs how what which when whether does do first look evidence specifically mostly early about rarely barely studied context likely comes come primarily mainly partly focuses focus existing provides provide shows show suggests suggest because rather than found finding findings however therefore attributed associated important key".split(" "),
);
const words = (s: string) => (s.toLowerCase().match(/[\p{L}][\p{L}\d-]{2,}/gu) ?? []).filter((w) => !STOP.has(w));

/** Search words from a sentence: its content words, in order, at most eight. */
export function queryFrom(statement: string): string {
  const seen = new Set<string>();
  return words(statement.replace(/\{\{[^{}]*\}\}|\[@?[^\]]*\]/g, " "))
    .filter((w) => !seen.has(w) && seen.add(w))
    .slice(0, 8)
    .join(" ");
}

/** The claims of a paper worth searching for: what it says is known, what it contributes, and what it concludes. */
export function claimQueries(p: Project): { label: string; words: string }[] {
  const ledger = readState(paths(p.dir).ledger, Ledger);
  const claims = (ledger?.claims ?? []).filter((c) => c.type === "background" || c.type === "contribution" || c.type === "interpretation");
  // Claims that still lack a source come first: they are why one searches.
  claims.sort((a, b) => a.citations.length - b.citations.length);
  const out = claims.map((c) => ({ label: c.id, words: queryFrom(`${c.text}`) })).filter((q) => q.words.split(" ").length >= 2);
  if (!out.length) out.push({ label: "title", words: queryFrom(p.config.title) });
  return out.slice(0, 6);
}

/**
 * Repositories sometimes hold dozens of near-identical, never-cited records from one author that crowd out
 * everything else. Two of them are kept, and the rest are reported rather than silently lost.
 */
export function foldFloods(works: Work[]): { works: Work[]; folded: { author: string; count: number }[] } {
  const bulk = new Map<string, Work[]>();
  for (const w of works) if (w.citations === 0 && w.authors.length) bulk.set(w.authors.join("; "), [...(bulk.get(w.authors.join("; ")) ?? []), w]);
  const drop = new Set<string>();
  const folded: { author: string; count: number }[] = [];
  for (const [author, group] of bulk) {
    if (group.length < 5) continue;
    for (const w of group.slice(2)) drop.add(w.id);
    folded.push({ author, count: group.length - 2 });
  }
  return { works: works.filter((w) => !drop.has(w.id)), folded };
}

// ---------- themes ----------

/** Groups results by the topic OpenAlex gives them, or failing that by the words their titles share. */
export function themesByWords(works: Work[], searched: string[] = []): { name: string; works: string[] }[] {
  const left = new Set(works.map((w) => w.id));
  const themes: { name: string; works: string[] }[] = [];
  const byTopic = new Map<string, Work[]>();
  for (const w of works) if (w.topic && !/^[a-z]+\.[A-Z]{2}$/.test(w.topic)) byTopic.set(w.topic, [...(byTopic.get(w.topic) ?? []), w]);
  for (const [name, group] of [...byTopic].sort((a, b) => b[1].length - a[1].length)) {
    if (group.length < 2) continue;
    themes.push({ name, works: group.map((w) => w.id) });
    for (const w of group) left.delete(w.id);
  }
  // Shared title words only group results that came without topics (e.g. from arXiv alone). Words every
  // result shares (the search words) tell them apart badly.
  const common = new Set(searched.flatMap((q) => words(q)));
  while (!themes.length) {
    const rest = works.filter((w) => left.has(w.id));
    const count = new Map<string, Work[]>();
    for (const w of rest) for (const word of new Set(words(w.title))) if (!common.has(word) && word.length > 4) count.set(word, [...(count.get(word) ?? []), w]);
    const picked: [string, Work[]][] = [];
    for (;;) {
      const best = [...count].map(([word, g]) => [word, g.filter((w) => left.has(w.id))] as [string, Work[]]).filter(([, g]) => g.length >= 2).sort((a, b) => b[1].length - a[1].length || b[0].length - a[0].length)[0];
      if (!best || picked.length >= 6) break;
      picked.push(best);
      for (const w of best[1]) left.delete(w.id);
    }
    for (const [word, g] of picked) themes.push({ name: `About “${word}”`, works: g.map((w) => w.id) });
    break;
  }
  if (left.size) themes.push({ name: themes.length ? "Other" : "Results", works: [...left] });
  return themes;
}

const ModelThemes = z.object({ themes: z.array(z.object({ name: z.string(), works: z.array(z.string()) })) });

/** Asks a model to name themes; works it leaves out or invents are handled here. */
export async function themesByModel(works: Work[], model: ChatModel): Promise<{ name: string; works: string[] }[]> {
  const ids = new Map(works.map((w, i) => [`W${i + 1}`, w.id]));
  const reply = await structured(model, ModelThemes, {
    system: "You organise search results for a researcher. You only group the listed works; you never add works.",
    user: `Group these works into 3 to 7 themes by what they study. Give each theme a short, specific name. Use each id once.

${works.map((w, i) => `W${i + 1}: ${w.title} (${w.year})${w.abstract ? ` — ${w.abstract.slice(0, 200)}` : ""}`).join("\n")}`,
  });
  const used = new Set<string>();
  const themes = reply.themes
    .map((t) => ({ name: t.name.trim(), works: t.works.map((x) => ids.get(x.trim().toUpperCase())).filter((x): x is string => !!x && !used.has(x) && !!used.add(x)) }))
    .filter((t) => t.name && t.works.length);
  const rest = works.map((w) => w.id).filter((id) => !used.has(id));
  if (rest.length) themes.push({ name: "Other", works: rest });
  return themes;
}

type SearchAdapter = (query: string, label: string, limit: number, opts: RequestOptions) => Promise<Work[]>;

const ADAPTERS: Record<Source, SearchAdapter> = {
  openalex: searchOpenAlex,
  arxiv: searchArxiv,
  semanticscholar: searchSemanticScholar,
  pubmed: searchPubMed,
  europepmc: searchEuropePmc,
};

export interface SearchOptions extends RequestOptions {
  topic?: string;
  /** A paper project to search for (its claims), and to log the requests in. */
  project?: string;
  /** Folder where search-log.jsonl should be written (defaults to `project` when set). Searches without a folder are not logged. */
  folder?: string;
  fromClaims?: boolean;
  sources?: Source[];
  /** Results per query and source. */
  limit?: number;
  /** Extra filter metadata recorded in search-log.jsonl. */
  filters?: Record<string, string | number | boolean>;
  /** Enrich DOI results with Unpaywall open-access locations when UNPAYWALL_EMAIL is set. */
  unpaywall?: boolean;
  model?: ChatModel;
  say?: (s: string) => void;
}

export async function searchLiterature(opts: SearchOptions): Promise<Search> {
  const say = opts.say ?? (() => {});
  const project = opts.project ? loadProject(opts.project) : undefined;
  const queries = opts.fromClaims && project ? claimQueries(project) : [{ label: "topic", words: (opts.topic ?? "").trim() }];
  if (!queries[0]?.words) throw new Error(opts.fromClaims ? "No claims to search for yet: write the paper's claims first, or search a topic." : "Type what you want to search for.");
  const sources = opts.sources?.length ? opts.sources : defaultSources();
  const limit = Math.min(50, opts.limit ?? (queries.length > 1 ? 8 : 20));
  const found: Work[] = [];
  const notes: string[] = [];
  const failed = new Set<string>();
  const runs: SearchRun[] = [];
  for (const q of queries) {
    for (const source of sources) {
      if (failed.has(source)) continue;
      const meta = getSourceInfo(source);
      const label = meta?.name ?? source;
      const adapter = ADAPTERS[source];
      if (!adapter) {
        failed.add(source);
        notes.push(`${label}: unknown search source "${source}".`);
        continue;
      }
      say(`Searching ${label} for “${q.words}”`);
      const exactQuery = source === "arxiv" ? arxivSearchQuery(q.words) : q.words;
      try {
        const hits = await adapter(q.words, q.label, limit, opts);
        found.push(...hits);
        runs.push({ source, label: q.label, query: exactQuery, count: hits.length });
      } catch (e) {
        failed.add(source);
        const message = (e as Error).message;
        notes.push(`${label}: ${message}`);
        runs.push({ source, label: q.label, query: exactQuery, count: 0, error: message });
      }
    }
  }
  if (project) {
    appendLog(project.dir, {
      action: "literature search",
      provider: sources.join(", "),
      model: sources.map((s) => getSourceInfo(s)?.host ?? s).join(", "),
      remote: true,
      inputChars: queries.reduce((n, q) => n + q.words.length, 0),
      outputChars: 0,
      detail: queries.map((q) => q.words).join("; "),
      kind: "lookup",
    });
  }
  const { works: mergedWorks, folded } = foldFloods(mergeWorks(found));
  let works = mergedWorks;
  if (opts.unpaywall && works.length) {
    const enriched = await enrichWithUnpaywall(works, opts);
    works = enriched.works;
    if (enriched.note) notes.push(enriched.note);
  }
  for (const f of folded) notes.push(`${f.count} more never-cited records by ${f.author} were left out; two of them are listed.`);

  const logFolder = opts.folder ?? project?.dir;
  if (logFolder) {
    appendSearchLog(logFolder, {
      time: new Date().toISOString(),
      source: sources.join(", "),
      query: queries.map((q) => q.words).join("; "),
      filters: { limit, ...(opts.fromClaims ? { fromClaims: true } : {}), ...(opts.filters ?? {}) },
      resultCount: found.length,
      afterMerge: works.length,
      runs,
    });
  }

  if (!works.length && failed.size === sources.length) throw new Error(notes.join(" "));
  let themes = themesByWords(works, queries.map((q) => q.words));
  let groupedBy = "words in the results";
  if (opts.model && works.length > 4) {
    say(`Grouping by theme with ${opts.model.provider} / ${opts.model.model}`);
    try {
      themes = await themesByModel(works.slice(0, 60), opts.model);
      const grouped = new Set(themes.flatMap((t) => t.works));
      const rest = works.filter((w) => !grouped.has(w.id)).map((w) => w.id);
      if (rest.length) themes.push({ name: "Not grouped", works: rest });
      groupedBy = `${opts.model.provider}:${opts.model.model}`;
    } catch (e) {
      notes.push(`The model could not group the results (${(e as Error).message.slice(0, 160)}); they are grouped by their words.`);
    }
  }
  return { createdAt: new Date().toISOString(), queries, sources, works, themes, groupedBy, notes, runs };
}

// ---------- reading list and refs.bib ----------

export const ReadingList = z.object({ items: z.array(z.object({ work: Work, added: z.string(), note: z.string(), read: z.boolean() })) });
export type ReadingList = z.infer<typeof ReadingList>;

/** The reading list of a workspace (or of one paper's folder). */
export const readingFile = (folder: string) => join(folder, "reading-list.json");
export const readReadingList = (folder: string): ReadingList => readState(readingFile(folder), ReadingList) ?? { items: [] };

export function addToReadingList(folder: string, works: Work[]): number {
  const list = readReadingList(folder);
  let added = 0;
  for (const work of works) {
    if (list.items.some((i) => i.work.id === work.id)) continue;
    list.items.push({ work, added: new Date().toISOString(), note: "", read: false });
    added++;
  }
  writeState(readingFile(folder), list);
  return added;
}

export function updateReadingItem(folder: string, id: string, patch: { note?: string; read?: boolean; remove?: boolean }) {
  const list = readReadingList(folder);
  const i = list.items.findIndex((x) => x.work.id === id);
  if (i < 0) throw new Error("That work is not on the reading list.");
  if (patch.remove) list.items.splice(i, 1);
  else Object.assign(list.items[i]!, { note: patch.note ?? list.items[i]!.note, read: patch.read ?? list.items[i]!.read });
  writeState(readingFile(folder), list);
}

const escape = (s: string) => s.replace(/[{}]/g, "").replace(/\\/g, "").replace(/([&%#_$])/g, "\\$1").replace(/\s+/g, " ").trim();
const familyFirst = (name: string) => {
  if (name.includes(",")) return name;
  const family = lastName(name);
  const given = name.replace(family, "").trim();
  return given ? `${family}, ${given}` : family;
};

export function toBibtex(w: Work, key: string): string {
  const preprint = w.type === "preprint" || (!!w.arxiv && !w.venue);
  const type = preprint ? "misc" : /proceedings|conference|symposium|workshop/i.test(w.venue) ? "inproceedings" : /book/.test(w.type) && !/chapter/.test(w.type) ? "book" : "article";
  const venueField = type === "inproceedings" ? "booktitle" : type === "book" ? "publisher" : "journal";
  const fields: [string, string][] = [
    ["author", w.authors.map((a) => escape(familyFirst(a))).join(" and ")],
    ["title", escape(w.title)],
    ["year", w.year],
    [preprint ? "howpublished" : venueField, preprint ? (w.arxiv ? `arXiv preprint arXiv:${w.arxiv}` : escape(w.venue)) : escape(w.venue)],
    ["eprint", w.arxiv],
    ["archiveprefix", w.arxiv ? "arXiv" : ""],
    ["doi", w.doi],
    ["url", w.doi ? "" : w.url],
  ];
  return `@${type}{${key},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

export function citeKey(w: Work, taken: Set<string>): string {
  const author = slug(lastName(w.authors[0] ?? "anon")).replace(/_/g, "") || "anon";
  const word = slug(w.title.split(/\s+/).find((x) => x.length > 3 && !STOP.has(x.toLowerCase())) ?? "work").replace(/_/g, "");
  const base = `${author}${w.year}${word}`;
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}${n}`;
  return key;
}

/** Appends chosen works to the project's refs.bib. Works already there (by DOI or title) are skipped. */
export function addToBib(dir: string, works: Work[]): { added: { key: string; title: string }[]; skipped: { key: string; title: string }[] } {
  loadProject(dir);
  const file = paths(dir).bib;
  let text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const entries = parseBib(text);
  const keys = new Set(entries.map((e) => e.key));
  const added: { key: string; title: string }[] = [];
  const skipped: { key: string; title: string }[] = [];
  for (const w of works) {
    const same = entries.find((e) => (w.doi && e.doi && normalizeDoi(e.doi) === w.doi) || squashTitle(e.title) === squashTitle(w.title));
    if (same) {
      skipped.push({ key: same.key, title: w.title });
      continue;
    }
    const key = citeKey(w, keys);
    keys.add(key);
    const bib = toBibtex(w, key);
    text = `${text.replace(/\s*$/, "")}${text.trim() ? "\n\n" : ""}${bib}\n`;
    entries.push(...parseBib(bib));
    added.push({ key, title: w.title });
  }
  if (added.length) writeFileSync(file, text, "utf8");
  return { added, skipped };
}

// ---------- coverage of a search ----------

export interface Coverage {
  /** The day the databases were searched (UTC, YYYY-MM-DD). */
  date: string;
  sources: { id: string; name: string; count: number | null; error?: string }[];
  /** One plain sentence for the screen and the command: what was searched, when, and what it cannot say. */
  line: string;
}

/** Which databases a search covered, when, how many results each gave and which failed. */
export function searchCoverage(search: Pick<Search, "createdAt" | "sources" | "runs">): Coverage {
  const date = search.createdAt.slice(0, 10);
  const sources = search.sources.map((id) => {
    const runs = search.runs.filter((r) => r.source === id);
    const error = runs.find((r) => r.error)?.error;
    return { id, name: getSourceInfo(id)?.name ?? id, count: runs.length ? runs.reduce((n, r) => n + r.count, 0) : null, ...(error ? { error } : {}) };
  });
  const part = (s: Coverage["sources"][number]) => (s.error ? `${s.name} failed (${s.error.replace(/\.$/, "")})` : s.count === null ? s.name : `${s.name} ${s.count}`);
  return {
    date,
    sources,
    line: `Searched on ${date}: ${sources.map(part).join(", ")}. Titles and abstracts only, not full text. A paper that is not here is not in the databases searched on ${date}, which is not the same as not in the literature.`,
  };
}

// ---------- related papers and snowballing ----------

export const RELATED_KINDS = ["references", "citations", "related"] as const;
export type RelatedKind = (typeof RELATED_KINDS)[number];
const WhyKind = z.enum(["references", "citations", "related", "recommended"]);

const RelatedItem = z.object({
  work: Work,
  /** Why it appeared: one entry per paper it is linked to. `text` is the plain sentence ("cited by …"). */
  why: z.array(z.object({ kind: WhyKind, seed: z.string(), seedTitle: z.string(), text: z.string() })),
  /** The papers it is linked to by references or citations: the snowball rank. */
  seedCount: z.number(),
  /** Sentences of the citing paper around the citation (Semantic Scholar, with the user's key). */
  contexts: z.array(z.string()),
  intents: z.array(z.string()),
  influential: z.boolean(),
});
export const RelatedResult = z.object({
  createdAt: z.string(),
  seeds: z.array(z.object({ id: z.string(), title: z.string() })),
  kinds: z.array(WhyKind),
  items: z.array(RelatedItem),
  sources: z.array(z.string()),
  notes: z.array(z.string()),
  runs: z.array(SearchRun),
});
export type RelatedResult = z.infer<typeof RelatedResult>;
export type RelatedItem = z.infer<typeof RelatedItem>;

const shortTitle = (t: string) => (t.length > 90 ? `${t.slice(0, 87).trimEnd()}…` : t);
const whyText = (kind: z.infer<typeof WhyKind>, title: string) => {
  const t = `“${shortTitle(title)}”`;
  return kind === "references" ? `cited by ${t}` : kind === "citations" ? `cites ${t}` : kind === "related" ? `related to ${t}` : `recommended by Semantic Scholar for ${t}`;
};

/** The id Semantic Scholar knows a paper by, or "" when it has no DOI, arXiv id, PMID or PMCID of its own. */
const s2IdOf = (w: Work) => (w.s2 ? `s2:${w.s2}` : w.doi ? `doi:${w.doi}` : w.arxiv ? `arxiv:${w.arxiv}` : w.pmid ? `pmid:${w.pmid}` : w.pmcid ? `pmcid:${w.pmcid}` : "");
const TOKEN = "|";
const sameWork = (a: Work, b: Work) => a.id === b.id || (!!a.s2 && a.s2 === b.s2) || (!!a.doi && a.doi === b.doi) || (!!squashTitle(a.title) && squashTitle(a.title) === squashTitle(b.title));

export interface RelatedOptions extends RequestOptions {
  /** Default: references, citations and related works. */
  kinds?: RelatedKind[];
  /** Per paper and kind (default 40, at most 200). */
  limit?: number;
  /** Add Semantic Scholar's recommendations, citations and references with their contexts. Only with the user's own key unless asked for. */
  semanticScholar?: boolean;
  /** Folder of search-log.jsonl: the lookup is written there for the methods section. */
  folder?: string;
  say?: (s: string) => void;
}

/**
 * The works linked to each of the given papers, merged into one list. OpenAlex supplies references, cited-by and
 * related works; with `semanticScholar` it adds its recommendations and its citations with their contexts, labelled
 * as its own. Each result says why it appeared and how many of the papers point to it.
 */
export async function findRelated(seeds: Work[], opts: RelatedOptions = {}): Promise<RelatedResult> {
  if (!seeds.length) throw new Error("Choose a paper first.");
  const say = opts.say ?? (() => {});
  const kinds = opts.kinds?.length ? opts.kinds : [...RELATED_KINDS];
  const limit = Math.min(200, Math.max(1, opts.limit ?? 40));
  const found: Work[] = [];
  const edges: { work: Work; contexts: string[]; intents: string[]; influential: boolean }[] = [];
  const notes: string[] = [];
  const runs: SearchRun[] = [];
  const sources = new Set<string>(["openalex"]);
  const tag = (works: Work[], kind: z.infer<typeof WhyKind>, seed: Work) => works.map((w) => ({ ...w, foundBy: [`${kind}${TOKEN}${seed.id}`] }));
  const names = new Map(seeds.map((s) => [s.id, s.title]));

  for (const seed of seeds) {
    const which = (kind: string) => `${kind} of ${seed.id}`;
    for (const kind of kinds) {
      say(`${kind === "references" ? "Reading the references of" : kind === "citations" ? "Finding the papers that cite" : "Finding papers related to"} “${shortTitle(seed.title)}”`);
      const fetchOa = kind === "references" ? getOpenAlexReferences : kind === "citations" ? getOpenAlexCitedBy : getOpenAlexRelated;
      try {
        const works = await fetchOa(seed, { ...opts, limit, onCut: (shown, total) => notes.push(`Showing ${shown} of ${total} ${kind === "citations" ? "citing papers" : kind === "references" ? "references" : "related works"} of “${shortTitle(seed.title)}”${kind === "citations" ? ", the most cited first" : ", in the order OpenAlex lists them"}.`) });
        found.push(...tag(works, kind, seed));
        runs.push({ source: "openalex", label: kind, query: which(kind), count: works.length });
      } catch (e) {
        const message = (e as Error).message;
        notes.push(`OpenAlex, ${kind} of “${shortTitle(seed.title)}”: ${message}`);
        runs.push({ source: "openalex", label: kind, query: which(kind), count: 0, error: message });
      }
    }
    if (!opts.semanticScholar) continue;
    const s2 = s2IdOf(seed);
    if (!s2) {
      notes.push(`Semantic Scholar was skipped for “${shortTitle(seed.title)}”: it has no DOI, arXiv id or PubMed id to look up.`);
      continue;
    }
    sources.add("semanticscholar");
    const s2Calls: { kind: z.infer<typeof WhyKind>; call: () => Promise<{ work: Work; contexts?: string[]; intents?: string[]; isInfluential?: boolean }[]> }[] = [];
    if (kinds.includes("citations")) s2Calls.push({ kind: "citations", call: () => getSemanticScholarCitations(s2, { ...opts, limit }) });
    if (kinds.includes("references")) s2Calls.push({ kind: "references", call: () => getSemanticScholarReferences(s2, { ...opts, limit }) });
    if (kinds.includes("related")) s2Calls.push({ kind: "recommended", call: async () => (await recommendSemanticScholar([s2], { ...opts, limit })).map((work) => ({ work })) });
    for (const { kind, call } of s2Calls) {
      say(`Asking Semantic Scholar (${kind === "recommended" ? "recommendations" : kind}) for “${shortTitle(seed.title)}”`);
      try {
        const hits = await call();
        found.push(...tag(hits.map((h) => h.work), kind, seed));
        for (const h of hits) if (h.contexts?.length || h.isInfluential) edges.push({ work: h.work, contexts: h.contexts ?? [], intents: h.intents ?? [], influential: !!h.isInfluential });
        runs.push({ source: "semanticscholar", label: kind, query: which(kind), count: hits.length });
      } catch (e) {
        const message = (e as Error).message;
        notes.push(`Semantic Scholar, ${kind} of “${shortTitle(seed.title)}”: ${message}`);
        runs.push({ source: "semanticscholar", label: kind, query: which(kind), count: 0, error: message });
      }
    }
  }

  // The papers you started from are not results; a paper that points to another seed still counts for that one.
  const marked = seeds.map((s) => ({ ...s, foundBy: ["__seed"] }));
  const merged = mergeWorks([...marked, ...found]).filter((w) => !w.foundBy.includes("__seed"));
  const items: RelatedItem[] = merged.map((w) => {
    const why = w.foundBy.flatMap((token) => {
      const at = token.indexOf(TOKEN);
      const kind = WhyKind.safeParse(token.slice(0, at));
      if (at < 0 || !kind.success) return [];
      const seed = token.slice(at + 1);
      const seedTitle = names.get(seed) ?? seed;
      return [{ kind: kind.data, seed, seedTitle, text: whyText(kind.data, seedTitle) }];
    });
    const mine = edges.filter((e) => sameWork(e.work, w));
    return {
      work: { ...w, foundBy: [] },
      why,
      seedCount: new Set(why.filter((x) => x.kind === "references" || x.kind === "citations").map((x) => x.seed)).size,
      contexts: [...new Set(mine.flatMap((e) => e.contexts))].slice(0, 5),
      intents: [...new Set(mine.flatMap((e) => e.intents))],
      influential: mine.some((e) => e.influential),
    };
  });
  items.sort((a, b) => b.seedCount - a.seedCount || b.why.length - a.why.length || b.work.citations - a.work.citations);

  if (opts.folder) {
    appendSearchLog(opts.folder, {
      time: new Date().toISOString(),
      source: [...sources].join(", "),
      query: seeds.map((s) => s.id).join("; "),
      filters: { related: kinds.join(","), papers: seeds.length, limit, ...(opts.semanticScholar ? { semanticScholar: true } : {}) },
      resultCount: found.length,
      afterMerge: items.length,
      runs,
    });
  }
  if (!items.length && runs.length && runs.every((r) => r.error)) throw new Error(notes.join(" "));
  return { createdAt: new Date().toISOString(), seeds: seeds.map((s) => ({ id: s.id, title: s.title })), kinds: [...kinds, ...(sources.has("semanticscholar") && kinds.includes("related") ? (["recommended"] as const) : [])], items, sources: [...sources], notes, runs };
}

/**
 * Snowballing: the references and citations of several kept papers at once. The papers that most of them point to
 * come first (ties: more cited first), so a paper that five of your papers cite is on top.
 */
export const snowball = (seeds: Work[], opts: Omit<RelatedOptions, "kinds"> = {}) => findRelated(seeds, { limit: 100, ...opts, kinds: ["references", "citations"] });

// ---------- add to the library ----------

export interface LibraryAdd {
  added: number;
  /** Matched a work already there and taught it something new. */
  merged: number;
  /** Matched a work already there and had nothing new. */
  unchanged: number;
  /** Matched a work that had been removed, which is back. */
  restored: number;
  /** merged + unchanged + restored: the works that were already in the library. */
  alreadyThere: number;
  items: { id: number; title: string; status: "added" | "merged" | "unchanged" | "restored" }[];
}

/** The database a work came from: its first source that is a search database (Unpaywall only adds a link). */
const sourceOf = (w: Work) => w.sources.find((s) => s !== "unpaywall") ?? "search";

/** Puts works from a search into the workspace's library. `source` is the database each came from; `fetchedAt` says when. */
export function addWorksToLibrary(workspace: string, works: Work[], opts: { fetchedAt?: string } = {}): LibraryAdd {
  const fetchedAt = opts.fetchedAt ?? new Date().toISOString();
  const out: LibraryAdd = { added: 0, merged: 0, unchanged: 0, restored: 0, alreadyThere: 0, items: [] };
  const library = openLibrary(workspace);
  try {
    for (const w of works) {
      const source = sourceOf(w);
      const r = library.addWork(
        {
          title: w.title, authors: w.authors, year: w.year, venue: w.venue, doi: w.doi, arxiv: w.arxiv, pmid: w.pmid, pmcid: w.pmcid, s2: w.s2,
          url: w.url, abstract: w.abstract, type: w.type, citations: w.citations >= 0 ? w.citations : undefined, topic: w.topic, fieldsOfStudy: w.fieldsOfStudy,
          oaUrl: w.oaUrl, oaLicence: w.oaLicence, retracted: w.retracted, openAccess: w.openAccess, sources: w.sources, foundBy: w.foundBy, source, fetchedAt,
        },
        { source },
      );
      out[r.status]++;
      out.items.push({ id: r.id, title: w.title, status: r.status });
    }
  } finally {
    library.close();
  }
  out.alreadyThere = out.merged + out.unchanged + out.restored;
  return out;
}

/** "3 added, 2 were already in the library (1 with new details)." */
export function libraryAddSummary(r: LibraryAdd): string {
  const there = r.alreadyThere ? `${r.alreadyThere} ${r.alreadyThere === 1 ? "was" : "were"} already in the library${r.merged ? ` and ${r.merged === r.alreadyThere ? "gained details" : `${r.merged} gained details`}` : ""}` : "";
  return [`${r.added} added`, there].filter(Boolean).join("; ") + ".";
}

/** A paper named only by an identifier (DOI, arXiv id, PMID, PMCID, OpenAlex id), as a starting point for `findRelated`. */
export function seedFromId(raw: string): Work {
  const ref = openAlexRef(raw);
  if (!ref) throw new Error("Give a DOI, arXiv id, PMID, PMCID or OpenAlex id, for example doi:10.1000/xyz.");
  const doi = ref.startsWith("doi:") ? ref.slice(4) : "";
  const arxiv = /^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1] ?? "";
  const id = /^W\d+$/.test(ref) ? `openalex:${ref}` : ref;
  return { id, title: raw.trim(), authors: [], year: "", venue: "", doi: arxiv ? "" : doi, arxiv, url: "", abstract: "", citations: -1, type: "", topic: "", retracted: false, openAccess: "", sources: [], foundBy: [], ...(ref.startsWith("pmid:") ? { pmid: ref.slice(5) } : {}), ...(ref.startsWith("pmcid:") ? { pmcid: ref.slice(6) } : {}) };
}

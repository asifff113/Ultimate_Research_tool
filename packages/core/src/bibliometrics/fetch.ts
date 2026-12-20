// Fetching from OpenAlex (CC0 data) and the cache. What is sent: DOIs, PMIDs, PMCIDs or OpenAlex ids of the papers
// to read, or the words of a search, nothing else, through scholar.ts (polite, retried, plain client name). Every
// record is cached on disk with the time it was fetched; opening an analysis again makes no request.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveKey } from "../llm.ts";
import { libraryPaths } from "../library/db.ts";
import type { Library, WorkFilter } from "../library/index.ts";
import { getJson, normalizeDoi, normalizePmcid, normalizePmid, paceHost, type RequestOptions } from "../scholar.ts";
import { OPENALEX, openAlexRef } from "../sources/openalex.ts";
import { BibRecord, RecordCache, SavedSearch, type BibPaper, type InputCoverage, type KeywordSource } from "./model.ts";

export const DEFAULT_CAP = 300;
export const MAX_CAP = 1000;

export interface BibFetchOptions extends RequestOptions {
  /** Most papers read (default 300, at most 1000). */
  cap?: number;
  /** Fetch again even when the cache has the paper. */
  refresh?: boolean;
  /** Use the cache only: papers that are not in it are counted as "not read". */
  offline?: boolean;
  now?: Date;
  say?: (message: string) => void;
}

export const clampCap = (cap: number | undefined) => Math.min(MAX_CAP, Math.max(1, Math.floor(cap ?? DEFAULT_CAP)));

export const bibliometricsDir = (workspace: string) => join(libraryPaths(workspace).dir, "bibliometrics");
const cacheFile = (workspace: string) => join(bibliometricsDir(workspace), "cache", "records.json");
export const searchesDir = (workspace: string) => join(bibliometricsDir(workspace), "searches");

function writeJson(file: string, data: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data)}\n`, "utf8");
  renameSync(tmp, file);
}

function readCache(workspace: string): RecordCache {
  try {
    const file = cacheFile(workspace);
    const parsed = existsSync(file) ? RecordCache.safeParse(JSON.parse(readFileSync(file, "utf8"))) : null;
    if (parsed?.success) return parsed.data;
  } catch {
    // a damaged cache is read again from OpenAlex
  }
  return { version: 1, records: {} };
}

// ---------- OpenAlex ----------

interface OaAuthorship {
  author?: { id?: string; display_name?: string };
  institutions?: { id?: string; display_name?: string; country_code?: string | null }[];
  countries?: string[];
}
export interface OaBibWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  authorships?: OaAuthorship[];
  is_authors_truncated?: boolean;
  primary_location?: { source?: { display_name?: string } | null } | null;
  cited_by_count?: number;
  counts_by_year?: { year: number; cited_by_count: number }[];
  keywords?: { display_name?: string }[];
  topics?: { display_name?: string }[];
  ids?: { pmid?: string; pmcid?: string };
}

const SELECT = "id,doi,title,publication_year,authorships,is_authors_truncated,primary_location,cited_by_count,counts_by_year,keywords,topics,ids";
const shortId = (url: string) => url.split("/").pop() ?? url;
const tidy = (s: string | null | undefined) => (s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const keyParam = () => {
  const key = resolveKey("OPENALEX_API_KEY");
  return key ? `&api_key=${encodeURIComponent(key)}` : "";
};

export function toBibRecord(w: OaBibWork): BibRecord {
  return {
    id: shortId(w.id),
    title: tidy(w.title) || "(untitled)",
    year: w.publication_year ?? null,
    doi: w.doi ? normalizeDoi(w.doi) : "",
    venue: tidy(w.primary_location?.source?.display_name),
    citations: w.cited_by_count ?? -1,
    authors: (w.authorships ?? []).flatMap((a) => {
      const name = tidy(a.author?.display_name);
      if (!name) return [];
      const institutions = (a.institutions ?? []).flatMap((i) => {
        const iname = tidy(i.display_name);
        return iname ? [{ id: i.id ? shortId(i.id) : "", name: iname, country: (i.country_code ?? "").toUpperCase() }] : [];
      });
      // Some authorships list countries without institutions.
      for (const c of a.countries ?? []) if (c && !institutions.some((i) => i.country === c.toUpperCase())) institutions.push({ id: "", name: "", country: c.toUpperCase() });
      return [{ id: a.author?.id ? shortId(a.author.id) : "", name, institutions }];
    }),
    authorsTruncated: !!w.is_authors_truncated,
    keywords: (w.keywords ?? []).map((k) => tidy(k.display_name)).filter(Boolean),
    topics: (w.topics ?? []).map((k) => tidy(k.display_name)).filter(Boolean),
    countsByYear: (w.counts_by_year ?? []).filter((c) => Number.isInteger(c.year)).map((c) => ({ year: c.year, citations: c.cited_by_count ?? 0 })).sort((a, b) => a.year - b.year),
  };
}

async function get<T>(url: string, opts: RequestOptions): Promise<T | null> {
  await paceHost("api.openalex.org", 120, opts);
  return getJson<T>(url, opts);
}

/** The names under which a returned work can have been asked for. */
function aliases(w: OaBibWork): string[] {
  const out = [shortId(w.id)];
  if (w.doi) out.push(`doi:${normalizeDoi(w.doi)}`);
  const pmid = normalizePmid(shortId(w.ids?.pmid ?? ""));
  if (pmid) out.push(`pmid:${pmid}`);
  const pmcid = normalizePmcid(/PMC\d+/i.exec(w.ids?.pmcid ?? "")?.[0] ?? "");
  if (pmcid) out.push(`pmcid:${pmcid}`);
  return out;
}

const FILTER_OF: [string, string][] = [["W", "openalex"], ["doi:", "doi"], ["pmid:", "pmid"], ["pmcid:", "pmcid"]];
const valueOf = (ref: string) => (ref.startsWith("W") ? ref : ref.slice(ref.indexOf(":") + 1));

/** Reads papers by reference (the names `openAlexRef` gives), 50 to a request. Returns them under the name they were asked for. */
async function readRefs(refs: string[], opts: RequestOptions): Promise<Map<string, OaBibWork>> {
  const found = new Map<string, OaBibWork>();
  for (const [prefix, filter] of FILTER_OF) {
    const mine = refs.filter((r) => (prefix === "W" ? /^W\d+$/.test(r) : r.startsWith(prefix)));
    for (let i = 0; i < mine.length; i += 50) {
      const chunk = mine.slice(i, i + 50);
      const r = await get<{ results?: OaBibWork[] }>(`${OPENALEX}/works?filter=${filter}:${chunk.map((c) => encodeURIComponent(valueOf(c))).join("|")}&per-page=${chunk.length}&select=${SELECT}${keyParam()}`, opts);
      for (const w of r?.results ?? []) for (const a of aliases(w)) if (chunk.includes(a) && !found.has(a)) found.set(a, w);
    }
  }
  return found;
}

export interface ReadResult {
  /** By the name each paper was asked for. */
  records: Map<string, BibRecord>;
  fromCache: number;
  fetched: number;
  /** Asked for and answered "no such paper" by OpenAlex. */
  notFound: string[];
  /** Not in the cache while offline. */
  notRead: number;
  /** The oldest time a record in `records` was fetched. */
  fetched_at: string;
}

/** The records for these references: from the cache when it has them, else from OpenAlex (and the cache keeps them). */
export async function readRecords(workspace: string, refs: string[], opts: BibFetchOptions = {}): Promise<ReadResult> {
  const cache = readCache(workspace);
  const records = new Map<string, BibRecord>();
  const stamps: string[] = [];
  const missing: string[] = [];
  for (const ref of [...new Set(refs)]) {
    const hit = cache.records[ref];
    if (hit && !opts.refresh) (records.set(ref, hit.record), stamps.push(hit.fetched_at));
    else missing.push(ref);
  }
  const fromCache = records.size;
  let fetched = 0;
  const notFound: string[] = [];
  let notRead = 0;
  if (missing.length && opts.offline) notRead = missing.length;
  else if (missing.length) {
    opts.say?.(`Reading ${missing.length} paper${missing.length === 1 ? "" : "s"} from OpenAlex…`);
    const stamp = (opts.now ?? new Date()).toISOString();
    const raw = await readRefs(missing, opts);
    for (const ref of missing) {
      const w = raw.get(ref);
      if (!w) {
        notFound.push(ref);
        continue;
      }
      const record = toBibRecord(w);
      for (const key of new Set([ref, record.id])) cache.records[key] = { record, fetched_at: stamp };
      records.set(ref, record);
      stamps.push(stamp);
      fetched++;
    }
    if (fetched) writeJson(cacheFile(workspace), cache);
  }
  return { records, fromCache, fetched, notFound, notRead, fetched_at: stamps.sort()[0] ?? "" };
}

// ---------- saved searches ----------

const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const searchFile = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not a search id.`);
  return join(searchesDir(workspace), `${id}.json`);
};
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "search";

export function readSearch(workspace: string, id: string): SavedSearch {
  const file = searchFile(workspace, id);
  if (!existsSync(file)) throw new Error(`There is no saved search "${id}".`);
  return SavedSearch.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function listSearches(workspace: string): SavedSearch[] {
  const dir = searchesDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      try {
        return [readSearch(workspace, f.slice(0, -5))];
      } catch {
        return []; // a file that cannot be read is left alone
      }
    })
    .sort((a, b) => b.fetched_at.localeCompare(a.fetched_at));
}

export function deleteSearch(workspace: string, id: string): void {
  rmSync(searchFile(workspace, id), { force: true });
}

/**
 * Runs a search on OpenAlex (the best matches first, at most `cap`), keeps the records in the cache and saves the
 * search under `id` (a new id from the title when none is given; an existing id is replaced). Only the search
 * words are sent.
 */
export async function runSearch(workspace: string, input: { id?: string; title?: string; query: string }, opts: BibFetchOptions = {}): Promise<SavedSearch> {
  const query = input.query.trim();
  if (!query) throw new Error("Type the words to search for.");
  const cap = clampCap(opts.cap);
  const stamp = (opts.now ?? new Date()).toISOString();
  opts.say?.(`Searching OpenAlex for "${query}"…`);
  const cache = readCache(workspace);
  const ids: string[] = [];
  let total = 0;
  for (let page = 1; ids.length < cap; page++) {
    const per = Math.min(200, cap - ids.length);
    const r = await get<{ results?: OaBibWork[]; meta?: { count?: number } }>(`${OPENALEX}/works?search=${encodeURIComponent(query)}&per-page=${per}&page=${page}&select=${SELECT}${keyParam()}`, opts);
    const results = r?.results ?? [];
    total = Math.max(total, r?.meta?.count ?? 0, ids.length + results.length);
    for (const w of results) {
      const record = toBibRecord(w);
      cache.records[record.id] = { record, fetched_at: stamp };
      ids.push(record.id);
    }
    if (results.length < per) break;
  }
  writeJson(cacheFile(workspace), cache);
  let id = input.id;
  if (!id) {
    const base = slugOf(input.title || query);
    id = base;
    for (let i = 2; existsSync(searchFile(workspace, id)); i++) id = `${base}-${i}`;
  }
  const saved = SavedSearch.parse({ version: 1, id, title: input.title?.trim() || query, query, cap, ids: [...new Set(ids)], total, fetched_at: stamp });
  writeJson(searchFile(workspace, id), saved);
  opts.say?.(`Found ${saved.ids.length} of ${total} papers.`);
  return saved;
}

// ---------- the inputs ----------

export type BibInput =
  | { kind: "library"; collection?: string | number; tag?: string; workIds?: number[] }
  | { kind: "search"; id: string };

const splitKeywords = (s: string) => s.split(/\s*[;,]\s*/).map((k) => k.trim()).filter(Boolean);

export interface LibrarySelection {
  /** Reference ("W123", "doi:...") -> the author keywords the library holds for that work. */
  refs: Map<string, string[]>;
  skipped: string[];
  label: string;
}

/** Which works of the library to read, named for OpenAlex. Works with no identifier OpenAlex knows are listed apart. */
export function selectLibraryWorks(lib: Library, input: { collection?: string | number; tag?: string; workIds?: number[] }): LibrarySelection {
  const filter: WorkFilter = { sort: "added", order: "asc" };
  if (input.collection !== undefined && input.collection !== "") filter.collection = input.collection;
  if (input.tag) filter.tag = input.tag;
  if (input.workIds?.length) filter.ids = input.workIds;
  const refs = new Map<string, string[]>();
  const skipped: string[] = [];
  for (const w of lib.listWorks(filter)) {
    const ref = openAlexRef({ id: "", doi: w.doi, arxiv: w.arxiv, pmid: w.pmid, pmcid: w.pmcid });
    if (!ref) {
      skipped.push(w.title);
      continue;
    }
    refs.set(ref, [...new Set([...(refs.get(ref) ?? []), ...splitKeywords(w.extra.keywords ?? "")])]);
  }
  const parts = [input.collection !== undefined && input.collection !== "" ? `collection "${input.collection}"` : "", input.tag ? `tag "${input.tag}"` : "", input.workIds?.length ? `${input.workIds.length} chosen works` : ""].filter(Boolean);
  return { refs, skipped, label: parts.length ? `library, ${parts.join(", ")}` : "the whole library" };
}

/** What the analyses need to say about the papers: authors and keywords, in plain words. */
export function describeCoverage(base: Omit<InputCoverage, "authorsWithoutId" | "papersWithoutAuthors" | "keywordPapers" | "line">, papers: BibPaper[], keywordSource: KeywordSource = "auto"): InputCoverage {
  const keywordPapers = { author: 0, openalex: 0, topics: 0, none: 0 };
  for (const p of papers) keywordPapers[keywordSourceOf(p, keywordSource)]++;
  const authorsWithoutId = new Set(papers.flatMap((p) => p.authors.filter((a) => !a.id).map((a) => a.name.toLowerCase()))).size;
  const papersWithoutAuthors = papers.filter((p) => !p.authors.length).length;
  const sentences: string[] = [];
  sentences.push(`${base.source}: ${base.requested} paper${base.requested === 1 ? "" : "s"} asked for, ${base.found} found in OpenAlex${base.found ? ` (${base.fromCache} from this computer's cache, ${base.fetched} fetched now; the oldest record was fetched ${base.fetched_at.slice(0, 10)})` : ""}.`);
  if (base.notFound.length) sentences.push(`${base.notFound.length} not found in OpenAlex.`);
  if (base.skipped.length) sentences.push(`${base.skipped.length} library work${base.skipped.length === 1 ? " has" : "s have"} no DOI, PMID or arXiv id, so OpenAlex cannot be asked about ${base.skipped.length === 1 ? "it" : "them"}.`);
  if (base.notRead) sentences.push(`${base.notRead} paper${base.notRead === 1 ? " has" : "s have"} not been read from OpenAlex yet.`);
  if (base.beyondCap) sentences.push(`${base.beyondCap} more were not read because the cap is ${base.cap}.`);
  if (papersWithoutAuthors) sentences.push(`${papersWithoutAuthors} paper${papersWithoutAuthors === 1 ? " has" : "s have"} no author list in OpenAlex.`);
  if (authorsWithoutId) sentences.push(`${authorsWithoutId} author${authorsWithoutId === 1 ? " has" : "s have"} no OpenAlex author id and ${authorsWithoutId === 1 ? "is" : "are"} told apart by name alone.`);
  if (papers.some((p) => p.authorsTruncated)) sentences.push("Some papers have more authors than OpenAlex lists; only the listed ones are counted.");
  const k = keywordPapers;
  sentences.push(`Keywords come from ${k.author} paper${k.author === 1 ? "" : "s"} by the authors, ${k.openalex} from OpenAlex keywords, ${k.topics} from OpenAlex topics; ${k.none} ${k.none === 1 ? "has" : "have"} none.`);
  return { ...base, authorsWithoutId, papersWithoutAuthors, keywordPapers, line: sentences.join(" ") };
}

/** Which keywords a paper uses: its own (library), else OpenAlex's, else its topics, unless the source is fixed. */
export function keywordsOf(p: BibPaper, source: KeywordSource = "auto"): { source: "author" | "openalex" | "topics" | "none"; words: string[] } {
  const order: ("author" | "openalex" | "topics")[] = source === "auto" ? ["author", "openalex", "topics"] : [source];
  for (const s of order) {
    const words = s === "author" ? p.authorKeywords : s === "openalex" ? p.keywords : p.topics;
    if (words.length) return { source: s, words };
  }
  return { source: "none", words: [] };
}
const keywordSourceOf = (p: BibPaper, source: KeywordSource) => keywordsOf(p, source).source;

export interface LoadOptions extends BibFetchOptions {
  keywordSource?: KeywordSource;
}

/** The papers of an input, with a coverage line. A library input needs `lib`. */
export async function loadPapers(workspace: string, input: BibInput, opts: LoadOptions & { lib?: Library } = {}): Promise<{ papers: BibPaper[]; coverage: InputCoverage }> {
  const cap = clampCap(opts.cap);
  let refs: string[];
  let authorKeywords = new Map<string, string[]>();
  let skipped: string[] = [];
  let source: string;
  if (input.kind === "library") {
    if (!opts.lib) throw new Error("The library is needed to read its papers.");
    const sel = selectLibraryWorks(opts.lib, input);
    refs = [...sel.refs.keys()];
    authorKeywords = sel.refs;
    skipped = sel.skipped;
    source = sel.label[0]!.toUpperCase() + sel.label.slice(1);
  } else {
    const s = readSearch(workspace, input.id);
    refs = s.ids;
    source = `Search "${s.query}"${s.total > s.ids.length ? ` (the best ${s.ids.length} of ${s.total} matches)` : ""}`;
  }
  const wanted = refs.slice(0, cap);
  const read = await readRecords(workspace, wanted, opts);
  const byId = new Map<string, BibPaper>();
  for (const ref of wanted) {
    const rec = read.records.get(ref);
    if (!rec) continue;
    const kw = authorKeywords.get(ref) ?? [];
    const old = byId.get(rec.id);
    byId.set(rec.id, old ? { ...old, authorKeywords: [...new Set([...old.authorKeywords, ...kw])] } : { ...rec, authorKeywords: kw });
  }
  const papers = [...byId.values()];
  const coverage = describeCoverage(
    { source, requested: refs.length + skipped.length, found: papers.length, fromCache: read.fromCache, fetched: read.fetched, notFound: [...read.notFound], skipped, notRead: read.notRead, beyondCap: Math.max(0, refs.length - cap), cap, fetched_at: read.fetched_at },
    papers,
    opts.keywordSource,
  );
  return { papers, coverage };
}

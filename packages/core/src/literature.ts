// Literature search: OpenAlex and arXiv from a topic or from a paper's claims. Results are merged, grouped
// by theme, kept in a reading list, and added to a paper's refs.bib when the user chooses them.
// Only search words (and, if the user saved one, their OpenAlex key) leave this computer.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type ChatModel, structured, resolveKey } from "./llm.ts";
import { getJson, getText, normalizeDoi, squashTitle, wait, type RequestOptions } from "./scholar.ts";
import { parseBib, lastName } from "./bib.ts";
import { appendLog, loadProject, paths, readState, writeState, type Project } from "./project.ts";
import { Ledger } from "./writer.ts";
import { slug } from "./tables.ts";

export const OPENALEX = "https://api.openalex.org";
export const ARXIV = "https://export.arxiv.org/api/query";
export const SOURCES = ["openalex", "arxiv"] as const;
export type Source = (typeof SOURCES)[number];

export const Work = z.object({
  /** "doi:…", "arxiv:…" or "openalex:…". */
  id: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.string(),
  venue: z.string(),
  doi: z.string(),
  arxiv: z.string(),
  url: z.string(),
  abstract: z.string(),
  /** Citation count from OpenAlex; -1 when unknown. */
  citations: z.number(),
  type: z.string(),
  topic: z.string(),
  retracted: z.boolean(),
  openAccess: z.string(),
  sources: z.array(z.string()),
  /** The searches (or claim ids) that found it. */
  foundBy: z.array(z.string()),
});
export type Work = z.infer<typeof Work>;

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

// ---------- the two sources ----------

interface OaWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null; landing_page_url?: string | null } | null;
  cited_by_count?: number;
  abstract_inverted_index?: Record<string, number[]> | null;
  primary_topic?: { display_name?: string } | null;
  type?: string;
  is_retracted?: boolean;
  open_access?: { oa_url?: string | null };
  biblio?: { volume?: string | null; issue?: string | null; first_page?: string | null; last_page?: string | null };
}

export function invertedAbstract(index: Record<string, number[]> | null | undefined): string {
  if (!index) return "";
  const out: string[] = [];
  for (const [word, at] of Object.entries(index)) for (const i of at) out[i] = word;
  return out.filter(Boolean).join(" ");
}

const tidy = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

export function fromOpenAlex(w: OaWork, label: string): Work {
  const doi = w.doi ? normalizeDoi(w.doi) : "";
  const arxiv = /^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1] ?? "";
  return {
    id: doi ? `doi:${doi}` : `openalex:${w.id.split("/").pop()}`,
    title: tidy(w.title ?? ""),
    authors: (w.authorships ?? []).map((a) => a.author?.display_name ?? "").filter(Boolean),
    year: w.publication_year ? String(w.publication_year) : "",
    venue: tidy(w.primary_location?.source?.display_name ?? ""),
    doi,
    arxiv,
    url: doi ? `https://doi.org/${doi}` : (w.primary_location?.landing_page_url ?? w.id),
    abstract: invertedAbstract(w.abstract_inverted_index).slice(0, 2500),
    citations: w.cited_by_count ?? -1,
    type: w.type ?? "",
    topic: w.primary_topic?.display_name ?? "",
    retracted: !!w.is_retracted,
    openAccess: w.open_access?.oa_url ?? "",
    sources: ["openalex"],
    foundBy: [label],
  };
}

const xmlText = (s: string) => tidy(s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'"));
const tag = (xml: string, name: string) => xmlText(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? "");

/** Reads arXiv's Atom feed. */
export function fromArxiv(feed: string, label: string): Work[] {
  return [...feed.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap((m) => {
    const e = m[1]!;
    const id = tag(e, "id").replace(/^https?:\/\/arxiv\.org\/abs\//, "").replace(/v\d+$/, "");
    const title = tag(e, "title");
    if (!id || !title || /^Error/.test(title)) return [];
    const doi = normalizeDoi(tag(e, "arxiv:doi"));
    return [
      {
        id: doi ? `doi:${doi}` : `arxiv:${id}`,
        title,
        authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((a) => xmlText(a[1]!)),
        year: tag(e, "published").slice(0, 4),
        venue: tag(e, "arxiv:journal_ref"),
        doi,
        arxiv: id,
        url: `https://arxiv.org/abs/${id}`,
        abstract: tag(e, "summary").slice(0, 2500),
        citations: -1,
        type: "preprint",
        topic: /<arxiv:primary_category[^>]*term="([^"]+)"/.exec(e)?.[1] ?? "",
        retracted: false,
        openAccess: `https://arxiv.org/pdf/${id}`,
        sources: ["arxiv"],
        foundBy: [label],
      },
    ];
  });
}

async function searchOpenAlex(query: string, label: string, limit: number, opts: RequestOptions): Promise<Work[]> {
  const key = resolveKey("OPENALEX_API_KEY");
  const url = `${OPENALEX}/works?search=${encodeURIComponent(query)}&per-page=${limit}&select=id,doi,title,publication_year,authorships,primary_location,cited_by_count,abstract_inverted_index,primary_topic,type,is_retracted,open_access${key ? `&api_key=${encodeURIComponent(key)}` : ""}`;
  const r = await getJson<{ results: OaWork[] }>(url, opts);
  return (r?.results ?? []).map((w) => fromOpenAlex(w, label)).filter((w) => w.title);
}

async function searchArxiv(query: string, label: string, limit: number, opts: RequestOptions): Promise<Work[]> {
  const terms = query.split(/\s+/).filter(Boolean).slice(0, 6).map((w) => `all:${encodeURIComponent(w)}`).join("+AND+");
  const text = await getText(`${ARXIV}?search_query=${terms}&start=0&max_results=${limit}&sortBy=relevance`, opts);
  return text ? fromArxiv(text, label) : [];
}

/** One entry per work: the same DOI or title found twice is merged. */
export function mergeWorks(found: Work[]): Work[] {
  const out: Work[] = [];
  for (const w of found) {
    const twin = out.find((x) => (w.doi && x.doi === w.doi) || (w.arxiv && x.arxiv === w.arxiv) || (squashTitle(x.title) === squashTitle(w.title) && Math.abs(Number(x.year || 0) - Number(w.year || 0)) <= 2));
    if (!twin) {
      out.push({ ...w, sources: [...w.sources], foundBy: [...w.foundBy] });
      continue;
    }
    twin.sources = [...new Set([...twin.sources, ...w.sources])];
    twin.foundBy = [...new Set([...twin.foundBy, ...w.foundBy])];
    for (const k of ["doi", "arxiv", "venue", "abstract", "openAccess", "topic"] as const) twin[k] ||= w[k];
    twin.citations = Math.max(twin.citations, w.citations);
    twin.retracted ||= w.retracted;
  }
  return out;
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

export interface SearchOptions extends RequestOptions {
  topic?: string;
  /** A paper project to search for (its claims), and to log the requests in. */
  project?: string;
  fromClaims?: boolean;
  sources?: Source[];
  /** Results per query and source. */
  limit?: number;
  model?: ChatModel;
  say?: (s: string) => void;
}

export async function searchLiterature(opts: SearchOptions): Promise<Search> {
  const say = opts.say ?? (() => {});
  const project = opts.project ? loadProject(opts.project) : undefined;
  const queries = opts.fromClaims && project ? claimQueries(project) : [{ label: "topic", words: (opts.topic ?? "").trim() }];
  if (!queries[0]?.words) throw new Error(opts.fromClaims ? "No claims to search for yet: write the paper's claims first, or search a topic." : "Type what you want to search for.");
  const sources = opts.sources?.length ? opts.sources : [...SOURCES];
  const limit = Math.min(50, opts.limit ?? (queries.length > 1 ? 8 : 20));
  const found: Work[] = [];
  const notes: string[] = [];
  const failed = new Set<string>();
  let asked = 0;
  for (const q of queries) {
    for (const source of sources) {
      if (failed.has(source)) continue;
      say(`Searching ${source === "arxiv" ? "arXiv" : "OpenAlex"} for “${q.words}”`);
      // arXiv asks clients to wait a few seconds between requests.
      if (source === "arxiv" && asked++) await wait(opts.pause ?? 3000);
      try {
        found.push(...(await (source === "arxiv" ? searchArxiv : searchOpenAlex)(q.words, q.label, limit, opts)));
      } catch (e) {
        failed.add(source);
        notes.push(`${source === "arxiv" ? "arXiv" : "OpenAlex"}: ${(e as Error).message}`);
      }
    }
  }
  if (project) appendLog(project.dir, { action: "literature search", provider: sources.join(", "), model: sources.map((s) => (s === "arxiv" ? "export.arxiv.org" : "api.openalex.org")).join(", "), remote: true, inputChars: queries.reduce((n, q) => n + q.words.length, 0), outputChars: 0, detail: queries.map((q) => q.words).join("; "), kind: "lookup" });
  const { works, folded } = foldFloods(mergeWorks(found));
  for (const f of folded) notes.push(`${f.count} more never-cited records by ${f.author} were left out; two of them are listed.`);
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
  return { createdAt: new Date().toISOString(), queries, sources, works, themes, groupedBy, notes };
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

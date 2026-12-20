// The counting: co-authorship and keyword maps, the top tables and citations by year. Pure functions over papers
// (no network, no files): the same papers and settings always give the same numbers and the same picture.
//
// Counting methods (the same ones VOSviewer offers):
//   full        a paper counts 1 for every author (or keyword) in it, and 1 for every pair in it.
//   fractional  a paper with n authors counts 1/n for each author, and each pair of its authors gets 1/(n-1), so
//               what one author's ties receive from a paper adds up to 1. Keywords work the same way.

import { forceLayout, makeGraph, modularity, modularityClusters } from "../graph/index.ts";
import { keywordsOf } from "./fetch.ts";
import type { BibEdge, BibMap, BibNode, BibPaper, BibTables, Counting, KeywordSource, MapMethod, TableRow, YearTable } from "./model.ts";

const round = (v: number) => Math.round(v * 1e6) / 1e6;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const citesOf = (p: BibPaper) => Math.max(0, p.citations);

// ---------- keywords and synonyms ----------

/** What two spellings of a keyword share: case, accents, hyphens and punctuation are ignored. */
export function keywordKey(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[-\u2010-\u2015_]+/g, " ")
    .replace(/[^\p{L}\p{N}\s+#]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface Synonyms {
  /** keywordKey of a variant -> the name it is merged into. */
  map: Map<string, string>;
  /** Lines that were read as a group. */
  groups: number;
  /** Lines that could not be read, with the line. */
  problems: string[];
}

/**
 * Reads a synonym list: one group a line, `name = variant; variant; variant` (`,` and `|` also separate the
 * variants). Blank lines and lines starting with # are skipped. Every variant is merged into the name; spelling
 * differences of case, accents and hyphens never need listing. A variant listed twice goes to the first name.
 */
export function parseSynonyms(text: string): Synonyms {
  const map = new Map<string, string>();
  const problems: string[] = [];
  let groups = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    const name = eq > 0 ? line.slice(0, eq).trim() : "";
    const variants = eq > 0 ? line.slice(eq + 1).split(/[;,|]/).map((v) => v.trim()).filter(Boolean) : [];
    if (!name || !variants.length) {
      problems.push(line);
      continue;
    }
    groups++;
    if (!map.has(keywordKey(name))) map.set(keywordKey(name), name);
    for (const v of variants) if (keywordKey(v) && !map.has(keywordKey(v))) map.set(keywordKey(v), name);
  }
  return { map, groups, problems };
}

export interface KeywordOptions {
  keywordSource?: KeywordSource;
  /** Synonym list text, or already parsed. */
  synonyms?: string | Synonyms;
}

const synonymsOf = (s: KeywordOptions["synonyms"]): Synonyms => (typeof s === "string" ? parseSynonyms(s) : (s ?? { map: new Map(), groups: 0, problems: [] }));

/** For each paper its distinct keyword groups, after synonyms. A group is named by its synonym name, else by the form most papers use. */
function paperKeywords(papers: BibPaper[], opts: KeywordOptions): { perPaper: string[][]; label: Map<string, string> } {
  const syn = synonymsOf(opts.synonyms);
  const names = new Set(syn.map.values());
  const seen = new Map<string, Map<string, number>>(); // key -> form -> papers
  const perPaper = papers.map((p) => {
    const here = new Map<string, string>(); // key -> the form this paper uses
    for (const w of keywordsOf(p, opts.keywordSource ?? "auto").words) {
      const form = syn.map.get(keywordKey(w)) ?? w.replace(/\s+/g, " ").trim();
      const key = keywordKey(form);
      if (key && !here.has(key)) here.set(key, form);
    }
    for (const [key, form] of here) {
      const forms = seen.get(key) ?? new Map<string, number>();
      forms.set(form, (forms.get(form) ?? 0) + 1);
      seen.set(key, forms);
    }
    return [...here.keys()].sort();
  });
  const label = new Map<string, string>();
  for (const [key, forms] of seen) label.set(key, [...forms].sort((a, b) => Number(names.has(b[0])) - Number(names.has(a[0])) || b[1] - a[1] || cmp(a[0], b[0]))[0]![0]);
  return { perPaper, label };
}
// ---------- maps ----------

export interface MapOptions {
  counting?: Counting;
  /** Smallest number of papers for an author or keyword to be drawn (default 1 for authors, 2 for keywords). */
  minPapers?: number;
  /** Smallest tie weight drawn (default: any tie). */
  minLink?: number;
  /** Most nodes drawn, the biggest first (default 80). */
  maxNodes?: number;
  /** Co-authorship: papers with more authors than this make no ties (default 25, as in VOSviewer). */
  maxAuthors?: number;
  /** Leave out nodes that have no tie at all (default true). */
  dropIsolated?: boolean;
  layoutSeed?: number;
}

interface Unit {
  /** Distinct node ids in one paper. */
  ids: string[];
  citations: number;
}

function tally(units: Unit[], counting: Counting) {
  const nodes = new Map<string, { papers: number; weight: number; citations: number }>();
  const ties = new Map<string, { weight: number; papers: number }>();
  for (const u of units) {
    const n = u.ids.length;
    for (const id of u.ids) {
      const t = nodes.get(id) ?? { papers: 0, weight: 0, citations: 0 };
      t.papers++;
      t.weight += counting === "fractional" ? 1 / n : 1;
      t.citations += u.citations;
      nodes.set(id, t);
    }
    const sorted = [...u.ids].sort();
    for (let i = 0; i < sorted.length; i++)
      for (let j = i + 1; j < sorted.length; j++) {
        const key = `${sorted[i]}\u0000${sorted[j]}`;
        const t = ties.get(key) ?? { weight: 0, papers: 0 };
        t.papers++;
        t.weight += counting === "fractional" ? 1 / (n - 1) : 1;
        ties.set(key, t);
      }
  }
  return { nodes, ties };
}

function assemble(method: MapMethod, units: Unit[], labelOf: (id: string) => string, base: { papersUsed: number; papersIgnored: number; dropIsolated: boolean; layoutSeed: number | undefined; notes: string[] }): BibMap {
  const { nodes: all, ties } = tally(units, method.counting);
  const candidates = [...all].filter(([, t]) => t.papers >= method.minPapers);
  candidates.sort((a, b) => b[1].weight - a[1].weight || b[1].papers - a[1].papers || cmp(a[0], b[0]));
  const kept = new Map(candidates.slice(0, method.maxNodes));
  const edges: BibEdge[] = [];
  for (const [key, t] of ties) {
    const [a, b] = key.split("\u0000") as [string, string];
    if (kept.has(a) && kept.has(b) && round(t.weight) >= method.minLink && round(t.weight) > 0) edges.push({ source: a, target: b, weight: round(t.weight), papers: t.papers });
  }
  const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
  const drawnIds = [...kept.keys()].filter((id) => !base.dropIsolated || linked.has(id));
  const isolatedDropped = kept.size - drawnIds.length;
  const graph = makeGraph(
    drawnIds.map((id) => ({ id, label: labelOf(id), group: "", weight: kept.get(id)!.weight })),
    edges,
  );
  const cluster = modularityClusters(graph);
  const positions = forceLayout(graph, base.layoutSeed === undefined ? {} : { seed: base.layoutSeed });
  const nodes: BibNode[] = graph.nodes
    .map((nd) => {
      const t = kept.get(nd.id)!;
      return { id: nd.id, label: nd.label, papers: t.papers, weight: round(t.weight), citations: t.citations, cluster: cluster[nd.id] ?? 0, x: positions[nd.id]?.x ?? 0, y: positions[nd.id]?.y ?? 0 };
    })
    .sort((a, b) => b.weight - a.weight || b.papers - a.papers || cmp(a.id, b.id));
  const clusterCount = nodes.length ? Math.max(...nodes.map((nd) => nd.cluster)) + 1 : 0;
  return {
    method,
    nodes,
    edges: graph.edges.map((e) => ({ source: e.source, target: e.target, weight: round(e.weight), papers: ties.get(`${e.source}\u0000${e.target}`)?.papers ?? 0 })),
    clusters: { count: clusterCount, modularity: round(modularity(graph, cluster)) },
    counts: { papersUsed: base.papersUsed, papersIgnored: base.papersIgnored, candidates: all.size, drawn: nodes.length, isolatedDropped },
    notes: base.notes,
  };
}

const countingNote = (c: Counting, what: "authors" | "keywords") =>
  c === "full"
    ? `Full counting: a paper counts 1 for each ${what === "authors" ? "author" : "keyword"} in it and 1 for each pair of them.`
    : `Fractional counting: a paper with n ${what} counts 1/n for each, and each pair gets 1/(n-1), so one paper adds 1 in all to the ties of each ${what === "authors" ? "author" : "keyword"}.`;

/**
 * Co-authorship: the people are the nodes, the papers they wrote together are the ties. A person is the OpenAlex
 * author id (two people with the same name are two nodes); an author with no id is told apart by name alone.
 */
export function coauthorMap(papers: BibPaper[], opts: MapOptions = {}): BibMap {
  const counting = opts.counting ?? "full";
  const maxAuthors = opts.maxAuthors ?? 25;
  const method: MapMethod = { map: "coauthors", counting, minPapers: opts.minPapers ?? 1, minLink: opts.minLink ?? 0, maxNodes: opts.maxNodes ?? 80, maxAuthors, keywordSource: "auto", synonyms: 0 };
  const forms = new Map<string, Map<string, number>>();
  const units: Unit[] = [];
  let ignored = 0;
  let solo = 0;
  let noAuthors = 0;
  for (const p of papers) {
    const ids = new Map<string, string>();
    for (const a of p.authors) ids.set(a.id || `n:${keywordKey(a.name)}`, a.name);
    if (!ids.size) {
      noAuthors++;
      continue;
    }
    if (ids.size > maxAuthors) {
      ignored++;
      continue;
    }
    if (ids.size === 1) solo++;
    for (const [id, name] of ids) {
      const f = forms.get(id) ?? new Map<string, number>();
      f.set(name, (f.get(name) ?? 0) + 1);
      forms.set(id, f);
    }
    units.push({ ids: [...ids.keys()], citations: citesOf(p) });
  }
  const makeTies = units.length - solo;
  const notes = [
    countingNote(counting, "authors"),
    `${makeTies} of ${papers.length} papers have between 2 and ${maxAuthors} authors and make ties. ${solo} single-author paper${solo === 1 ? "" : "s"} count for their author but make no tie${noAuthors ? `; ${noAuthors} have no author list` : ""}${ignored ? `; ${ignored} have more than ${maxAuthors} authors and are left out of the map` : ""}.`,
    "People are told apart by OpenAlex author id. OpenAlex sometimes splits one person into several ids or merges two; the map shows what it says.",
  ];
  return assemble(method, units, (id) => [...forms.get(id)!].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))[0]![0], { papersUsed: makeTies, papersIgnored: ignored, dropIsolated: opts.dropIsolated ?? true, layoutSeed: opts.layoutSeed, notes });
}

/**
 * Keyword co-occurrence: the keywords are the nodes, the papers that use two of them are the ties. A paper's
 * keywords come from `keywordSource` (by default the authors' own when the library has them, else OpenAlex's
 * keywords, else its topics). `synonyms` merges spellings.
 */
export function keywordMap(papers: BibPaper[], opts: MapOptions & KeywordOptions = {}): BibMap {
  const counting = opts.counting ?? "full";
  const syn = synonymsOf(opts.synonyms);
  const { perPaper, label } = paperKeywords(papers, { keywordSource: opts.keywordSource ?? "auto", synonyms: syn });
  const method: MapMethod = { map: "keywords", counting, minPapers: opts.minPapers ?? 2, minLink: opts.minLink ?? 0, maxNodes: opts.maxNodes ?? 80, maxAuthors: 0, keywordSource: opts.keywordSource ?? "auto", synonyms: syn.groups };
  const units: Unit[] = [];
  papers.forEach((p, i) => {
    if (perPaper[i]!.length) units.push({ ids: perPaper[i]!, citations: citesOf(p) });
  });
  const withTies = units.filter((u) => u.ids.length >= 2).length;
  const notes = [
    countingNote(counting, "keywords"),
    `${units.length} of ${papers.length} papers have keywords (${withTies} have two or more and make ties). Source: ${method.keywordSource === "auto" ? "the authors' keywords where the library has them, else OpenAlex keywords, else OpenAlex topics" : method.keywordSource === "author" ? "the authors' keywords" : method.keywordSource === "openalex" ? "OpenAlex keywords" : "OpenAlex topics"}.`,
    `Spellings that differ only in case, accents or hyphens are one keyword.${syn.groups ? ` ${syn.groups} synonym group${syn.groups === 1 ? "" : "s"} merged.` : ""}${syn.problems.length ? ` ${syn.problems.length} line${syn.problems.length === 1 ? "" : "s"} of the synonym list could not be read.` : ""}`,
  ];
  return assemble(method, units, (id) => label.get(id) ?? id, { papersUsed: withTies, papersIgnored: units.length - withTies, dropIsolated: opts.dropIsolated ?? true, layoutSeed: opts.layoutSeed, notes });
}

// ---------- tables ----------

class Tally {
  private rows = new Map<string, TableRow & { forms: Map<string, number> }>();
  add(id: string, key: string, name: string, share: number, citations: number): void {
    const row = this.rows.get(key) ?? { id, name, papers: 0, count: 0, citations: 0, forms: new Map<string, number>() };
    row.papers++;
    row.count += share;
    row.citations += citations;
    row.forms.set(name, (row.forms.get(name) ?? 0) + 1);
    if (id && !row.id) row.id = id;
    this.rows.set(key, row);
  }
  top(limit: number): TableRow[] {
    return [...this.rows.values()]
      .map((r) => ({ id: r.id, name: [...r.forms].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))[0]![0], papers: r.papers, count: round(r.count), citations: r.citations }))
      .sort((a, b) => b.count - a.count || b.papers - a.papers || b.citations - a.citations || cmp(a.name, b.name))
      .slice(0, limit);
  }
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();
/** "Germany" for "DE" (the code when the name is not known). */
export const countryName = (code: string): string => {
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
};

/**
 * Top authors, venues, keywords, institutions and countries. `count` follows the counting method: papers (full),
 * or shares of papers (fractional: 1/authors for an author, 1/keywords for a keyword, 1/institutions or
 * 1/countries for those). A venue has one share per paper whatever the counting. `papers` is always whole.
 */
export function topTables(papers: BibPaper[], opts: { counting?: Counting; limit?: number } & KeywordOptions = {}): BibTables {
  const counting = opts.counting ?? "full";
  const limit = opts.limit ?? 20;
  const share = (n: number) => (counting === "fractional" ? 1 / n : 1);
  const authors = new Tally();
  const venues = new Tally();
  const institutions = new Tally();
  const countries = new Tally();
  const keywords = new Tally();
  const kw = paperKeywords(papers, { keywordSource: opts.keywordSource ?? "auto", synonyms: opts.synonyms ?? "" });
  papers.forEach((p, i) => {
    const cites = citesOf(p);
    const people = new Map<string, string>();
    for (const a of p.authors) people.set(a.id || `n:${keywordKey(a.name)}`, a.name);
    for (const [key, name] of people) authors.add(key.startsWith("n:") ? "" : key, key, name, share(people.size), cites);
    if (p.venue) venues.add("", keywordKey(p.venue), p.venue, 1, cites);
    const inst = new Map<string, { id: string; name: string }>();
    const codes = new Set<string>();
    for (const a of p.authors)
      for (const x of a.institutions) {
        if (x.name) inst.set(x.id || `n:${keywordKey(x.name)}`, { id: x.id, name: x.name });
        if (x.country) codes.add(x.country);
      }
    for (const [key, x] of inst) institutions.add(x.id, key, x.name, share(inst.size), cites);
    for (const code of codes) countries.add(code, code, countryName(code), share(codes.size), cites);
    for (const key of kw.perPaper[i]!) keywords.add("", key, kw.label.get(key) ?? key, share(kw.perPaper[i]!.length), cites);
  });
  return { counting, authors: authors.top(limit), venues: venues.top(limit), keywords: keywords.top(limit), institutions: institutions.top(limit), countries: countries.top(limit) };
}

// ---------- by year ----------

/**
 * Papers published and citations received, year by year. The citations are OpenAlex's yearly counts, which it
 * keeps for about the last ten years: earlier years show 0 for them, and `countYears` says which years have any.
 */
export function citationsByYear(papers: BibPaper[], opts: { from?: number; to?: number } = {}): YearTable {
  const published = new Map<number, number>();
  const received = new Map<number, number>();
  let noYear = 0;
  let withCounts = 0;
  for (const p of papers) {
    if (p.year === null) noYear++;
    else published.set(p.year, (published.get(p.year) ?? 0) + 1);
    if (p.countsByYear.length) withCounts++;
    for (const c of p.countsByYear) received.set(c.year, (received.get(c.year) ?? 0) + c.citations);
  }
  const years = [...published.keys(), ...received.keys()];
  if (!years.length) return { rows: [], noYear, withCounts, countYears: null };
  const from = opts.from ?? Math.min(...years);
  const to = opts.to ?? Math.max(...years);
  const rows = [];
  for (let y = from; y <= to; y++) rows.push({ year: y, papers: published.get(y) ?? 0, citations: received.get(y) ?? 0 });
  const countYears = received.size ? ([Math.min(...received.keys()), Math.max(...received.keys())] as [number, number]) : null;
  return { rows, noYear, withCounts, countYears };
}

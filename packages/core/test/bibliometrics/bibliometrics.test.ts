import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  analyseInput, bibEdgesCsv, bibExport, bibGraphml, bibMapSvg, bibNodesCsv, bibTableCsv, bibVosviewerFiles, bibYearsCsv, bibYearsSvg, bibliometricsDir, citationsByYear, coauthorMap, deleteSearch, keywordKey, keywordMap, listSearches, loadPapers,
  openLibrary, parseSynonyms, readRecords, settingsFromQuery, readSearch, runSearch, selectLibraryWorks, topTables, type BibMap, type BibPaper, type Fetcher,
} from "../../src/index.ts";

// A hand-made corner of OpenAlex: six papers, five people (A4 has no author id), two institutions.
//   P1 Ann Bo Cy        P2 Ann Bo        P3 Ann        P4 Bo Cy Dee(no id)       P5 Ann Bo Cy Dee       P6 (no authors)
const A: Record<string, [string, string]> = { A1: ["A1", "Ann Alder"], A2: ["A2", "Bo Birch"], A3: ["A3", "Cy Cedar"] };
const person = (key: string, inst?: [string, string, string]) => ({ author: { id: `https://openalex.org/${A[key]![0]}`, display_name: A[key]![1] }, institutions: inst ? [{ id: `https://openalex.org/${inst[0]}`, display_name: inst[1], country_code: inst[2] }] : [] });
const dee = { author: { id: null, display_name: "Dee Dahl" }, institutions: [] };
const X: [string, string, string] = ["I1", "University of X", "DE"];
const Y: [string, string, string] = ["I2", "University of Y", "FR"];

const WORKS: Record<string, Record<string, unknown>> = {
  W1: { title: "Machine learning for education", year: 2020, cites: 10, venue: "Journal Alpha", authors: [person("A1", X), person("A2", X), person("A3", Y)], kw: ["Machine Learning", "Education"], topics: ["Education technology"], counts: [[2023, 3], [2024, 4]] },
  W2: { title: "Learning analytics at scale", year: 2021, cites: 20, venue: "Journal Alpha", authors: [person("A1", X), person("A2", X)], kw: ["machine-learning", "Learning analytics"], topics: [], counts: [[2023, 5], [2024, 6]] },
  W3: { title: "A note on education", year: 2021, cites: 5, venue: "Journal Beta", authors: [person("A1", X)], kw: ["Education"], topics: [], counts: [] },
  W4: { title: "Pedagogy in practice", year: 2022, cites: 8, venue: "Journal Beta", authors: [person("A2", X), person("A3", Y), dee], kw: [], topics: ["Pedagogy"], counts: [] },
  W5: { title: "ML and education, four authors", year: 2022, cites: 2, venue: "journal alpha", authors: [person("A1", X), person("A2", X), person("A3", Y), dee], kw: ["ML", "Education"], topics: [], counts: [[2024, 1]] },
  W6: { title: "A paper nobody listed authors for", year: 2023, cites: undefined, venue: "", authors: [], kw: [], topics: [], counts: [] },
};
const oa = (id: string) => {
  const w = WORKS[id]!;
  return {
    id: `https://openalex.org/${id}`, doi: `https://doi.org/10.1000/${id.toLowerCase()}`, title: w.title, publication_year: w.year, cited_by_count: w.cites,
    authorships: w.authors, primary_location: w.venue ? { source: { display_name: w.venue } } : null,
    keywords: (w.kw as string[]).map((display_name) => ({ display_name })), topics: (w.topics as string[]).map((display_name) => ({ display_name })),
    counts_by_year: (w.counts as number[][]).map(([year, cited_by_count]) => ({ year, cited_by_count })),
  };
};

let requests: string[] = [];
const fake: Fetcher = async (url) => {
  requests.push(url);
  const reply = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } });
  const u = new URL(url);
  const filter = u.searchParams.get("filter");
  if (filter) {
    const [kind, values] = [filter.slice(0, filter.indexOf(":")), filter.slice(filter.indexOf(":") + 1).split("|")];
    const ids = values.map((v) => (kind === "openalex" ? v : kind === "doi" ? /10\.1000\/(w\d)$/.exec(v)?.[1]?.toUpperCase() : undefined)).filter((id): id is string => !!id && !!WORKS[id]);
    return reply({ results: ids.map(oa) });
  }
  if (u.searchParams.has("search")) {
    const per = Number(u.searchParams.get("per-page"));
    const page = Number(u.searchParams.get("page") ?? 1);
    const all = u.searchParams.get("search") === "education" ? ["W1", "W3", "W5"] : [];
    return reply({ meta: { count: all.length }, results: all.slice((page - 1) * per, page * per).map(oa) });
  }
  return reply({ results: [] });
};
const net = { fetcher: fake, pause: 0 };
const workspace = () => mkdtempSync(join(tmpdir(), "urt-bib-"));
const NOW = new Date("2026-01-02T03:04:05Z");

/** The six papers as the analysis sees them (read through the cache code, so the parsing is tested too). */
async function papers(): Promise<BibPaper[]> {
  const ws = workspace();
  const r = await readRecords(ws, ["W1", "W2", "W3", "W4", "W5", "W6"], { ...net, now: NOW });
  return [...r.records.values()].map((rec) => ({ ...rec, authorKeywords: [] }));
}

const edge = (map: BibMap, a: string, b: string) => map.edges.find((e) => (e.source === a && e.target === b) || (e.source === b && e.target === a));
const node = (map: BibMap, id: string) => map.nodes.find((nd) => nd.id === id)!;

// ---------- reading and the cache ----------

test("records are read from OpenAlex once, then from the cache, with fetched_at", async () => {
  requests = [];
  const ws = workspace();
  const first = await readRecords(ws, ["W1", "doi:10.1000/w2", "W404"], { ...net, now: NOW });
  assert.equal(first.fetched, 2);
  assert.deepEqual(first.notFound, ["W404"]);
  assert.equal(first.records.get("W1")!.authors.length, 3);
  assert.equal(first.records.get("doi:10.1000/w2")!.id, "W2", "a record asked for by DOI is found under that name");
  assert.equal(first.records.get("W1")!.authors[0]!.id, "A1");
  const before = requests.length;
  const again = await readRecords(ws, ["W1", "doi:10.1000/w2"], { ...net });
  assert.equal(requests.length, before, "no request for cached papers");
  assert.equal(again.fromCache, 2);
  assert.equal(again.fetched_at, NOW.toISOString());
  const refreshed = await readRecords(ws, ["W1"], { ...net, refresh: true, now: new Date("2026-02-01T00:00:00Z") });
  assert.equal(refreshed.fetched, 1);
  assert.equal(refreshed.fetched_at, "2026-02-01T00:00:00.000Z");
  assert.ok(existsSync(join(bibliometricsDir(ws), "cache", "records.json")));
});

test("offline reads the cache only and counts what it lacks", async () => {
  requests = [];
  const ws = workspace();
  const r = await readRecords(ws, ["W1"], { ...net, offline: true });
  assert.equal(r.notRead, 1);
  assert.equal(requests.length, 0);
});

test("a record keeps authors, institutions, keywords, topics and yearly counts", async () => {
  const p = (await papers()).find((x) => x.id === "W1")!;
  assert.deepEqual(p.authors.map((a) => a.name), ["Ann Alder", "Bo Birch", "Cy Cedar"]);
  assert.deepEqual(p.authors[2]!.institutions, [{ id: "I2", name: "University of Y", country: "FR" }]);
  assert.deepEqual(p.keywords, ["Machine Learning", "Education"]);
  assert.deepEqual(p.countsByYear, [{ year: 2023, citations: 3 }, { year: 2024, citations: 4 }]);
  assert.equal(p.doi, "10.1000/w1");
  assert.equal((await papers()).find((x) => x.id === "W6")!.citations, -1);
});

test("a search is saved with the ids it found, and opens again offline", async () => {
  requests = [];
  const ws = workspace();
  const s = await runSearch(ws, { title: "Education papers", query: "education" }, { ...net, cap: 2, now: NOW });
  assert.equal(s.id, "education-papers");
  assert.deepEqual(s.ids, ["W1", "W3"]);
  assert.equal(s.total, 3, "OpenAlex says three match; the cap cut two off");
  assert.equal(readSearch(ws, s.id).query, "education");
  const sent = requests.map((r) => new URL(r).searchParams.get("search")).filter(Boolean);
  assert.deepEqual(sent, ["education"], "only the search words are sent");
  const before = requests.length;
  const { papers: got, coverage } = await loadPapers(ws, { kind: "search", id: s.id }, { ...net, offline: true });
  assert.equal(requests.length, before);
  assert.deepEqual(got.map((p) => p.id).sort(), ["W1", "W3"]);
  assert.match(coverage.line, /the best 2 of 3 matches/);
  assert.equal(listSearches(ws).length, 1);
  const second = await runSearch(ws, { title: "Education papers", query: "education" }, { ...net, now: NOW });
  assert.equal(second.id, "education-papers-2");
  deleteSearch(ws, s.id);
  assert.equal(listSearches(ws).length, 1);
});

test("the library is an input: a collection or a tag, with the author keywords it holds and a list of works OpenAlex cannot be asked about", async () => {
  requests = [];
  const ws = workspace();
  const lib = openLibrary(ws);
  try {
    const a = lib.addWork({ title: "Machine learning for education", doi: "10.1000/W1", extra: { keywords: "Authors one; Authors two" } }).id;
    const b = lib.addWork({ title: "Learning analytics at scale", doi: "10.1000/w2" }).id;
    const c = lib.addWork({ title: "No identifier at all" }).id;
    lib.addToCollection(a, "Study");
    lib.addToCollection(c, "Study");
    lib.addTag(b, "later");
    const sel = selectLibraryWorks(lib, { collection: "Study" });
    assert.deepEqual([...sel.refs.keys()], ["doi:10.1000/w1"]);
    assert.deepEqual(sel.skipped, ["No identifier at all"]);
    assert.deepEqual(sel.refs.get("doi:10.1000/w1"), ["Authors one", "Authors two"]);

    const { papers: got, coverage } = await loadPapers(ws, { kind: "library", collection: "Study" }, { ...net, lib, now: NOW });
    assert.equal(got.length, 1);
    assert.deepEqual(got[0]!.authorKeywords, ["Authors one", "Authors two"]);
    assert.equal(coverage.requested, 2);
    assert.equal(coverage.skipped.length, 1);
    assert.match(coverage.line, /no DOI, PMID or arXiv id/);
    // only DOIs go out, never titles
    const sent = requests.map((r) => new URL(r).searchParams.get("filter")).filter(Boolean);
    assert.deepEqual(sent, ["doi:10.1000/w1"]);

    const tagged = await loadPapers(ws, { kind: "library", tag: "later" }, { ...net, lib });
    assert.deepEqual(tagged.papers.map((p) => p.id), ["W2"]);
    const capped = await loadPapers(ws, { kind: "library" }, { ...net, lib, cap: 1 });
    assert.equal(capped.coverage.beyondCap, 1);
    assert.equal(capped.papers.length, 1);
    assert.match(capped.coverage.line, /cap is 1/);
  } finally {
    lib.close();
  }
});

// ---------- co-authorship ----------

test("co-authorship, full counting, matches the hand count", async () => {
  const map = coauthorMap(await papers(), { counting: "full", layoutSeed: 1 });
  // Ann: P1 P2 P3 P5 = 4   Bo: P1 P2 P4 P5 = 4   Cy: P1 P4 P5 = 3   Dee (no id): P4 P5 = 2
  assert.deepEqual(map.nodes.map((nd) => [nd.label, nd.papers, nd.weight]), [["Ann Alder", 4, 4], ["Bo Birch", 4, 4], ["Cy Cedar", 3, 3], ["Dee Dahl", 2, 2]]);
  assert.equal(node(map, "A1").citations, 10 + 20 + 5 + 2);
  assert.equal(edge(map, "A1", "A2")!.weight, 3, "P1 P2 P5");
  assert.equal(edge(map, "A1", "A3")!.weight, 2);
  assert.equal(edge(map, "A2", "A3")!.weight, 3, "P1 P4 P5");
  assert.equal(edge(map, "A1", "n:dee dahl")!.weight, 1);
  assert.equal(edge(map, "A2", "n:dee dahl")!.weight, 2);
  assert.equal(map.edges.length, 6);
  assert.equal(map.counts.papersUsed, 4, "P1 P2 P4 P5 make ties");
  assert.match(map.notes.join(" "), /1 single-author paper/);
  assert.match(map.notes.join(" "), /1 have no author list/);
});

test("co-authorship, fractional counting, matches the hand count", async () => {
  const map = coauthorMap(await papers(), { counting: "fractional" });
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);
  // Ann: 1/3 + 1/2 + 1 + 1/4   Bo: 1/3 + 1/2 + 1/3 + 1/4   Cy: 1/3 + 1/3 + 1/4   Dee: 1/3 + 1/4
  near(node(map, "A1").weight, 2.083333);
  near(node(map, "A2").weight, 1.416667);
  near(node(map, "A3").weight, 0.916667);
  near(node(map, "n:dee dahl").weight, 0.583333);
  // a pair gets 1/(n-1) from a paper of n authors: P1 1/2, P2 1, P4 1/2, P5 1/3
  near(edge(map, "A1", "A2")!.weight, 0.5 + 1 + 1 / 3);
  near(edge(map, "A1", "A3")!.weight, 0.5 + 1 / 3);
  near(edge(map, "A2", "A3")!.weight, 0.5 + 0.5 + 1 / 3);
  near(edge(map, "A1", "n:dee dahl")!.weight, 1 / 3);
  assert.equal(edge(map, "A1", "A2")!.papers, 3, "papers in common stay whole numbers");
  // what Ann's ties receive from P5 (three pairs of 1/3) adds up to the whole paper
  near(3 * (1 / 3), 1);
});

test("thresholds: minimum papers, minimum tie, most nodes, authors per paper", async () => {
  const all = await papers();
  const two = coauthorMap(all, { minPapers: 3 });
  assert.deepEqual(two.nodes.map((nd) => nd.id).sort(), ["A1", "A2", "A3"], "Dee has 2 papers");
  assert.equal(two.edges.length, 3);

  const strong = coauthorMap(all, { minLink: 3 });
  assert.deepEqual(strong.edges.map((e) => `${e.source}-${e.target}`).sort(), ["A1-A2", "A2-A3"]);
  assert.deepEqual(strong.nodes.map((nd) => nd.id).sort(), ["A1", "A2", "A3"], "nodes with no tie left are dropped");
  assert.equal(strong.counts.isolatedDropped, 1);
  assert.equal(coauthorMap(all, { minLink: 3, dropIsolated: false }).nodes.length, 4);

  const top = coauthorMap(all, { maxNodes: 2 });
  assert.deepEqual(top.nodes.map((nd) => nd.id), ["A1", "A2"], "the biggest two; Ann and Bo tie on weight and papers, so the id decides");
  assert.equal(top.edges.length, 1);

  const small = coauthorMap(all, { maxAuthors: 3 });
  assert.equal(small.counts.papersIgnored, 1, "P5 has four authors");
  assert.equal(edge(small, "A1", "A2")!.weight, 2, "P1 and P2 only");
  assert.equal(edge(small, "A1", "n:dee dahl"), undefined);
  assert.equal(node(small, "A1").papers, 3, "P1 P2 P3");
});

test("two people with the same name are two nodes when OpenAlex has two ids", () => {
  const rec = (id: string, authors: { id: string; name: string }[]): BibPaper => ({ id, title: id, year: 2020, doi: "", venue: "", citations: 0, authors: authors.map((a) => ({ ...a, institutions: [] })), authorsTruncated: false, keywords: [], topics: [], countsByYear: [], authorKeywords: [] });
  const map = coauthorMap([rec("W1", [{ id: "A1", name: "J. Smith" }, { id: "A2", name: "Pat Poplar" }]), rec("W2", [{ id: "A9", name: "J. Smith" }, { id: "A2", name: "Pat Poplar" }])]);
  assert.equal(map.nodes.filter((nd) => nd.label === "J. Smith").length, 2);
  assert.equal(map.nodes.length, 3);
});

test("the same papers give the same map", async () => {
  const p = await papers();
  assert.deepEqual(coauthorMap(p), coauthorMap(p));
  assert.deepEqual(keywordMap(p), keywordMap(p));
});

// ---------- keywords ----------

test("keyword spellings that differ in case, accents or hyphens are one keyword", () => {
  assert.equal(keywordKey("Machine-Learning"), keywordKey("machine learning"));
  assert.equal(keywordKey("Éducation"), keywordKey("education"));
  assert.equal(keywordKey("C++"), "c++");
});

test("keyword co-occurrence, full counting, without synonyms", async () => {
  const all = await papers();
  const map = keywordMap(all, { minPapers: 1, dropIsolated: false });
  // keywords: P1 {machine learning, education}  P2 {machine learning, learning analytics}  P3 {education}  P4 topics {pedagogy}  P5 {ml, education}
  const byLabel = (l: string) => map.nodes.find((nd) => nd.label.toLowerCase() === l)!;
  assert.equal(byLabel("machine learning").papers, 2);
  assert.equal(byLabel("education").papers, 3);
  assert.equal(byLabel("ml").papers, 1);
  assert.equal(byLabel("pedagogy").papers, 1, "no keywords on P4, so its topic is used");
  assert.equal(edge(map, "machine learning", "education")!.weight, 1);
  assert.equal(edge(map, "ml", "education")!.weight, 1);
  assert.equal(edge(map, "learning analytics", "machine learning")!.weight, 1);
  assert.equal(map.edges.length, 3);
  assert.equal(keywordMap(all, { minPapers: 1 }).nodes.some((nd) => nd.label === "Pedagogy"), false, "an isolated keyword is not drawn");
  assert.equal(map.counts.candidates, 5);
});

test("synonyms merge keywords and the count changes with them", async () => {
  const text = "# merge the short form\nMachine learning = ML; machine-learning\nbad line without an equals sign";
  const syn = parseSynonyms(text);
  assert.equal(syn.groups, 1);
  assert.deepEqual(syn.problems, ["bad line without an equals sign"]);
  const map = keywordMap(await papers(), { minPapers: 1, synonyms: text });
  const ml = map.nodes.find((nd) => nd.label === "Machine learning")!;
  assert.equal(ml.papers, 3, "P1, P2 and P5 (as ML)");
  assert.equal(map.nodes.some((nd) => nd.label === "ML"), false);
  assert.equal(edge(map, "machine learning", "education")!.weight, 2, "P1 and P5");
  assert.equal(map.method.synonyms, 1);
  assert.match(map.notes.join(" "), /1 synonym group merged/);
  assert.match(map.notes.join(" "), /1 line of the synonym list could not be read/);
});

test("a paper that lists two spellings of one keyword counts it once", () => {
  const p: BibPaper = { id: "W1", title: "t", year: 2020, doi: "", venue: "", citations: 0, authors: [], authorsTruncated: false, keywords: ["Deep Learning", "deep-learning", "Vision"], topics: [], countsByYear: [], authorKeywords: [] };
  const q: BibPaper = { ...p, id: "W2", keywords: ["deep learning", "Vision"] };
  const map = keywordMap([p, q], { minPapers: 1 });
  assert.equal(map.nodes.find((nd) => keywordKey(nd.label) === "deep learning")!.papers, 2);
  assert.equal(edge(map, "deep learning", "vision")!.weight, 2);
});

test("keyword thresholds and the keyword source", async () => {
  const all = await papers();
  assert.equal(keywordMap(all).nodes.length, 2, "by default a keyword needs two papers: machine learning and education");
  const withLib = all.map((p) => (p.id === "W3" ? { ...p, authorKeywords: ["Education", "Own words"] } : p));
  const own = keywordMap(withLib, { keywordSource: "auto", minPapers: 1, dropIsolated: false });
  assert.ok(own.nodes.some((nd) => nd.label === "Own words"), "the authors' keywords are used where the library has them");
  const onlyAuthors = keywordMap(withLib, { keywordSource: "author", minPapers: 1 });
  assert.deepEqual(onlyAuthors.nodes.map((nd) => nd.label).sort(), ["Education", "Own words"]);
  const topics = keywordMap(all, { keywordSource: "topics", minPapers: 1, dropIsolated: false });
  assert.deepEqual(topics.nodes.map((nd) => nd.label).sort(), ["Education technology", "Pedagogy"]);
});

test("keyword fractional counting: a paper with k keywords counts 1/k each and 1/(k-1) for each pair", async () => {
  const map = keywordMap(await papers(), { counting: "fractional", minPapers: 1, synonyms: "Machine learning = ML" });
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);
  // education: P1 1/2, P3 1, P5 1/2 = 2        machine learning: P1 1/2, P2 1/2, P5 1/2 = 1.5
  near(map.nodes.find((nd) => nd.label === "education" || nd.label === "Education")!.weight, 2);
  near(map.nodes.find((nd) => nd.label === "Machine learning")!.weight, 1.5);
  near(edge(map, "machine learning", "education")!.weight, 2); // two papers with two keywords each: 1 + 1
});

// ---------- tables ----------

test("top tables, full counting", async () => {
  const t = topTables(await papers(), { counting: "full", limit: 10 });
  assert.deepEqual(t.authors.map((r) => [r.name, r.papers, r.count, r.citations]), [["Bo Birch", 4, 4, 40], ["Ann Alder", 4, 4, 37], ["Cy Cedar", 3, 3, 20], ["Dee Dahl", 2, 2, 10]], "ties on count and papers go to the more cited");
  assert.equal(t.authors[0]!.id, "A2");
  assert.equal(t.authors.find((r) => r.name === "Dee Dahl")!.id, "", "no id");
  assert.deepEqual(t.venues.map((r) => [r.name, r.papers]), [["Journal Alpha", 3], ["Journal Beta", 2]], "'journal alpha' is the same venue");
  assert.deepEqual(t.institutions.map((r) => [r.name, r.count]), [["University of X", 5], ["University of Y", 3]]);
  assert.deepEqual(t.countries.map((r) => [r.id, r.name, r.count]), [["DE", "Germany", 5], ["FR", "France", 3]]);
  assert.deepEqual(t.keywords.map((r) => [r.name, r.papers]).slice(0, 2), [["Education", 3], ["Machine Learning", 2]]);
});

test("top tables, fractional counting", async () => {
  const t = topTables(await papers(), { counting: "fractional" });
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);
  near(t.authors.find((r) => r.id === "A1")!.count, 2.083333);
  assert.equal(t.authors.find((r) => r.id === "A1")!.papers, 4);
  // University of X: P1 1/2, P2 1, P3 1, P4 1/2, P5 1/2
  near(t.institutions.find((r) => r.id === "I1")!.count, 3.5);
  near(t.institutions.find((r) => r.id === "I2")!.count, 1.5);
  assert.equal(t.venues.find((r) => r.name === "Journal Alpha")!.count, 3, "a paper has one venue");
});

test("citations by year: papers published and citations received", async () => {
  const y = citationsByYear(await papers());
  assert.deepEqual(y.rows, [
    { year: 2020, papers: 1, citations: 0 },
    { year: 2021, papers: 2, citations: 0 },
    { year: 2022, papers: 2, citations: 0 },
    { year: 2023, papers: 1, citations: 8 },
    { year: 2024, papers: 0, citations: 11 },
  ]);
  assert.equal(y.withCounts, 3);
  assert.deepEqual(y.countYears, [2023, 2024]);
  assert.deepEqual(citationsByYear([]).rows, []);
  assert.equal(citationsByYear(await papers(), { from: 2022, to: 2023 }).rows.length, 2);
});

// ---------- exports ----------

/** A small CSV reader (quotes, doubled quotes, commas and line breaks inside quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cur += '"', i++);
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") (row.push(cur), (cur = ""));
    else if (ch === "\r") continue;
    else if (ch === "\n") (row.push(cur), rows.push(row), (row = []), (cur = ""));
    else cur += ch;
  }
  if (cur || row.length) (row.push(cur), rows.push(row));
  return rows;
}

test("nodes and edges CSV parse back to the map", async () => {
  const map = coauthorMap(await papers());
  const nodes = parseCsv(bibNodesCsv(map));
  assert.deepEqual(nodes[0], ["id", "label", "papers", "weight", "citations", "cluster", "x", "y"]);
  assert.equal(nodes.length, map.nodes.length + 1);
  assert.equal(nodes[1]![1], "Ann Alder");
  const edges = parseCsv(bibEdgesCsv(map));
  assert.deepEqual(edges[0], ["source", "target", "source_label", "target_label", "weight", "papers"]);
  assert.equal(edges.length, map.edges.length + 1);
  assert.ok(edges.slice(1).every((r) => r.length === 6 && Number(r[4]) > 0));
  const tricky = bibTableCsv([{ id: "", name: 'Smith, "J."', papers: 1, count: 1, citations: 0 }], "author");
  assert.deepEqual(parseCsv(tricky)[1], ['Smith, "J."', "", "1", "1", "0"]);
  assert.deepEqual(parseCsv(bibYearsCsv(citationsByYear([]))), [["year", "papers", "citations_received"]]);
});

/** Not a full XML parser: it checks the document is well formed (tags nest and attribute values are quoted) and returns the elements. */
function parseXml(text: string) {
  const stack: string[] = [];
  const elements: { name: string; attrs: Record<string, string>; text: string }[] = [];
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<\?xml[^>]*\?>|([^<]+)/g;
  for (const m of text.matchAll(tag)) {
    if (m[5] !== undefined) {
      assert.ok(!/[&](?!(?:amp|lt|gt|quot|apos);)/.test(m[5]), `bad entity in text: ${m[5]}`);
      if (elements.length && stack.length) elements[elements.length - 1]!.text += m[5];
      continue;
    }
    if (m[2] === undefined) continue; // the XML declaration
    if (m[1]) assert.equal(stack.pop(), m[2], `closing ${m[2]} does not match`);
    else {
      const attrs = Object.fromEntries([...m[3]!.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]));
      elements.push({ name: m[2], attrs, text: "" });
      if (!m[4]) stack.push(m[2]);
    }
  }
  assert.deepEqual(stack, [], "every tag is closed");
  return elements;
}

test("GraphML is well formed, undirected, and holds every node and edge with its weight", async () => {
  const map = coauthorMap(await papers());
  const xml = bibGraphml(map);
  const els = parseXml(xml);
  assert.equal(els.find((e) => e.name === "graph")!.attrs.edgedefault, "undirected");
  const nodes = els.filter((e) => e.name === "node");
  const edges = els.filter((e) => e.name === "edge");
  assert.equal(nodes.length, map.nodes.length);
  assert.equal(edges.length, map.edges.length);
  const ids = new Set(nodes.map((n) => n.attrs.id));
  assert.ok(edges.every((e) => ids.has(e.attrs.source!) && ids.has(e.attrs.target!)));
  const keyIds = new Set(els.filter((e) => e.name === "key").map((e) => e.attrs.id));
  assert.ok(els.filter((e) => e.name === "data").every((d) => keyIds.has(d.attrs.key!)), "every data element names a declared key");
  assert.ok(els.some((e) => e.name === "key" && e.attrs["for"] === "edge" && e.attrs["attr.name"] === "weight" && e.attrs["attr.type"] === "double"));
  const first = xml.match(/<edge id="e0" source="([^"]+)" target="([^"]+)"><data key="weight">([\d.]+)</)!;
  assert.equal(Number(first[3]), map.edges[0]!.weight);
});

test("GraphML and SVG escape names", () => {
  const map: BibMap = {
    method: { map: "coauthors", counting: "full", minPapers: 1, minLink: 0, maxNodes: 10, maxAuthors: 25, keywordSource: "auto", synonyms: 0 },
    nodes: [{ id: "A1", label: 'R&D <"Lab"> \u0001', papers: 1, weight: 1, citations: 0, cluster: 0, x: 0, y: 0 }, { id: "A2", label: "B", papers: 1, weight: 1, citations: 0, cluster: 0, x: 80, y: 0 }],
    edges: [{ source: "A1", target: "A2", weight: 1, papers: 1 }],
    clusters: { count: 1, modularity: 0 },
    counts: { papersUsed: 1, papersIgnored: 0, candidates: 2, drawn: 2, isolatedDropped: 0 },
    notes: [],
  };
  const els = parseXml(bibGraphml(map));
  assert.equal(els.filter((e) => e.name === "node").length, 2);
  assert.equal(els.find((e) => e.name === "data" && e.text.startsWith("R&"))!.text, 'R&amp;D &lt;&quot;Lab&quot;&gt; ');
  assert.ok(parseXml(bibMapSvg(map, "Authors & <more>")).length > 5);
});

test("VOSviewer files: a map file and a network file whose ids agree", async () => {
  const map = coauthorMap(await papers());
  const { map: mapFile, network } = bibVosviewerFiles(map);
  const lines = mapFile.trimEnd().split("\n").map((l) => l.split("\t"));
  assert.deepEqual(lines[0], ["id", "label", "x", "y", "cluster", "weight<Documents>", "weight<Citations>"]);
  assert.equal(lines.length, map.nodes.length + 1);
  assert.deepEqual(lines.slice(1).map((l) => Number(l[0])), map.nodes.map((_, i) => i + 1));
  assert.ok(lines.slice(1).every((l) => l.length === 7 && Number(l[2]) >= -1 && Number(l[2]) <= 1 && Number(l[3]) >= -1 && Number(l[3]) <= 1 && Number(l[4]) >= 1));
  assert.equal(lines[1]![1], "Ann Alder");
  assert.equal(lines[1]![5], "4");
  const ties = network.trimEnd().split("\n").map((l) => l.split("\t"));
  assert.equal(ties.length, map.edges.length);
  const ids = new Set(lines.slice(1).map((l) => l[0]));
  assert.ok(ties.every((t) => t.length === 3 && ids.has(t[0]!) && ids.has(t[1]!) && Number(t[2]) > 0));
  // ids 1 (Ann) and 2 (Bo) share three papers
  assert.ok(ties.some((t) => t[0] === "1" && t[1] === "2" && t[2] === "3"));
  assert.equal(bibVosviewerFiles({ ...map, nodes: [], edges: [] }).network, "");
});

test("the SVG of a map and of the years is well formed and says how it was made", async () => {
  const p = await papers();
  const map = coauthorMap(p, { counting: "fractional" });
  const els = parseXml(bibMapSvg(map, "Test"));
  assert.equal(els.filter((e) => e.name === "circle").length, map.nodes.length);
  assert.equal(els.filter((e) => e.name === "line").length, map.edges.length);
  assert.match(bibMapSvg(map, "Test"), /fractional counting/);
  const years = parseXml(bibYearsSvg(citationsByYear(p), "By year"));
  assert.equal(years.filter((e) => e.name === "rect").length, 6, "the background and five bars");
  assert.equal(bibMapSvg(coauthorMap([]), "Empty").startsWith("<svg"), true);
});

test("the coverage line names what is missing", async () => {
  const ws = workspace();
  const lib = openLibrary(ws);
  try {
    lib.addWork({ title: "Machine learning for education", doi: "10.1000/w1" });
    lib.addWork({ title: "Not in OpenAlex", doi: "10.1000/w9" });
    lib.addWork({ title: "Neither id nor anything" });
    const { coverage } = await loadPapers(ws, { kind: "library" }, { ...net, lib, now: NOW });
    assert.equal(coverage.found, 1);
    assert.deepEqual(coverage.notFound, ["doi:10.1000/w9"]);
    assert.equal(coverage.authorsWithoutId, 0);
    assert.match(coverage.line, /3 papers asked for, 1 found in OpenAlex/);
    assert.match(coverage.line, /1 not found/);
    assert.match(coverage.line, /Keywords come from 0 papers by the authors, 1 from OpenAlex keywords/);
  } finally {
    lib.close();
  }
  assert.ok(readFileSync(join(bibliometricsDir(ws), "cache", "records.json"), "utf8").includes("fetched_at"));
});

// ---------- settings and exports by name ----------

test("an analysis from a saved search runs offline and every export has a name, a type and a body", async () => {
  const ws = workspace();
  const saved = await runSearch(ws, { title: "Education", query: "education" }, { ...net, now: NOW });
  requests = [];
  const result = await analyseInput(ws, { input: { kind: "search", id: saved.id }, map: "keywords", minPapers: 1, counting: "fractional", synonyms: "Machine learning = ML" }, { offline: true });
  assert.equal(requests.length, 0);
  assert.equal(result.coverage.found, 3);
  assert.equal(result.map.method.map, "keywords");
  assert.equal(result.map.method.counting, "fractional");
  assert.equal(result.tables.counting, "fractional");
  for (const what of ["nodes", "edges", "graphml", "vos-map", "vos-network", "svg", "authors", "venues", "keywords", "institutions", "countries", "years", "years-svg"]) {
    const f = bibExport(result, what, "My study");
    assert.match(f.name, /^my-study-/);
    assert.ok(f.type.length > 0);
    assert.equal(typeof f.body, "string");
  }
  assert.throws(() => bibExport(result, "pdf"), /Unknown export/);
});

test("settings in a download link give the same settings as the page used", () => {
  const s = settingsFromQuery(new URLSearchParams("kind=library&collection=Reviews%2FSleep&map=keywords&counting=fractional&minPapers=3&synonyms=a%20%3D%20b&keywordSource=topics"));
  assert.deepEqual(s.input, { kind: "library", collection: "Reviews/Sleep" });
  assert.equal(s.map, "keywords");
  assert.equal(s.counting, "fractional");
  assert.equal(s.minPapers, 3);
  assert.equal(s.synonyms, "a = b");
  assert.equal(s.keywordSource, "topics");
  assert.deepEqual(settingsFromQuery(new URLSearchParams("kind=search&search=my-search")).input, { kind: "search", id: "my-search" });
  assert.equal(settingsFromQuery(new URLSearchParams("")).map, "coauthors", "defaults");
  assert.throws(() => settingsFromQuery(new URLSearchParams("counting=half")));
});

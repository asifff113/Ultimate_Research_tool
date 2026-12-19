import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addWorksToLibrary, findRelated, getOpenAlexCitedBy, getOpenAlexReferences, getOpenAlexRelated, libraryAddSummary, openAlexRef, readSearchLog,
  renderSearchLog, searchCoverage, snowball, type Work,
} from "../src/literature.ts";
import { openLibrary } from "../src/library/index.ts";
import { USER_AGENT, type Fetcher } from "../src/scholar.ts";

const oa = (n: number, title: string, extra: Record<string, unknown> = {}) => ({
  id: `https://openalex.org/W${n}`, doi: `https://doi.org/10.1000/w${n}`, title, publication_year: 2015 + n, cited_by_count: n * 10,
  authorships: [{ author: { display_name: `Author ${n}` } }], primary_location: { source: { display_name: "Journal of Tests" } }, type: "article", ...extra,
});
const A = oa(1, "Alpha study of sleep");
const B = oa(2, "Beta study of memory");
const C = oa(3, "Gamma study of attention", { open_access: { oa_url: "https://example.org/gamma.pdf" } });
const D = oa(4, "Delta study of focus");
const BY_ID: Record<string, unknown> = { W1: A, W2: B, W3: C, W4: D };

// A tiny fake OpenAlex: W9 is the seed paper; it cites W1 and W2, is related to W2 and W3, and W4 cites it.
const seedLinks = { id: "https://openalex.org/W9", referenced_works: ["https://openalex.org/W1", "https://openalex.org/W2"], related_works: ["https://openalex.org/W2", "https://openalex.org/W3"] };
let requests: { url: string; agent: string; key?: string }[] = [];
const fake: Fetcher = async (url, init) => {
  requests.push({ url, agent: init.headers["user-agent"]!, key: init.headers["x-api-key"] });
  const ok = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } });
  if (url.includes("api.semanticscholar.org")) return ok({ data: [] });
  if (/\/works\/(doi:|pmid:|W9)/.test(url)) return /doi:10\.1000\/seed|W9/.test(url) ? ok(seedLinks) : { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  const filter = /filter=([^&]+)/.exec(url)?.[1] ?? "";
  if (filter.startsWith("cites:")) return ok({ meta: { count: 1 }, results: filter === "cites:W9" ? [D] : [] });
  if (filter.startsWith("openalex:")) return ok({ results: filter.slice(9).split("|").map((id) => BY_ID[id]).filter(Boolean) });
  return ok({ results: [] });
};
const base = { fetcher: fake, pause: 0 };
const seed: Work = { id: "doi:10.1000/seed", title: "The seed paper on learning", authors: ["Seed Author"], year: "2020", venue: "", doi: "10.1000/seed", arxiv: "", url: "", abstract: "", citations: 5, type: "article", topic: "", retracted: false, openAccess: "", sources: ["openalex"], foundBy: ["topic"] };

test("a paper is named to OpenAlex by its id, DOI, arXiv id, PMID or PMCID", () => {
  assert.equal(openAlexRef("openalex:W123"), "W123");
  assert.equal(openAlexRef("doi:10.1000/ABC"), "doi:10.1000/abc");
  assert.equal(openAlexRef("arxiv:2101.00001"), "doi:10.48550/arxiv.2101.00001");
  assert.equal(openAlexRef("pmid:31415"), "pmid:31415");
  assert.equal(openAlexRef({ id: "s2:abc", doi: "10.5/x", arxiv: "", pmid: "", pmcid: "" }), "doi:10.5/x");
  assert.equal(openAlexRef("s2:abcdef"), "");
});

test("the references of a paper are looked up by the ids OpenAlex lists, politely", async () => {
  requests = [];
  const works = await getOpenAlexReferences("doi:10.1000/seed", base);
  assert.deepEqual(works.map((w) => w.title), ["Alpha study of sleep", "Beta study of memory"]);
  assert.deepEqual(works[0]!.sources, ["openalex"]);
  assert.deepEqual(works[0]!.foundBy, ["references"]);
  assert.equal(works[0]!.id, "doi:10.1000/w1");
  assert.match(requests[0]!.url, /^https:\/\/api\.openalex\.org\/works\/doi:10\.1000\/seed\?select=id,referenced_works,related_works/);
  assert.match(requests[1]!.url, /works\?filter=openalex:W1\|W2&per-page=2/);
  assert.ok(requests.every((r) => r.agent === USER_AGENT));
});

test("cited-by uses the cites: filter, and related works use related_works", async () => {
  requests = [];
  const citing = await getOpenAlexCitedBy("doi:10.1000/seed", { ...base, label: "x" });
  assert.deepEqual(citing.map((w) => [w.title, w.foundBy]), [["Delta study of focus", ["x"]]]);
  assert.match(requests.at(-1)!.url, /works\?filter=cites:W9&sort=cited_by_count:desc&per-page=50/);
  requests = [];
  await getOpenAlexCitedBy("openalex:W9", base);
  assert.equal(requests.length, 1, "an OpenAlex id needs no lookup first");
  const related = await getOpenAlexRelated("doi:10.1000/seed", base);
  assert.deepEqual(related.map((w) => w.title), ["Beta study of memory", "Gamma study of attention"]);
  assert.equal(related[1]!.oaUrl, "https://example.org/gamma.pdf");
});

test("a list longer than the limit is cut, and says so; a paper OpenAlex cannot name is an error", async () => {
  const cuts: [number, number][] = [];
  const one = await getOpenAlexReferences("doi:10.1000/seed", { ...base, limit: 1, onCut: (a, b) => cuts.push([a, b]) });
  assert.equal(one.length, 1);
  assert.deepEqual(cuts, [[1, 2]]);
  await assert.rejects(getOpenAlexReferences("s2:abc", base), /needs a DOI/);
  await assert.rejects(getOpenAlexReferences("doi:10.1000/nobody", base), /does not know this paper/);
});

test("related papers merge, say why each appeared, and never call Semantic Scholar without being asked", async () => {
  requests = [];
  const r = await findRelated([seed], base);
  assert.ok(requests.every((x) => !x.url.includes("semanticscholar")));
  const byTitle = new Map(r.items.map((i) => [i.work.title, i]));
  assert.deepEqual(byTitle.get("Beta study of memory")!.why.map((w) => w.kind), ["references", "related"], "one entry, two reasons");
  assert.equal(byTitle.get("Alpha study of sleep")!.why[0]!.text, "cited by “The seed paper on learning”");
  assert.equal(byTitle.get("Delta study of focus")!.why[0]!.text, "cites “The seed paper on learning”");
  assert.equal(byTitle.get("Gamma study of attention")!.why[0]!.text, "related to “The seed paper on learning”");
  assert.deepEqual(r.sources, ["openalex"]);
  assert.equal(r.runs.length, 3);
});

test("with a Semantic Scholar key asked for, its recommendations and citation contexts are added and labelled", async () => {
  const s2: Fetcher = async (url, init) => {
    if (!url.includes("semanticscholar")) return fake(url, init);
    const ok = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } });
    if (url.includes("/citations")) return ok({ data: [{ contexts: ["Delta built on the seed's method."], intents: ["methodology"], isInfluential: true, citingPaper: { paperId: "p4", externalIds: { DOI: "10.1000/w4" }, title: "Delta study of focus", year: 2019 } }] });
    if (url.includes("/references")) return ok({ data: [] });
    return ok({ recommendedPapers: [{ paperId: "p7", title: "Epsilon study of habits", year: 2021, authors: [{ name: "E. Author" }] }] });
  };
  const r = await findRelated([seed], { ...base, fetcher: s2, semanticScholar: true });
  assert.deepEqual(r.sources, ["openalex", "semanticscholar"]);
  const delta = r.items.find((i) => i.work.title === "Delta study of focus")!;
  assert.deepEqual(delta.contexts, ["Delta built on the seed's method."]);
  assert.equal(delta.influential, true);
  assert.deepEqual(delta.work.sources, ["openalex", "semanticscholar"]);
  assert.equal(delta.why.length, 1, "the same reason from two databases is one reason");
  const eps = r.items.find((i) => i.work.title === "Epsilon study of habits")!;
  assert.equal(eps.why[0]!.text, "recommended by Semantic Scholar for “The seed paper on learning”");
  assert.deepEqual(eps.work.sources, ["semanticscholar"]);
});

test("one source failing is a note, not a failure", async () => {
  const half: Fetcher = async (url, init) => (url.includes("filter=cites") ? { ok: false, status: 500, text: async () => "", headers: { get: () => null } } : fake(url, init));
  const r = await findRelated([seed], { ...base, fetcher: half });
  assert.ok(r.notes.some((n) => /OpenAlex, citations of “The seed paper on learning”/.test(n)));
  assert.equal(r.items.length, 3);
  assert.equal(r.runs.find((x) => x.label === "citations")!.count, 0);
});

test("snowballing ranks papers by how many of the kept papers point to them", async () => {
  // Seed 2 (W8) cites W2 and W3; seed 1 (W9) cites W1 and W2. So W2 is pointed to twice.
  const links: Record<string, unknown> = { W9: seedLinks, W8: { id: "https://openalex.org/W8", referenced_works: ["https://openalex.org/W2", "https://openalex.org/W3"], related_works: [] } };
  const two: Fetcher = async (url, init) => {
    const own = /\/works\/(W8)\?select/.exec(url)?.[1];
    if (own) return { ok: true, status: 200, text: async () => JSON.stringify(links[own]), headers: { get: () => null } };
    return fake(url, init);
  };
  const second: Work = { ...seed, id: "openalex:W8", doi: "", title: "A second kept paper" };
  const r = await snowball([seed, second], { ...base, fetcher: two });
  // Beta is cited by both kept papers; the rest by one each, the more cited first.
  assert.deepEqual(r.items.map((i) => [i.work.title, i.seedCount]), [["Beta study of memory", 2], ["Delta study of focus", 1], ["Gamma study of attention", 1], ["Alpha study of sleep", 1]]);
  assert.ok(r.items.every((i) => i.why.every((w) => w.kind !== "related")), "related works are not part of snowballing");
  assert.ok(r.items.every((i) => i.work.id !== seed.id && i.work.id !== "openalex:W8"), "the kept papers are not results");
  assert.deepEqual(r.kinds, ["references", "citations"]);
});

test("a lookup is written to the search log for the methods section", async () => {
  const folder = mkdtempSync(join(tmpdir(), "urt-rel-"));
  await findRelated([seed], { ...base, folder });
  const log = readSearchLog(folder);
  assert.equal(log.length, 1);
  assert.deepEqual(log[0]!.filters, { related: "references,citations,related", papers: 1, limit: 40 });
  assert.match(renderSearchLog(folder), /references of doi:10\.1000\/seed/);
});

test("the coverage line names the databases, the date, the counts and the failures", () => {
  const c = searchCoverage({
    createdAt: "2026-12-19T10:00:00.000Z",
    sources: ["openalex", "pubmed", "europepmc"],
    runs: [{ source: "openalex", query: "x", count: 12 }, { source: "pubmed", query: "x", count: 7 }, { source: "europepmc", query: "x", count: 0, error: "www.ebi.ac.uk answered HTTP 500." }],
  });
  assert.equal(c.date, "2026-12-19");
  assert.deepEqual(c.sources.map((s) => [s.name, s.count]), [["OpenAlex", 12], ["PubMed", 7], ["Europe PMC", 0]]);
  assert.match(c.line, /OpenAlex 12, PubMed 7, Europe PMC failed \(www\.ebi\.ac\.uk answered HTTP 500\)/);
  assert.match(c.line, /not in the databases searched on 2026-12-19/);
  assert.equal(searchCoverage({ createdAt: "2026-01-02T00:00:00Z", sources: ["arxiv"], runs: [] }).sources[0]!.count, null, "a search saved before counts were kept");
});

test("works go into the library with their database and time; the second time they merge", () => {
  const workspace = mkdtempSync(join(tmpdir(), "urt-lib-"));
  const one: Work = { ...seed, id: "doi:10.1000/a", doi: "10.1000/a", title: "Alpha study of sleep", sources: ["pubmed", "unpaywall"], pmid: "111", abstract: "", oaUrl: "https://example.org/a.pdf", oaLicence: "cc-by" };
  const two: Work = { ...seed, id: "doi:10.1000/b", doi: "10.1000/b", title: "Beta study of memory", sources: ["europepmc"] };
  const first = addWorksToLibrary(workspace, [one, two], { fetchedAt: "2026-12-19T09:00:00.000Z" });
  assert.deepEqual([first.added, first.alreadyThere], [2, 0]);
  const again = addWorksToLibrary(workspace, [{ ...one, abstract: "Now with an abstract." }, two, { ...seed, id: "doi:10.1000/c", doi: "10.1000/c", title: "Gamma study of attention", sources: ["arxiv"] }]);
  assert.deepEqual([again.added, again.merged, again.unchanged], [1, 1, 1]);
  assert.equal(again.alreadyThere, 2);
  assert.equal(libraryAddSummary(again), "1 added; 2 were already in the library and 1 gained details.");
  const lib = openLibrary(workspace);
  try {
    const stored = lib.listWorks().find((w) => w.doi === "10.1000/a")!;
    assert.equal(stored.source, "pubmed", "Unpaywall only adds a link, so it is not the database");
    assert.equal(stored.fetchedAt, "2026-12-19T09:00:00.000Z");
    assert.equal(stored.abstract, "Now with an abstract.");
    assert.equal(lib.listWorks().find((w) => w.doi === "10.1000/c")!.source, "arxiv");
  } finally {
    lib.close();
  }
});

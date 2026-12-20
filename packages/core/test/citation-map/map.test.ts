import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addMapWorkToLibrary, analyse, buildCitationMap, citedTogether, cocitationCounts, couplingCounts, couplingWith, edgesCsv, fetchSeed, libraryKeys, listMaps, mapSvg, needDetails, nodesCsv,
  openLibrary, pairKey, readMap, saveMap, seedRefsFromLibrary, togetherCsv, type Fetcher, type SeedRecord,
} from "../../src/index.ts";

// A hand-made corner of OpenAlex. W1 and W2 are the seeds.
//   W1 cites W11 W12 W13           W2 cites W12 W13 W14
//   W21 (cites W1, W2, W11, W30)   W22 (W1, W30, W31)   W23 (W1, W30)   W24 (W2, W30, W11)
const WORKS: Record<string, { title: string; year: number; cites: number; refs?: string[]; authors?: string[] }> = {
  W1: { title: "Seed one on spaced practice", year: 2018, cites: 300, refs: ["W11", "W12", "W13"], authors: ["Ann Alder"] },
  W2: { title: "Seed two on retrieval practice", year: 2020, cites: 200, refs: ["W12", "W13", "W14"], authors: ["Bo Birch", "Cy Cedar"] },
  W11: { title: "Early study of the spacing effect", year: 1990, cites: 900 },
  W12: { title: "Memory and the forgetting curve", year: 1985, cites: 4000 },
  W13: { title: "A review of learning strategies", year: 2005, cites: 700 },
  W14: { title: "Testing improves retention", year: 2006, cites: 1200 },
  W21: { title: "Spacing and testing combined", year: 2021, cites: 50, refs: ["W1", "W2", "W11", "W30"] },
  W22: { title: "Classroom spacing trial", year: 2021, cites: 20, refs: ["W1", "W30", "W31"] },
  W23: { title: "Spacing in adults", year: 2022, cites: 10, refs: ["W1", "W30"] },
  W24: { title: "Quizzing in schools", year: 2022, cites: 30, refs: ["W2", "W30", "W11"] },
  W30: { title: "Desirable difficulties in learning", year: 1994, cites: 2500 },
  W31: { title: "A paper cited once with a seed", year: 2000, cites: 5 },
};
const CITING: Record<string, string[]> = { W1: ["W21", "W22", "W23"], W2: ["W21", "W24"] };
const oa = (id: string, withRefs = false) => {
  const w = WORKS[id]!;
  return {
    id: `https://openalex.org/${id}`, doi: `https://doi.org/10.1000/${id.toLowerCase()}`, title: w.title, publication_year: w.year, cited_by_count: w.cites,
    authorships: (w.authors ?? ["Pat Poplar"]).map((display_name) => ({ author: { display_name } })), primary_location: { source: { display_name: "Journal of Tests" } },
    ...(withRefs ? { referenced_works: (w.refs ?? []).map((r) => `https://openalex.org/${r}`) } : {}),
  };
};

let requests: string[] = [];
const fake: Fetcher = async (url) => {
  requests.push(url);
  const reply = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } });
  const seed = /\/works\/(W\d+)\?/.exec(url)?.[1];
  if (seed) return WORKS[seed] ? reply(oa(seed, true)) : { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  const filter = /filter=([^&]+)/.exec(url)?.[1] ?? "";
  if (filter.startsWith("cites:")) {
    const per = Number(/per-page=(\d+)/.exec(url)?.[1] ?? 25);
    const all = (CITING[filter.slice(6)] ?? []).sort((a, b) => WORKS[b]!.cites - WORKS[a]!.cites);
    return reply({ meta: { count: all.length }, results: all.slice(0, per).map((id) => oa(id, true)) });
  }
  if (filter.startsWith("openalex:")) return reply({ results: filter.slice(9).split("|").filter((id) => WORKS[id]).map((id) => oa(id)) });
  return reply({ results: [] });
};
const net = { fetcher: fake, pause: 0 };
const workspace = () => mkdtempSync(join(tmpdir(), "urt-cmap-"));
const NOW = new Date("2026-01-02T03:04:05Z");

// the same graph as plain lists, for the counting functions
const lists = new Map<string, string[]>([["W1", WORKS.W1!.refs!], ["W2", WORKS.W2!.refs!], ["W21", WORKS.W21!.refs!], ["W22", WORKS.W22!.refs!], ["W23", WORKS.W23!.refs!], ["W24", WORKS.W24!.refs!]]);

test("co-citation counts the papers that list both works", () => {
  const c = cocitationCounts(lists);
  assert.equal(c.get(pairKey("W1", "W2")), 1, "only W21 cites both seeds");
  assert.equal(c.get(pairKey("W1", "W30")), 3, "W21, W22, W23");
  assert.equal(c.get(pairKey("W2", "W30")), 2, "W21, W24");
  assert.equal(c.get(pairKey("W12", "W13")), 2);
  assert.equal(c.get(pairKey("W30", "W31")), 1);
  assert.equal(cocitationCounts(lists, new Set(["W1", "W2", "W30"]), 2).size, 2, "restricted to three works, pairs of two papers or more");
  assert.equal(cocitationCounts(new Map([["P", ["A", "A", "B"]]])).get("A|B"), 1, "a repeated reference counts once");
});

test("bibliographic coupling counts the references two papers share", () => {
  const c = couplingCounts(lists);
  assert.equal(c.get(pairKey("W1", "W2")), 2, "W12 and W13");
  assert.equal(c.get(pairKey("W21", "W22")), 2, "W1 and W30");
  assert.equal(c.get(pairKey("W22", "W23")), 2, "W1 and W30");
  assert.equal(c.get(pairKey("W21", "W24")), 3, "W2, W30, W11");
  assert.equal(c.get(pairKey("W1", "W22")), undefined, "W1 cites none of what W22 cites");
  assert.deepEqual(couplingCounts(lists, new Set(["W21", "W22"])).size, 1);
  assert.equal(couplingWith(lists, new Set(["W1", "W2"])).get(pairKey("W1", "W2")), 2);
  assert.equal(couplingWith(lists, new Set(["W1"])).get(pairKey("W21", "W22")), undefined, "only pairs with a seed in them");
});

test("works cited together with the seeds are counted by papers, with the seeds they were cited with", () => {
  const t = citedTogether(lists, new Set(["W1", "W2"]));
  const w30 = t.find((x) => x.id === "W30")!;
  assert.equal(w30.count, 4, "W21, W22, W23, W24");
  assert.deepEqual(w30.seeds, { W1: 3, W2: 2 });
  assert.equal(t.find((x) => x.id === "W31")!.count, 1);
  assert.equal(t.find((x) => x.id === "W11")!.count, 2, "W21 and W24; the seeds' own lists have no seed in them");
  assert.equal(t.some((x) => x.id === "W1" || x.id === "W2"), false, "seeds are not candidates");
  assert.equal(t[0]!.id, "W30");
});

test("a seed gives references and citing works, capped, with the coverage said", async () => {
  requests = [];
  const ws = workspace();
  const r = await fetchSeed(ws, "W1", { ...net, cap: 2, now: NOW });
  assert.equal(r.referencesTotal, 3);
  assert.equal(r.referenceWorks.length, 2);
  assert.deepEqual(r.refs, ["W11", "W12", "W13"], "the whole list of ids is kept for counting");
  assert.equal(r.citedByTotal, 3);
  assert.deepEqual(r.citedBy.map((c) => c.work.id), ["W21", "W22"], "most cited first, cut at the cap");
  assert.equal(r.fetched_at, NOW.toISOString());
  assert.match(requests.find((u) => u.includes("cites:"))!, /per-page=2/);
  const map = analyse([r]);
  assert.match(map.coverage.line, /References read: 2 of 3/);
  assert.match(map.coverage.line, /Citing papers read: 2 of 3 \(at most 2 of each per seed/);
  assert.match(map.coverage.line, /OpenAlex \(CC0\)/);
});

test("the default cap is 50 and an unknown paper is an error", async () => {
  requests = [];
  const ws = workspace();
  await fetchSeed(ws, "W2", net);
  assert.match(requests.find((u) => u.includes("cites:"))!, /per-page=50/);
  await assert.rejects(fetchSeed(ws, "W999", net), /does not know/);
  await assert.rejects(fetchSeed(ws, "not a paper", net), /not a DOI/);
});

test("the cache answers a second open without the network; a refresh or a larger cap fetches again", async () => {
  const ws = workspace();
  const def = { id: "m", title: "Test map", seeds: ["W1", "W2"], cap: 50 };
  requests = [];
  const first = await buildCitationMap(ws, def, { ...net, now: NOW });
  assert.ok(requests.length > 0);
  assert.ok(readdirSync(join(ws, "library", "citation-map", "cache")).some((f) => f.startsWith("seed-w1")));
  requests = [];
  const again = await buildCitationMap(ws, def, net);
  assert.equal(requests.length, 0, "nothing fetched the second time");
  assert.deepEqual(again, first, "the same input gives the same picture");
  assert.equal(again.coverage.fetched_at, NOW.toISOString());
  requests = [];
  await buildCitationMap(ws, def, { ...net, refresh: true, now: new Date("2026-02-01T00:00:00Z") });
  assert.ok(requests.length > 0);
  const refreshed = await buildCitationMap(ws, def, net);
  assert.equal(refreshed.coverage.fetched_at, "2026-02-01T00:00:00.000Z");
  // a cache made with a cap of 1 is too small for a cap of 50, unless it already holds everything
  const small = workspace();
  await fetchSeed(small, "W1", { ...net, cap: 1 });
  requests = [];
  await fetchSeed(small, "W1", { ...net, cap: 50 });
  assert.ok(requests.length > 0);
  requests = [];
  await fetchSeed(small, "W1", { ...net, cap: 10 });
  assert.equal(requests.length, 0, "the cache of cap 50 holds everything there is");
});

test("the list 'often cited together, not in your library' is right", async () => {
  const ws = workspace();
  const def = { id: "m", title: "Test map", seeds: ["W1", "W2"], cap: 50 };
  const none = await buildCitationMap(ws, def, net);
  assert.deepEqual(none.notInLibrary.map((t) => [t.work.id, t.count]), [["W30", 4], ["W11", 2]], "W31 has one paper only, the seeds are not listed");
  const w30 = none.notInLibrary[0]!;
  assert.deepEqual(w30.seeds.map((s) => [s.id, s.count]), [["W1", 3], ["W2", 2]]);
  assert.equal(w30.seeds[0]!.title, "Seed one on spaced practice");
  assert.equal(w30.work.title, "Desirable difficulties in learning");

  const keys = libraryKeys([{ doi: "10.1000/w30" }, { title: "Some other paper entirely" }]);
  const some = await buildCitationMap(ws, def, { ...net, library: keys });
  assert.deepEqual(some.notInLibrary.map((t) => t.work.id), ["W11"], "W30 is in the library by its DOI");
  assert.equal(some.nodes.find((n) => n.id === "W30")!.inLibrary, true);
  assert.equal(some.nodes.find((n) => n.id === "W11")!.inLibrary, false);
  const byTitle = await buildCitationMap(ws, def, { ...net, library: libraryKeys([{ title: "Early Study of the Spacing Effect." }]) });
  assert.equal(byTitle.nodes.find((n) => n.id === "W11")!.inLibrary, true, "matched by title when there is no DOI");
});

async function recordsOf(ws: string, def: { seeds: string[]; cap: number }): Promise<SeedRecord[]> {
  return Promise.all(def.seeds.map((s) => fetchSeed(ws, s, { ...net, cap: def.cap })));
}

test("works cited together that no record describes are looked up once and cached", async () => {
  const ws = workspace();
  const def = { id: "m", title: "Test map", seeds: ["W1"], cap: 2 };
  // With a cap of 2 two citing papers are read; W30 is cited together with W1 by both but is not a reference of W1.
  const records = await recordsOf(ws, def);
  assert.ok(needDetails(records).includes("W30"));
  requests = [];
  const map = await buildCitationMap(ws, def, net);
  assert.ok(map.notInLibrary.some((t) => t.work.id === "W30" && t.count === 2), "W21 and W22 are the two citing papers read with cap 2");
  assert.ok(requests.some((u) => u.includes("filter=openalex:")));
  requests = [];
  await buildCitationMap(ws, def, net);
  assert.equal(requests.length, 0);
});

test("the map has counts, edges, a timeline and a stable picture", async () => {
  const ws = workspace();
  const records = await recordsOf(ws, { seeds: ["W1", "W2"], cap: 50 });
  const map = await buildCitationMap(ws, { seeds: ["W1", "W2"], cap: 50, id: "t", title: "T" }, net);
  const node = (id: string) => map.nodes.find((n) => n.id === id)!;
  assert.deepEqual(map.seeds, ["W1", "W2"]);
  assert.equal(node("W1").seed, true);
  assert.deepEqual(node("W1").roles, ["seed"]);
  assert.deepEqual(node("W21").roles, ["citing"]);
  assert.equal(node("W1").coupling, 2, "the seeds share two references");
  assert.equal(node("W1").cocitation, 1, "one paper cites both seeds");
  assert.equal(node("W30").cocitation, 4);
  const edge = (a: string, b: string, kind: string) => map.edges.find((e) => e.kind === kind && ((e.source === a && e.target === b) || (e.source === b && e.target === a)));
  assert.ok(edge("W21", "W1", "cites") && edge("W1", "W11", "cites"));
  assert.equal(edge("W21", "W1", "cites")!.source, "W21", "a citation goes from the citing work to the cited one");
  assert.equal(edge("W1", "W30", "cocitation")?.weight, 3);
  assert.equal(edge("W1", "W2", "coupling")?.weight, 2);
  assert.equal(edge("W1", "W22", "coupling"), undefined);
  assert.equal(map.edges.filter((e) => e.kind === "cocitation").every((e) => e.weight >= 2), true, "weak ties are not drawn");
  // timeline: every work found, by year, seeds marked
  const y2021 = map.timeline.find((t) => t.year === 2021)!;
  assert.deepEqual([y2021.works, y2021.seeds, y2021.citing], [2, 0, 2]);
  assert.equal(map.timeline.find((t) => t.year === 2018)!.seeds, 1);
  assert.equal(map.timeline.find((t) => t.year === 2020)!.seeds, 1);
  assert.deepEqual(map.timeline.map((t) => t.year), [...map.timeline.map((t) => t.year)].sort((a, b) => a! - b!));
  // the same records give the same picture, and nodes keep apart
  assert.deepEqual(await buildCitationMap(ws, { seeds: ["W1", "W2"], cap: 50, id: "t", title: "T" }, net), map);
  for (const key of [["x", "y"], ["yx", "yy"]] as const) {
    let least = Infinity;
    for (let i = 0; i < map.nodes.length; i++) for (let j = i + 1; j < map.nodes.length; j++) least = Math.min(least, Math.hypot(map.nodes[i]![key[0]] - map.nodes[j]![key[0]], map.nodes[i]![key[1]] - map.nodes[j]![key[1]]));
    assert.ok(least >= 33.9, `${key[0]}: closest pair ${least}`);
  }
  assert.ok(map.clusters.count >= 1);
});

test("the node limit keeps the seeds and the works linked to most seeds", async () => {
  const ws = workspace();
  const records = await recordsOf(ws, { seeds: ["W1", "W2"], cap: 50 });
  const small = await buildCitationMap(ws, { seeds: ["W1", "W2"], cap: 50, id: "s", title: "S" }, { ...net, maxNodes: 5 });
  assert.equal(small.nodes.length, 5);
  assert.ok(small.nodes.filter((n) => n.seed).length === 2);
  assert.ok(small.nodes.some((n) => n.id === "W21"), "W21 cites both seeds");
  assert.ok(small.nodes.some((n) => n.id === "W12" || n.id === "W13"), "a reference of both seeds");
  assert.match(small.coverage.line, /shows 5 of the 11 works found/);
  assert.ok(small.edges.every((e) => small.nodes.some((n) => n.id === e.source) && small.nodes.some((n) => n.id === e.target)));
});

test("maps are saved with their seeds and listed", () => {
  const ws = workspace();
  const m = saveMap(ws, { title: "Spacing and testing", seeds: ["doi:10.1000/ABC", "W5", "https://doi.org/10.1000/abc", "nonsense"], cap: 30 });
  assert.equal(m.id, "spacing-and-testing");
  assert.deepEqual(m.seeds, ["doi:10.1000/abc", "W5"], "named for OpenAlex, duplicates and nonsense removed");
  assert.equal(m.cap, 30);
  assert.equal(saveMap(ws, { title: "Spacing and testing", seeds: ["W1"] }).id, "spacing-and-testing-2");
  assert.equal(listMaps(ws).length, 2);
  assert.equal(readMap(ws, m.id).title, "Spacing and testing");
  assert.throws(() => saveMap(ws, { title: "x", seeds: [] }), /at least one seed/);
  assert.throws(() => saveMap(ws, { title: "x", seeds: Array.from({ length: 21 }, (_, i) => `W${i + 1}`) }), /at most 20/);
  assert.throws(() => readMap(ws, "../evil"), /not a map id/);
});

test("library works become seeds, and a map work can be added to the library", () => {
  const ws = workspace();
  const lib = openLibrary(ws);
  try {
    const a = lib.addWork({ title: "Has a DOI", doi: "10.1000/ABC" }).id;
    const b = lib.addWork({ title: "Has nothing OpenAlex knows" }).id;
    const c = lib.addWork({ title: "Has an arXiv id", arxiv: "2101.00001" }).id;
    const seeds = seedRefsFromLibrary(lib, [a, b, c, 9999]);
    assert.deepEqual(seeds.refs, ["doi:10.1000/abc", "doi:10.48550/arxiv.2101.00001"]);
    assert.deepEqual(seeds.skipped, ["Has nothing OpenAlex knows"]);
    const w = analyse([{ version: 1, ref: "W1", seed: { id: "W1", title: "Seed one on spaced practice", authors: ["Ann Alder"], year: 2018, venue: "J", doi: "10.1000/w1", citations: 3, retracted: false }, refs: [], referencesTotal: 0, referenceWorks: [], citedByTotal: 0, citedBy: [], cap: 50, fetched_at: NOW.toISOString() }]).nodes[0]!;
    const added = addMapWorkToLibrary(lib, w);
    assert.equal(added.status, "added");
    assert.equal(lib.getWork(added.id)!.doi, "10.1000/w1");
    assert.equal(addMapWorkToLibrary(lib, w).status, "unchanged");
  } finally {
    lib.close();
  }
});

test("exports: CSV of nodes and edges, the together list, and an SVG that follows the options", async () => {
  const ws = workspace();
  const map = await buildCitationMap(ws, { seeds: ["W1", "W2"], cap: 50, id: "e", title: "A <map> & more" }, net);
  const nodes = nodesCsv(map).trim().split("\r\n");
  assert.equal(nodes.length, 1 + map.nodes.length);
  assert.match(nodes[0]!, /^id,title,authors,year,venue,doi,citations,seed/);
  assert.ok(nodes.some((l) => l.startsWith("W1,Seed one on spaced practice,Ann Alder,2018,Journal of Tests,10.1000/w1,300,true,seed")));
  assert.ok(nodes.some((l) => l.includes('"Bo Birch; Cy Cedar"') || l.includes("Bo Birch; Cy Cedar")));
  const edges = edgesCsv(map).trim().split("\r\n");
  assert.equal(edges.length, 1 + map.edges.length);
  assert.match(togetherCsv(map), /W30,Desirable difficulties in learning,.*,4,/);
  const svg = mapSvg(map);
  assert.match(svg, /^<svg xmlns=/);
  assert.equal((svg.match(/<circle /g) ?? []).length, map.nodes.length);
  assert.ok(svg.includes("A &lt;map&gt; &amp; more"), "text is escaped");
  assert.equal(mapSvg(map), svg, "the same picture twice");
  assert.notEqual(mapSvg(map, { layout: "year" }), svg);
  assert.ok((mapSvg(map, { hide: ["cites"] }).match(/<line /g) ?? []).length < (svg.match(/<line /g) ?? []).length);
  assert.ok(!existsSync(join(ws, "library", "citation-map", "maps")), "exporting writes nothing");
});

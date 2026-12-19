import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLibrary, writeState, type Search, type Work } from "@urt/core";
import command from "../src/commands/literature.ts";
import tools from "../src/mcp-tools/literature.ts";
import literatureRoutes from "../src/routes/literature.ts";

const work = (n: number, extra: Partial<Work> = {}): Work => ({
  id: `doi:10.1000/w${n}`, title: `Study number ${n} of sleep`, authors: ["A. Author"], year: "2020", venue: "Journal of Tests", doi: `10.1000/w${n}`, arxiv: "", url: "", abstract: "",
  citations: n, type: "article", topic: "", retracted: false, openAccess: "", sources: ["pubmed"], foundBy: ["topic"], ...extra,
});
const search = (works: Work[]): Search => ({
  createdAt: "2026-12-19T08:00:00.000Z", queries: [{ label: "topic", words: "sleep" }], sources: ["pubmed", "europepmc"], works, themes: [{ name: "Results", works: works.map((w) => w.id) }], groupedBy: "words in the results", notes: [],
  runs: [{ source: "pubmed", query: "sleep", count: 2 }, { source: "europepmc", query: "sleep", count: 0, error: "www.ebi.ac.uk answered HTTP 500." }],
});

/** The routes of the tool on a temporary workspace, called without a server. */
function harness(workspace: string) {
  const started: (() => Promise<unknown>)[] = [];
  const server = { workspace, job: { running: false }, startJob: (_k: string, work: () => Promise<unknown>) => void started.push(work), send: (res: any, status: number, body: unknown) => (res.out = { status, body }), projects: () => [] } as any;
  const handler = literatureRoutes(server);
  return {
    started,
    async call(route: string, body: unknown = {}) {
      const res: any = {};
      const done = await handler({ req: {} as any, res, url: new URL("http://x/"), route, json: async () => body as any, busy: () => false, download: (name: string, _t: string, text: string) => (res.out = { status: 200, body: text, name }) });
      return { done, ...res.out };
    },
  };
}

test("state shows the coverage of the last search, the keys, and Semantic Scholar only as an option", async () => {
  const ws = mkdtempSync(join(tmpdir(), "urt-lit-"));
  mkdirSync(join(ws, "literature"));
  writeState(join(ws, "literature", "last-search.json"), search([work(1), work(2)]));
  const r = await harness(ws).call("GET state");
  assert.equal(r.body.coverage.date, "2026-12-19");
  assert.match(r.body.coverage.line, /PubMed 2, Europe PMC failed \(www\.ebi\.ac\.uk answered HTTP 500\)/);
  assert.deepEqual(r.body.sources.map((x: { id: string }) => x.id), ["openalex", "arxiv", "semanticscholar", "pubmed", "europepmc"]);
});

test("Semantic Scholar is refused by the route without the user's own key", async () => {
  const saved = process.env.SEMANTIC_SCHOLAR_API_KEY;
  const home = process.env.URT_HOME;
  delete process.env.SEMANTIC_SCHOLAR_API_KEY;
  process.env.URT_HOME = mkdtempSync(join(tmpdir(), "urt-nokeys-"));
  try {
    const h = harness(mkdtempSync(join(tmpdir(), "urt-lit-")));
    await assert.rejects(h.call("POST search", { topic: "sleep", sources: ["openalex", "semanticscholar"] }), /needs your own free key/);
    assert.equal(h.started.length, 0, "nothing was started, so nothing was sent");
  } finally {
    if (saved !== undefined) process.env.SEMANTIC_SCHOLAR_API_KEY = saved;
    if (home !== undefined) process.env.URT_HOME = home;
    else delete process.env.URT_HOME;
  }
});

test("related papers need exactly one kept paper, snowball two or more", async () => {
  const ws = mkdtempSync(join(tmpdir(), "urt-lit-"));
  mkdirSync(join(ws, "literature"));
  writeState(join(ws, "literature", "last-search.json"), search([work(1), work(2)]));
  const h = harness(ws);
  await assert.rejects(h.call("POST related", { ids: [work(1).id, work(2).id] }), /Choose one paper/);
  await assert.rejects(h.call("POST snowball", { ids: [work(1).id] }), /two or more/);
  await assert.rejects(h.call("POST related", { ids: ["doi:nothing"] }), /Tick some works/);
  assert.deepEqual((await h.call("POST related", { ids: [work(1).id] })).status, 202);
  assert.equal(h.started.length, 1);
});

test("add to library: added the first time, merged the second, and the answer says how many", async () => {
  const ws = mkdtempSync(join(tmpdir(), "urt-lit-"));
  mkdirSync(join(ws, "literature"));
  writeState(join(ws, "literature", "last-search.json"), search([work(1), work(2)]));
  const h = harness(ws);
  const first = await h.call("POST library", { ids: [work(1).id, work(2).id] });
  assert.equal(first.body.library.added, 2);
  assert.equal(first.body.library.summary, "2 added.");
  const again = await h.call("POST library", { ids: [work(1).id] });
  assert.deepEqual([again.body.library.added, again.body.library.alreadyThere], [0, 1]);
  const lib = openLibrary(ws);
  try {
    const w = lib.listWorks().find((x) => x.doi === "10.1000/w1")!;
    assert.equal(w.source, "pubmed");
    assert.equal(w.fetchedAt, "2026-12-19T08:00:00.000Z", "the time of the search that found it");
  } finally {
    lib.close();
  }
});

test("the search log can be downloaded for a methods section", async () => {
  const ws = mkdtempSync(join(tmpdir(), "urt-lit-"));
  const r = await harness(ws).call("GET search-log.md");
  assert.equal(r.name, "search-log.md");
  assert.match(r.body, /No searches recorded yet/);
});

test("urt search --library 1,2 adds numbered results of the last search to the library of the papers folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-cmd-"));
  const before = process.cwd();
  process.chdir(dir);
  try {
    mkdirSync(join(dir, "papers", "literature"), { recursive: true });
    writeState(join(dir, "papers", "literature", "last-search.json"), search([work(1), work(2)]));
    assert.ok("library" in command.options);
    await command.run({ name: "search", args: [], dirArg: undefined, values: { library: "1,2" } });
    await assert.rejects(Promise.resolve().then(() => command.run({ name: "search", args: [], dirArg: undefined, values: { library: "5" } })), /no result number 5/);
  } finally {
    process.chdir(before);
  }
  const lib = openLibrary(join(dir, "papers"));
  try {
    assert.equal(lib.listWorks().length, 2);
  } finally {
    lib.close();
  }
  assert.match(command.help, /--library 1,3/);
});

test("the MCP tools are named, say they reach the network, and refuse an id they cannot use", async () => {
  assert.deepEqual(tools.map((t) => [t.name, t.openWorld]), [["urt_literature_search", true], ["urt_literature_related", true]]);
  const related = tools[1]!;
  await assert.rejects(related.run({ id: "not an id" }, { workspace: mkdtempSync(join(tmpdir(), "urt-mcp-")), say: () => {} }), /Give a DOI/);
  assert.ok(readFileSync(new URL("../src/mcp-tools/literature.ts", import.meta.url), "utf8").includes("urt_literature_search"));
});

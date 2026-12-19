import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCitationMap, openLibrary, saveMap, type Fetcher } from "@urt/core";
import citationMapCommand from "../src/commands/citation-map.ts";

const here = dirname(fileURLToPath(import.meta.url));

// A tiny OpenAlex: seeds W1 and W2; W21 cites both of them and W30, which neither seed cites.
const W: Record<string, { title: string; year: number; cites: number; refs?: string[] }> = {
  W1: { title: "Seed one on spaced practice", year: 2018, cites: 300, refs: ["W11"] },
  W2: { title: "Seed two on retrieval practice", year: 2020, cites: 200, refs: ["W11"] },
  W11: { title: "Early study of the spacing effect", year: 1990, cites: 900 },
  W21: { title: "Spacing and testing combined", year: 2021, cites: 50, refs: ["W1", "W2", "W30"] },
  W22: { title: "Classroom spacing trial", year: 2021, cites: 20, refs: ["W1", "W30"] },
  W30: { title: "Desirable difficulties in learning", year: 1994, cites: 2500 },
};
const CITING: Record<string, string[]> = { W1: ["W21", "W22"], W2: ["W21"] };
const oa = (id: string, withRefs = false) => ({
  id: `https://openalex.org/${id}`, doi: `https://doi.org/10.1000/${id.toLowerCase()}`, title: W[id]!.title, publication_year: W[id]!.year, cited_by_count: W[id]!.cites,
  authorships: [{ author: { display_name: "Pat Poplar" } }], primary_location: { source: { display_name: "Journal of Tests" } },
  ...(withRefs ? { referenced_works: (W[id]!.refs ?? []).map((r) => `https://openalex.org/${r}`) } : {}),
});
const fake: Fetcher = async (url) => {
  const reply = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } });
  const seed = /\/works\/(W\d+)\?/.exec(url)?.[1];
  if (seed) return reply(oa(seed, true));
  const filter = /filter=([^&]+)/.exec(url)?.[1] ?? "";
  if (filter.startsWith("cites:")) return reply({ meta: { count: (CITING[filter.slice(6)] ?? []).length }, results: (CITING[filter.slice(6)] ?? []).map((id) => oa(id, true)) });
  if (filter.startsWith("openalex:")) return reply({ results: filter.slice(9).split("|").filter((id) => W[id]).map((id) => oa(id)) });
  return reply({ results: [] });
};

async function workspace() {
  const ws = join(mkdtempSync(join(tmpdir(), "urt-cmap-")), "papers");
  const lib = openLibrary(ws);
  lib.addWork({ title: "Desirable difficulties in learning", doi: "10.1000/w30" }); // already in the library
  lib.close();
  const def = saveMap(ws, { title: "Spacing", seeds: ["W1", "W2"], cap: 10 });
  await buildCitationMap(ws, def, { fetcher: fake, pause: 0 });
  const unread = saveMap(ws, { title: "Not read yet", seeds: ["W5"] });
  return { ws, id: def.id, unread: unread.id };
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(ok));
  return port;
}

async function serve(ws: string): Promise<{ port: number; child: ChildProcess }> {
  const port = await freePort();
  const script = `const { serve } = await import(${JSON.stringify(pathToFileURL(join(here, "..", "src", "serve.ts")).href)});
serve(${JSON.stringify(ws)}, ${port}, { onListening: () => console.log("READY") });`;
  const home = mkdtempSync(join(tmpdir(), "urt-home-"));
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, USERPROFILE: home, URT_HOME: join(home, ".urt") } });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const deadline = Date.now() + 15_000;
  while (!out.includes("READY")) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`server did not start: ${out}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return { port, child };
}

test("the citation map routes: state, a cached map, the list of works not in the library, exports, add to library", async () => {
  const w = await workspace();
  const { port, child } = await serve(w.ws);
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/api/citation-map/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const state = (await (await call("state")).json()) as { maps: { id: string }[]; works: number };
    assert.deepEqual(state.maps.map((m) => m.id).sort(), [w.id, w.unread].sort());
    assert.equal(state.works, 1);
    const got = (await (await call(`get?id=${w.id}`)).json()) as { map: { nodes: { id: string; inLibrary: boolean; x: number }[]; notInLibrary: { work: { id: string }; count: number }[]; coverage: { line: string } } };
    assert.equal(got.map.nodes.length, 6);
    assert.equal(got.map.nodes.find((n) => n.id === "W30")!.inLibrary, true, "W30 is in the library by its DOI");
    assert.deepEqual(got.map.notInLibrary.map((t) => t.work.id), [], "W30 is the only work cited together, and it is in the library");
    assert.match(got.map.coverage.line, /OpenAlex/);
    // a map that was never read has no picture, and the page is told why
    const unread = (await (await call(`get?id=${w.unread}`)).json()) as { map: unknown; reason: string };
    assert.equal(unread.map, null);
    assert.match(unread.reason, /not been read/);
    // exports
    const nodes = await call(`export.nodes.csv?id=${w.id}`);
    assert.equal(nodes.status, 200);
    assert.match(nodes.headers.get("content-disposition")!, /spacing-nodes\.csv/);
    assert.match(await nodes.text(), /^id,title,authors/);
    assert.match(await (await call(`export.edges.csv?id=${w.id}`)).text(), /^source,target,kind,weight/);
    const svg = await call(`export.svg?id=${w.id}&layout=year&hide=cites`);
    assert.match(svg.headers.get("content-type")!, /svg/);
    assert.match(await svg.text(), /^<svg /);
    // add to the library: an unknown work is refused, a known one is added once
    assert.equal((await call("add", { id: w.id, work: "W999" })).status, 500);
    assert.equal(((await (await call("add", { id: w.id, work: "W11" })).json()) as { status: string }).status, "added");
    assert.equal(((await (await call("add", { id: w.id, work: "W11" })).json()) as { status: string }).status, "unchanged");
    const after = (await (await call(`get?id=${w.id}`)).json()) as { map: { nodes: { id: string; inLibrary: boolean }[] } };
    assert.equal(after.map.nodes.find((n) => n.id === "W11")!.inLibrary, true);
    // creating a map from seeds that are not identifiers is refused with a plain message
    const bad = await call("create", { title: "x", seeds: "not-an-id" });
    assert.equal(bad.status, 500);
    assert.match(((await bad.json()) as { error: string }).error, /Not a DOI/);
    const made = (await (await call("create", { title: "From the page", seeds: "10.1000/W1, W2" })).json()) as { id: string };
    assert.equal(made.id, "from-the-page");
    await call("delete", { id: made.id });
    assert.ok(!existsSync(join(w.ws, "library", "citation-map", "maps", "from-the-page.json")));
  } finally {
    child.kill();
  }
});

test("urt citation-map list, show and export read the cache and never the network", async () => {
  const w = await workspace();
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  const out = join(dirname(w.ws), "map.svg");
  try {
    const run = async (sub: string, args: string[], values: Record<string, string | boolean | undefined> = {}) => citationMapCommand.run({ name: "citation-map", args: [sub, ...args], dirArg: sub, values: { workspace: w.ws, ...values } });
    await run("list", []);
    assert.ok(lines.some((l) => l.includes(w.id) && l.includes("2 seeds")));
    lines.length = 0;
    await run("show", [w.id]);
    const text = lines.join("\n");
    assert.match(text, /References read: 2 of 2/);
    assert.match(text, /Timeline/);
    assert.match(text, /1994/);
    await assert.rejects(run("show", [w.unread]), /has not been read/);
    await run("export", [w.id], { what: "svg", out });
    assert.match(readFileSync(out, "utf8"), /^<svg /);
    await assert.rejects(run("export", [w.id], { what: "nonsense" }), /--what is/);
    await assert.rejects(run("build", [], {}), /Choose seeds/);
    await assert.rejects(run("build", [], { seeds: "nonsense" }), /Not a DOI/);
  } finally {
    console.log = log;
  }
});

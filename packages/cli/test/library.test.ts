import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseLibraryArgs } from "../src/commands/library.ts";
import { filterOf } from "../src/routes/library.ts";

const here = dirname(fileURLToPath(import.meta.url));

// ---------- the command's words ----------

test("urt library: the words become one action each", () => {
  assert.deepEqual(parseLibraryArgs(["list"], { tag: "sleep", year: "2021", text: " spaced " }), { do: "list", filter: { tag: "sleep", year: 2021, text: "spaced" } });
  assert.deepEqual(parseLibraryArgs(["show", "7"], {}), { do: "show", id: 7 });
  assert.deepEqual(parseLibraryArgs(["import", "zotero"], { tag: "from zotero" }), { do: "import", from: "zotero", tags: ["from zotero"], collection: undefined });
  assert.deepEqual(parseLibraryArgs(["export", "csv"], { out: "x.csv", collection: "A/B" }), { do: "export", format: "csv", filter: { collection: "A/B" }, out: "x.csv" });
  assert.deepEqual(parseLibraryArgs(["tag", "3", "to", "read"], {}), { do: "tag", id: 3, name: "to read", untag: false });
  assert.deepEqual(parseLibraryArgs(["note", "3", "check", "the", "sample"], {}), { do: "note", id: 3, text: "check the sample" });
  assert.deepEqual(parseLibraryArgs(["remove", "3"], { reason: "duplicate" }), { do: "remove", id: 3, reason: "duplicate" });
  assert.deepEqual(parseLibraryArgs(["restore", "3"], {}), { do: "restore", id: 3 });
  assert.deepEqual(parseLibraryArgs(["fetch", "--all"].slice(0, 1), { all: true }), { do: "fetch", ids: "all", force: false });
  assert.deepEqual(parseLibraryArgs(["fetch", "4"], { force: true }), { do: "fetch", ids: [4], force: true });
  assert.deepEqual(parseLibraryArgs(["stats"], {}), { do: "stats" });
});

test("urt library: mistakes get a plain message", () => {
  assert.throws(() => parseLibraryArgs(["show", "abc"], {}), /number of a work/);
  assert.throws(() => parseLibraryArgs(["export", "pdf"], {}), /bib, ris or csv/);
  assert.throws(() => parseLibraryArgs(["tag", "3"], {}), /Usage: urt library tag/);
  assert.throws(() => parseLibraryArgs(["list"], { year: "soon" }), /--year/);
  assert.throws(() => parseLibraryArgs(["dance"], {}), /not a library command/);
});

test("the page's filters become a work filter", () => {
  const f = filterOf(new URLSearchParams("text=spaced&tag=a&year=2020&hasText=1&license=open&removed=include&sort=title&order=asc"));
  assert.deepEqual(f, { text: "spaced", tag: "a", year: 2020, hasText: true, licensedText: "open", removed: "include", sort: "title", order: "asc" });
});

// ---------- the routes, on the real server with a temporary workspace ----------

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(ok));
  return port;
}

const homes: string[] = [];
const children: ChildProcess[] = [];
after(() => {
  for (const c of children) c.kill();
  for (const h of homes) rmSync(h, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function start() {
  const home = mkdtempSync(join(tmpdir(), "urt-libroutes-"));
  homes.push(home);
  const port = await freePort();
  const script = `const { serve } = await import(${JSON.stringify(pathToFileURL(join(here, "..", "src", "serve.ts")).href)});
serve(${JSON.stringify(join(home, "papers"))}, ${port}, { onListening: () => console.log("READY") });`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, USERPROFILE: home, URT_HOME: join(home, ".urt") } });
  children.push(child);
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const deadline = Date.now() + 15_000;
  while (!out.includes("READY")) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`server did not start: ${out}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }
  const base = `http://127.0.0.1:${port}/api/library`;
  const call = async (method: string, path: string, body?: unknown, raw?: string) => {
    const r = await fetch(base + path, { method, ...(raw !== undefined ? { body: raw } : body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    let json: any = {};
    try { json = JSON.parse(text); } catch { /* a download */ }
    return { status: r.status, json, text };
  };
  return { call };
}

const BIB = `@article{smith2020spaced,
  author = {Smith, Jane and Lee, Ann},
  title = {Spaced practice improves recall in schools},
  journal = {Journal of Learning},
  year = {2020},
  doi = {10.1000/jl.2020.101},
  abstract = {We compared spaced and massed practice in 240 students.}
}
@misc{doe2021attention,
  author = {Doe, John},
  title = {A preprint about attention},
  year = {2021},
  eprint = {2101.00001},
  archiveprefix = {arXiv}
}
@book{notitle, author = {Nobody}}
`;

test("library routes: import, list, tag, note, export, remove and restore", async () => {
  const { call } = await start();
  assert.equal((await call("GET", "/state")).json.stats.works, 0);

  const imp = await call("POST", "/import?name=mine.bib", undefined, BIB);
  assert.equal(imp.status, 200);
  assert.deepEqual([imp.json.report.added, imp.json.report.skipped], [2, 1]);
  assert.ok((await call("POST", "/import?name=notes.txt", undefined, "x")).status >= 400);

  const list = (await call("GET", "/list")).json;
  assert.equal(list.total, 2);
  const smith = list.works.find((w: any) => w.title.startsWith("Spaced"));

  await call("POST", "/tag", { id: smith.id, tag: "sleep" });
  await call("POST", "/collection", { id: smith.id, collection: "Reviews/Memory" });
  await call("POST", "/note", { id: smith.id, text: "Check the sample size." });
  assert.ok((await call("POST", "/note", { id: smith.id, text: "  " })).status >= 400);

  const detail = (await call("GET", `/work/${smith.id}`)).json;
  assert.deepEqual(detail.tags, ["sleep"]);
  assert.equal(detail.collections[0].path, "Reviews/Memory");
  assert.equal(detail.notes[0].text, "Check the sample size.");
  assert.equal(detail.work.source, "bibtex");

  assert.equal((await call("GET", "/list?tag=sleep")).json.total, 1);
  assert.equal((await call("GET", "/list?collection=Reviews")).json.total, 1);
  assert.equal((await call("GET", "/list?text=attention")).json.total, 1);

  const bib = await call("GET", "/export.bib?tag=sleep");
  assert.match(bib.text, /Spaced practice improves recall/);
  assert.doesNotMatch(bib.text, /preprint about attention/);
  assert.match((await call("GET", "/export.ris")).text, /TY {2}- /);
  assert.match((await call("GET", "/export.csv")).text.split("\n")[0]!, /^id,citekey,title/);

  await call("POST", "/remove", { id: smith.id, reason: "duplicate" });
  assert.equal((await call("GET", "/list")).json.total, 1);
  assert.equal((await call("GET", "/list?removed=only")).json.total, 1);
  assert.equal((await call("GET", "/export.bib")).text.includes("Spaced practice"), false);
  await call("POST", "/restore", { id: smith.id });
  assert.equal((await call("GET", "/list")).json.total, 2);
  assert.equal((await call("GET", "/state")).json.stats.works, 2);

  await call("POST", "/tag", { id: smith.id, tag: "sleep", remove: true });
  assert.deepEqual((await call("GET", `/work/${smith.id}`)).json.tags, []);
  assert.ok((await call("GET", "/work/999")).status >= 400);
});

test("library routes: a text file can be attached and found by full-text search", async () => {
  const { call } = await start();
  await call("POST", "/import?name=mine.bib", undefined, BIB);
  const id = (await call("GET", "/list?text=preprint")).json.works[0].id;
  const att = await call("POST", `/attach?id=${id}&name=paper.txt`, undefined, "Attention was measured twice.\n\nRecall improved after a night of sleep.");
  assert.equal(att.json.status, "attached");
  const hits = (await call("GET", "/list?mode=fulltext&text=night%20sleep")).json;
  assert.equal(hits.hits.length, 1);
  assert.equal(hits.hits[0].license, "");
  assert.equal((await call("GET", "/list?hasText=1")).json.total, 1);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMatrix, normalizeColumns, openLibrary, readMatrix } from "@urt/core";
import matrixCommand from "../src/commands/matrix.ts";
import { loadMcpTools } from "../src/mcp-tools/index.ts";

const here = dirname(fileURLToPath(import.meta.url));

const TRIAL = `# Spacing trial

## Abstract

We tested spaced practice against massed practice in a school sample.

## Methods

We conducted a randomised controlled trial with 48 students in a single school. The study was funded by a small teaching grant from a regional council.
`;

const ANSWERS: Record<string, string> = {
  design: JSON.stringify({ found: true, value: "randomised controlled trial", quote: "We conducted a randomised controlled trial with 48 students in a single school.", passage: "P2" }),
  n: JSON.stringify({ found: true, value: "48", quote: "a randomised controlled trial with 48 students" }),
};

/** An OpenAI-compatible server on this computer that answers every column from the table above. */
async function stub(): Promise<{ port: number; close: () => void }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const user: string = JSON.parse(body).messages.at(-1).content;
      const ids = [...user.matchAll(/column id "([^"]+)"/g)].map((m) => m[1]!);
      const cells = ids.map((c) => ({ column: c, ...(ANSWERS[c] ? JSON.parse(ANSWERS[c]!) : { found: false, value: "", quote: "", passage: "" }), passage: ANSWERS[c] ? (JSON.parse(ANSWERS[c]!).passage ?? "") : "" }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ cells }) }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      res.end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { port: (server.address() as { port: number }).port, close: () => server.close() };
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(ok));
  return port;
}

async function workspace() {
  const root = mkdtempSync(join(tmpdir(), "urt-matrix-"));
  const ws = join(root, "papers");
  const lib = openLibrary(ws);
  const work = lib.addWork({ title: "Spacing trial", doi: "10.1000/trial", year: "2020" }).id;
  writeFileSync(join(root, "trial.md"), TRIAL);
  await lib.attachFile(work, join(root, "trial.md"), { source: "test" });
  lib.addTag(work, "include");
  lib.close();
  const m = createMatrix(ws, { title: "Route test", columns: normalizeColumns([{ name: "Design", type: "text" }, { name: "N", type: "number" }]), works: [work] });
  return { root, ws, work, id: m.id };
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

test("the matrix routes: pick works, run with a model, look at a cell, edit it, export", async () => {
  const w = await workspace();
  const model = await stub();
  const { port, child } = await serve(w.ws);
  const call = async (path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/matrix/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return r;
  };
  try {
    const state = (await (await call("state")).json()) as { matrices: { id: string }[]; presets: unknown[]; tags: { name: string }[] };
    assert.equal(state.presets.length, 10);
    assert.deepEqual(state.matrices.map((m) => m.id), [w.id]);
    assert.deepEqual(state.tags.map((t) => t.name), ["include"]);
    const works = (await (await call("works?tag=include")).json()) as { works: { id: number; hasText: boolean }[] };
    assert.deepEqual(works.works.map((x) => [x.id, x.hasText]), [[w.work, true]]);
    assert.equal((await call("run", { id: w.id })).status, 500); // no model chosen: the page shows the message
    assert.equal((await call("run", { id: w.id, model: { provider: "openai-compatible", name: "stub", baseUrl: `http://127.0.0.1:${model.port}/v1` } })).status, 202);
    for (let i = 0; i < 100; i++) {
      const job = (await (await fetch(`http://127.0.0.1:${port}/api/job`)).json()) as { running: boolean; error?: string };
      assert.ok(!job.error, job.error);
      if (!job.running) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const got = (await (await call(`get?id=${w.id}`)).json()) as { matrix: { rows: Record<string, Record<string, { status: string; value: string }>> }; works: Record<string, { title: string }> };
    assert.equal(got.matrix.rows[String(w.work)]!.design!.status, "extracted", JSON.stringify(got.matrix.rows));
    assert.equal(got.matrix.rows[String(w.work)]!.n!.value, "48");
    assert.equal(got.works[String(w.work)]!.title, "Spacing trial");
    const detail = (await (await call(`cell?id=${w.id}&work=${w.work}&col=design`)).json()) as { passage: { text: string; section: string } };
    assert.match(detail.passage.text, /funded by a small teaching grant/);
    const edited = (await (await call("cell", { id: w.id, work: w.work, col: "n", action: "edit", value: "47" })).json()) as typeof got;
    assert.equal(edited.matrix.rows[String(w.work)]!.n!.status, "edited by you");
    await call("cell", { id: w.id, work: w.work, col: "design", action: "check" });
    assert.equal(readMatrix(w.ws, w.id).rows[String(w.work)]!.design!.status, "checked by you");
    const csv = await call(`export.csv?id=${w.id}`);
    assert.match(csv.headers.get("content-type")!, /csv/);
    assert.match(await csv.text(), /Design \(quote\)/);
    assert.match(await (await call(`export.md?id=${w.id}`)).text(), /# Route test/);
    assert.equal((await call(`get?id=..%2Fx`)).status, 500);
  } finally {
    child.kill();
    model.close();
  }
});

test("urt matrix new, show, export and score work on the library of a workspace; urt_matrix_get reads it", async () => {
  const w = await workspace();
  const out: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  try {
    const run = async (sub: string, args: string[], values: Record<string, string | boolean | undefined> = {}) => matrixCommand.run({ name: "matrix", args: [sub, ...args], dirArg: sub, values: { workspace: w.ws, ...values } });
    await run("new", [], { title: "From the command line", tag: "include", columns: "design,n,Blind:yes-no,Arm:one-of:RCT|Cohort" });
    assert.match(out.join("\n"), /Created from-the-command-line: 1 works, 4 columns/);
    await assert.rejects(run("new", [], { title: "x" }), /Choose works/);
    await assert.rejects(run("new", [], { title: "x", all: true, columns: "Arm:one-of:RCT" }), /at least two/);
    out.length = 0;
    await run("show", [w.id]);
    assert.match(out.join("\n"), /Route test[\s\S]*Spacing trial[\s\S]*N: \(not extracted\)/);
    // A gold file for a matrix that has not been run counts the cells as not extracted.
    writeFileSync(join(w.root, "gold.csv"), "doi,Design,N\r\n10.1000/trial,randomised controlled trial,48\r\n");
    out.length = 0;
    await run("score", [w.id, join(w.root, "gold.csv")]);
    assert.match(out.join("\n"), /Design\s+0\s+0\s+0\s+0\s+0\s+0\s+0\s+1/);
    const tool = (await loadMcpTools()).find((t) => t.name === "urt_matrix_get");
    assert.equal(tool!.name, "urt_matrix_get");
    assert.equal(tool!.readOnly, true);
    const list = await tool!.run({}, { workspace: w.ws, say: () => {} });
    assert.match(list.text, /route-test: Route test/);
    const one = await tool!.run({ matrix: w.id }, { workspace: w.ws, say: () => {} });
    assert.match(one.text, /Spacing trial/);
  } finally {
    console.log = log;
  }
});

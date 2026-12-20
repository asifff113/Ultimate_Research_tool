import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { askEvidence, openLibrary, type ChatModel, type Fetcher } from "@urt/core";
import evidenceCommand from "../src/commands/evidence.ts";
import { loadMcpTools } from "../src/mcp-tools/index.ts";

const here = dirname(fileURLToPath(import.meta.url));

// A hand-written fictional paper, a fetcher that returns it from "OpenAlex", and a model that reads it.
const ABSTRACT = "We ran a randomised controlled trial with 120 students at several schools. Students who practised with spacing recalled more words after one week than students who practised in one block.";
const index: Record<string, number[]> = {};
ABSTRACT.split(" ").forEach((w, i) => (index[w] ??= []).push(i));
const fetcher: Fetcher = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ results: [{ id: "https://openalex.org/W1", doi: "https://doi.org/10.1000/s1", title: "Spacing in primary school lessons: a trial", publication_year: 2019, authorships: [{ author: { display_name: "Ada Test" } }], cited_by_count: 3, abstract_inverted_index: index, type: "article", is_retracted: false }] }) });
const model: ChatModel = {
  provider: "fake", model: "fake-1", remote: false,
  complete: async () => JSON.stringify({ verdict: "supports", finding: "Spacing gave better recall.", quote: "Students who practised with spacing recalled more words after one week", passage: "", design: "RCT", design_quote: "We ran a randomised controlled trial with 120 students", sample_size: "120", sample_quote: "randomised controlled trial with 120 students" }),
};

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

test("the evidence routes list, show, add to the library and delete a saved answer; the searches come from the question's words", async () => {
  const ws = join(mkdtempSync(join(tmpdir(), "urt-evidence-")), "papers");
  const run = await askEvidence(ws, { question: "Does spaced practice improve recall in school students?", model, sources: ["openalex"], fetcher, pause: 0 });
  const { port, child } = await serve(ws);
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/api/evidence/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const state = (await (await call("state")).json()) as { runs: { id: string; summary: { answer: string } }[]; defaults: string[]; rule: string[] };
    assert.deepEqual(state.runs.map((r) => [r.id, r.summary.answer]), [[run.id, "too few studies"]]);
    assert.deepEqual(state.defaults, ["openalex", "pubmed", "europepmc"]);
    assert.match(state.rule.join(" "), /fewer than 5/);
    const got = (await (await call(`get?id=${run.id}`)).json()) as { run: { papers: { verdict: string; quote: string; design: string; n: number }[] }; summary: { sentence: string } };
    assert.deepEqual([got.run.papers[0]!.verdict, got.run.papers[0]!.design, got.run.papers[0]!.n], ["supports", "RCT", 120]);
    assert.match(got.summary.sentence, /^Too few studies: 1 paper with a direction/);
    const q = (await (await call("queries", { question: "Does spaced practice improve recall in school students?" })).json()) as { queries: string[] };
    assert.deepEqual(q.queries, ["spaced practice improve recall school students"]);
    assert.equal((await call("ask", { question: "x" })).status, 500, "no model chosen: the page shows the message");
    assert.equal((await call("get?id=..%2Fx")).status, 500);
    const added = (await (await call("add-to-library", { id: run.id })).json()) as { message: string };
    assert.match(added.message, /1 added/);
    const lib = openLibrary(ws);
    assert.ok(lib.findWork({ doi: "10.1000/s1" }));
    lib.close();
    await call("delete", { id: run.id });
    assert.deepEqual(((await (await call("state")).json()) as { runs: unknown[] }).runs, []);
  } finally {
    child.kill();
  }
});

test("urt evidence show and list print the answer with its counts and rule; urt_evidence_get reads it", async () => {
  const ws = join(mkdtempSync(join(tmpdir(), "urt-evidence-")), "papers");
  const run = await askEvidence(ws, { question: "Does spaced practice improve recall in school students?", model, sources: ["openalex"], fetcher, pause: 0 });
  const out: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  try {
    await evidenceCommand.run({ name: "evidence", args: ["list"], dirArg: "list", values: { workspace: ws } });
    assert.match(out.join("\n"), /TOO FEW STUDIES/);
    out.length = 0;
    await evidenceCommand.run({ name: "evidence", args: ["show", run.id], dirArg: "show", values: { workspace: ws } });
    const text = out.join("\n");
    assert.match(text, /Too few studies: 1 paper with a direction/);
    assert.match(text, /1 support · 0 oppose/);
    assert.match(text, /"Students who practised with spacing recalled more words after one week"/);
    assert.match(text, /The rule:/);
    await assert.rejects(async () => evidenceCommand.run({ name: "evidence", args: ["ask"], dirArg: "ask", values: { workspace: ws } }), /Usage: urt evidence ask/);
    const tool = (await loadMcpTools()).find((t) => t.name === "urt_evidence_get")!;
    assert.equal(tool.readOnly, true);
    assert.match((await tool.run({}, { workspace: ws, say: () => {} })).text, new RegExp(`${run.id}: Does spaced practice`));
    assert.match((await tool.run({ id: run.id }, { workspace: ws, say: () => {} })).text, /Spacing in primary school lessons/);
  } finally {
    console.log = log;
  }
});

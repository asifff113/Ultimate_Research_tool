import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DRAFT_RULE, citationReportFile, initProject, openLibrary, paths, writeState } from "@urt/core";
import citationCheck from "../src/commands/citation-check.ts";
import { loadMcpTools } from "../src/mcp-tools/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const GOLD = join(here, "..", "..", "core", "test", "citation-check", "gold.jsonl");

async function captured(run: () => Promise<void>): Promise<string> {
  const out: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  try {
    await run();
  } finally {
    console.log = log;
  }
  return out.join("\n");
}

function paper() {
  const ws = join(mkdtempSync(join(tmpdir(), "urt-cc-")), "papers");
  const dir = join(ws, "my-paper");
  mkdirSync(dir, { recursive: true });
  initProject(dir, { title: "My paper" });
  return { ws, dir };
}

test("urt citation-check score prints precision and recall per class; citing pairs need no model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-cc-gold-"));
  const citingOnly = readFileSync(GOLD, "utf8").split("\n").filter((l) => l.includes('"kind":"citing"')).join("\n") + "\n";
  writeFileSync(join(dir, "citing.jsonl"), citingOnly);
  const text = await captured(() => Promise.resolve(citationCheck.run({ name: "citation-check", args: ["score", join(dir, "citing.jsonl")], dirArg: "score", values: {} })));
  assert.match(text, /Citing statements: 13 pairs, labelled by rule/);
  assert.match(text, /supports\s+4\s+3\s+3\s+100%\s+75%/);
  assert.match(text, /mentions\s+4\s+6\s+4\s+67%\s+100%/);
  assert.match(text, /c13: gold contrasts, given mentions/);
});

test("a correction is stored by the command and the paper's saved report shows it; the MCP tool reads the report and runs no model", async () => {
  const { ws, dir } = paper();
  const tool = (await loadMcpTools()).find((t) => t.name === "urt_citation_check_draft")!;
  assert.equal(tool.readOnly, true);
  const none = await tool.run({ paper: "my-paper" }, { workspace: ws, say: () => {} });
  assert.match(none.text, /has not been checked yet/);
  await assert.rejects(tool.run({ paper: "../elsewhere" }, { workspace: ws, say: () => {} }), /inside the workspace/);

  const id = "0123456789ab";
  const finding = { id, sentenceId: "S1", section: "Introduction", paragraph: 1, sentence: "Spacing helps [@spaced2020].", citekey: "spaced2020", workId: 1, workTitle: "Spacing study notes", auto: "partly", label: "partly", quote: "Recall after one week was 72% in the spaced group.", passage: "P3", passageSection: "Results", page: 0, passageText: "Recall after one week was 72% in the spaced group.", basis: "full text", reason: "", why: "", missingNumbers: [], tried: null, source: "test", fetchedAt: "", license: "CC-BY-4.0", licenseUrl: "", correction: null };
  writeState(citationReportFile(dir), {
    version: 1, checked: "2026-12-20T10:00:00.000Z", title: "My paper", source: "project", model: "fake:x", temperature: 0, runId: "", rule: DRAFT_RULE, findings: [finding], notes: [],
    coverage: { databases: "your library", date: "2026-12-20", pairs: 1, byLabel: { partly: 1 }, fullText: 1, abstractOnly: 0, noText: 0, notInLibrary: 0, summary: "1 citation checked." },
  });
  const before = await tool.run({ paper: "my-paper" }, { workspace: ws, say: () => {} });
  assert.match(before.text, /PARTLY \[@spaced2020\]/);

  const said = await captured(() => Promise.resolve(citationCheck.run({ name: "citation-check", args: ["correct", "draft", id, "supported"], dirArg: "correct", values: { workspace: ws, note: "fine for my purpose" } })));
  assert.match(said, /Saved: draft 0123456789ab is now "supported"/);
  const after = await tool.run({ paper: "my-paper" }, { workspace: ws, say: () => {} });
  assert.match(after.text, /SUPPORTED \[@spaced2020\].*changed by the researcher; the check said partly/);

  await assert.rejects(Promise.resolve(citationCheck.run({ name: "citation-check", args: ["correct", "draft", id, "supports"], dirArg: "correct", values: { workspace: ws } })), /not a label of the draft check/);
  const back = await captured(() => Promise.resolve(citationCheck.run({ name: "citation-check", args: ["correct", "draft", id, "reset"], dirArg: "correct", values: { workspace: ws } })));
  assert.match(back, /Taken back/);
  assert.match((await tool.run({ paper: "my-paper" }, { workspace: ws, say: () => {} })).text, /PARTLY/);
});

// ---------- the routes, with a model on this computer that answers from a fixed table ----------

const QUOTE = "Recall after one week was 72% in the spaced group and 55% in the massed group.";
const TEXT = `# Spacing notes

## Results

${QUOTE} The difference was larger for rare words than for common words.
`;

async function stubModel(): Promise<{ port: number; close: () => void }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const user: string = JSON.parse(body).messages.at(-1).content;
      const reply = /After one week/.test(user)
        ? { label: "supported", passage: "P2", quote: QUOTE, why: "Same figures." }
        : { label: "supported", passage: "P2", quote: "Rare words did better than common words in every single group.", why: "invented" };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(reply) }, finish_reason: null }] })}\n\n`);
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

async function serveWorkspace(ws: string): Promise<{ port: number; child: ChildProcess }> {
  const port = await freePort();
  const script = `const { serve } = await import(${JSON.stringify(pathToFileURL(join(here, "..", "src", "serve.ts")).href)});
serve(${JSON.stringify(ws)}, ${port}, { onListening: () => console.log("READY") });`;
  const home = mkdtempSync(join(tmpdir(), "urt-home-"));
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, USERPROFILE: home, URT_HOME: join(home, ".urt"), SEMANTIC_SCHOLAR_API_KEY: "" } });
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

test("the routes: check a paper's citations with a model, read the report, correct a label, ask for citing sentences without a key", async () => {
  const { ws, dir } = paper();
  const lib = openLibrary(ws);
  const work = lib.addWork({ title: "Spacing notes", year: "2020", doi: "10.1000/spaced", citekey: "spaced2020" }).id;
  writeFileSync(join(dirname(ws), "spacing.md"), TEXT);
  await lib.attachFile(work, join(dirname(ws), "spacing.md"), { source: "test", license: "CC-BY-4.0" });
  lib.close();
  writeState(paths(dir).draft, {
    title: "My paper", abstract: "", model: "x", generatedAt: "2026-12-20T00:00:00Z",
    sections: [{ id: "intro", heading: "Introduction", text: "After one week the spaced group recalled 72% and the massed group 55% [@spaced2020]. Rare words gained most from spacing [@spaced2020]. Mood improves after exercise [@nowhere2000]." }],
  });
  const model = await stubModel();
  const { port, child } = await serveWorkspace(ws);
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/api/citation-check/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const state = (await (await call("state")).json()) as { projects: { dir: string; hasDraft: boolean }[]; works: { id: number; lookup: boolean }[]; hasKey: boolean };
    assert.deepEqual(state.projects.map((p) => p.hasDraft), [true]);
    assert.deepEqual(state.works.map((w) => [w.id, w.lookup]), [[work, true]]);
    assert.equal(state.hasKey, false);

    assert.equal((await call("check", { dir: dirname(dir) })).status, 500, "a folder that is not a paper of the workspace is refused");
    assert.equal((await call("check", { dir })).status, 500, "no model chosen: the page shows the message");
    assert.equal((await call("check", { dir, model: { provider: "openai-compatible", name: "stub", baseUrl: `http://127.0.0.1:${model.port}/v1` } })).status, 202);
    for (let i = 0; i < 100; i++) {
      const job = (await (await fetch(`http://127.0.0.1:${port}/api/job`)).json()) as { running: boolean; error?: string };
      assert.ok(!job.error, job.error);
      if (!job.running) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const got = (await (await call(`report?dir=${encodeURIComponent(dir)}`)).json()) as { report: { findings: { id: string; label: string; quote: string; reason: string }[]; coverage: { byLabel: Record<string, number> } }; flags: { rule: string }[] };
    const byLabel = got.report.findings.map((f) => f.label).sort();
    assert.deepEqual(byLabel, ["cannot check", "cannot check", "supported"]);
    const ok = got.report.findings.find((f) => f.label === "supported")!;
    assert.equal(ok.quote, QUOTE);
    assert.ok(got.report.findings.some((f) => /not in your library/.test(f.reason)));
    assert.ok(got.report.findings.some((f) => /^dropped: /.test(f.reason)));
    assert.deepEqual([...new Set(got.flags.map((f) => f.rule))], ["CC003"]);

    const bad = got.report.findings.find((f) => f.reason.startsWith("dropped"))!;
    assert.equal((await call("correct", { kind: "draft", id: bad.id, label: "partly", was: "cannot check", note: "I read it myself" })).status, 200);
    assert.equal((await call("correct", { kind: "draft", id: bad.id, label: "nonsense" })).status, 500);
    const again = (await (await call(`report?dir=${encodeURIComponent(dir)}`)).json()) as typeof got;
    assert.equal(again.report.findings.find((f) => f.id === bad.id)!.label, "partly");

    // Without a key, nothing is fetched and the answer says what is missing.
    const citing = (await (await call("citing", { work })).json()) as { report: { available: boolean; notes: string[] } };
    assert.equal(citing.report.available, false);
    assert.match(citing.report.notes[0]!, /Semantic Scholar API key/);
  } finally {
    child.kill();
    model.close();
  }
});

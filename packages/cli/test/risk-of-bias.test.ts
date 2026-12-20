import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openLibrary, readAssessment } from "@urt/core";
import robCommand from "../src/commands/risk-of-bias.ts";

const here = dirname(fileURLToPath(import.meta.url));

const TRIAL = `# Spacing trial

## Abstract

We tested spaced practice against massed practice in a school sample.

## Methods

Students were assigned by a computer-generated random number list prepared by a statistician who took no part in recruitment. Allocation was kept in sealed opaque envelopes until each student was enrolled.
`;

/** An OpenAI-compatible server on this computer: question 1.1 and 1.2 are answered Y with a real quote, 1.3 with an invented one. */
async function stub(): Promise<{ port: number; close: () => void }> {
  const quotes: Record<string, string> = {
    "1.1": "Students were assigned by a computer-generated random number list prepared by a statistician",
    "1.2": "Allocation was kept in sealed opaque envelopes until each student was enrolled.",
    "1.3": "The groups differed greatly at baseline in age and prior knowledge scores.",
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const user: string = JSON.parse(body).messages.at(-1).content;
      const ids = [...user.matchAll(/question id "([^"]+)"/g)].map((m) => m[1]!);
      const answers = ids.map((id) => ({ id, answer: id === "1.3" ? "Y" : "Y", quote: quotes[id] ?? "", passage: "" }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ answers }) }, finish_reason: null }] })}\n\n`);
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
  const root = mkdtempSync(join(tmpdir(), "urt-rob-"));
  const ws = join(root, "papers");
  const lib = openLibrary(ws);
  const work = lib.addWork({ title: "Spacing trial", doi: "10.1000/trial", year: "2020", authors: ["Ada Test"] }).id;
  writeFileSync(join(root, "trial.md"), TRIAL);
  await lib.attachFile(work, join(root, "trial.md"), { source: "test" });
  lib.close();
  return { root, ws, work };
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

test("the risk-of-bias routes: create, pre-fill with a model, confirm, judge, compare blind, export", async () => {
  const w = await workspace();
  const model = await stub();
  const { port, child } = await serve(w.ws);
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/api/risk-of-bias/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  type View = { assessment: { id: string }; domains: { id: string; level: string | null; provisional: string | null; questions: { key: string; answer: { confirmed: unknown; suggestion: { value: string } | null; rejected: { reason: string } | null } }[] }[]; overall: { level: string | null }; partners: { id: string; finished: boolean }[] };
  try {
    const state = (await (await call("state")).json()) as { tools: { id: string; hasQuestions: boolean }[]; assessments: unknown[] };
    assert.deepEqual(state.tools.map((t) => [t.id, t.hasQuestions]), [["rob2", false], ["robins-i", false]]);
    const created = (await (await call("create", { workIds: [w.work], tool: "rob2", outcome: "recall" })).json()) as { ids: string[] };
    const id = created.ids[0]!;
    // No question file: suggestions cannot be asked for.
    const chosen = { provider: "openai-compatible", name: "stub", baseUrl: `http://127.0.0.1:${model.port}/v1` };
    const refused = await call("prefill", { id, model: chosen });
    assert.equal(refused.status, 500);
    assert.match(((await refused.json()) as { error: string }).error, /official question text/);
    // Our own stand-in text, pasted as the page does.
    assert.equal((await call("questions", { tool: "rob2", text: JSON.stringify({ tool: "rob2", questions: { "1.1": "Stand-in one.", "1.2": "Stand-in two.", "1.3": "Stand-in three." } }) })).status, 200);
    assert.equal((await call("questions", { tool: "rob2", text: "{}" })).status, 500);
    assert.equal((await call("prefill", { id })).status, 500); // no model chosen
    assert.equal((await call("prefill", { id, model: chosen })).status, 202);
    for (let i = 0; i < 100; i++) {
      const job = (await (await fetch(`http://127.0.0.1:${port}/api/job`)).json()) as { running: boolean; error?: string };
      assert.ok(!job.error, job.error);
      if (!job.running) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    let v = (await (await call(`get?id=${id}`)).json()) as View;
    const d1 = v.domains.find((d) => d.id === "d1")!;
    assert.equal(d1.questions[0]!.answer.suggestion!.value, "Y");
    assert.equal(d1.questions[2]!.answer.suggestion, null, "the invented quote of 1.3 was dropped");
    assert.equal(d1.questions[2]!.answer.rejected!.reason, "quote-not-found");
    assert.equal(d1.level, null, "suggestions are not answers");
    assert.equal(v.overall.level, null);
    // Confirm the two suggestions, answer 1.3 yourself.
    for (const q of d1.questions.slice(0, 2)) await call("answer", { id, key: q.key, action: "confirm" });
    assert.equal(((await (await call("answer", { id, key: d1.questions[2]!.key, action: "confirm", value: "N" })).json()) as View).domains[0]!.level, "low");
    // A judgement of your own needs a reason.
    assert.equal((await call("override", { id, target: "d2", level: "high", reason: "" })).status, 500);
    v = (await (await call("override", { id, target: "d2", level: "high", reason: "Checked by hand." })).json()) as View;
    assert.equal(v.domains.find((d) => d.id === "d2")!.level, "high");
    // A second reviewer: blind until both are finished.
    const second = (await (await call("create", { workIds: [w.work], tool: "rob2", outcome: "recall", reviewer: "Second" })).json()) as { ids: string[] };
    v = (await (await call(`get?id=${id}`)).json()) as View;
    assert.deepEqual(v.partners.map((p) => p.id), second.ids);
    // Blind mode: what the other reviewer answered is never in this reviewer's view.
    await call("answer", { id: second.ids[0], key: "d1:main:1.1", action: "confirm", value: "N", quote: "SECRETQUOTE" });
    assert.ok(!JSON.stringify(await (await call(`get?id=${id}`)).json()).includes("SECRETQUOTE"));
    const early = await call(`compare?id=${id}&with=${second.ids[0]}`);
    assert.equal(early.status, 500);
    assert.match(((await early.json()) as { error: string }).error, /Blind mode/);
    await call("finish", { id, finished: true });
    await call("finish", { id: second.ids[0], finished: true });
    const cmp = (await (await call(`compare?id=${id}&with=${second.ids[0]}`)).json()) as { comparison: { all: { compared: number } } };
    assert.equal(cmp.comparison.all.compared, 1);
    // Outputs.
    const svg = await call(`chart.svg?ids=${id}`);
    assert.match(svg.headers.get("content-type")!, /svg/);
    assert.match(await svg.text(), /<svg /);
    assert.match(await (await call(`chart.svg?ids=${id}&kind=bars`)).text(), /Overall risk of bias/);
    assert.match(await (await call(`export.csv?ids=${id}`)).text(), /Low risk of bias,1\.1=Y; 1\.2=Y; 1\.3=N/);
    assert.match(((await (await call(`methods?ids=${id}`)).json()) as { text: string }).text, /RoB 2/);
    assert.equal((await call(`get?id=..%2Fx`)).status, 500);
    assert.equal(readAssessment(w.ws, id).answers["d1:main:1.3"]!.confirmed!.from, "you");
  } finally {
    child.kill();
    model.close();
  }
});

test("urt risk-of-bias new, answer, show, judge and export work on a workspace", async () => {
  const w = await workspace();
  const out: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  try {
    const run = async (sub: string, args: string[], values: Record<string, string | boolean | undefined> = {}) => robCommand.run({ name: "risk-of-bias", args: [sub, ...args], dirArg: sub, values: { workspace: w.ws, ...values } });
    await assert.rejects(run("new", [], { tool: "rob2" }), /Choose works/);
    await assert.rejects(run("new", [], { tool: "nope", works: String(w.work) }), /no risk-of-bias tool/);
    await run("new", [], { tool: "rob2", works: String(w.work), outcome: "Recall" });
    const id = /Created (\S+):/.exec(out.join("\n").replace(/\x1b\[[0-9;]*m/g, ""))![1]!;
    await run("answer", [id, "1.1=Y", "1.2=Y", "1.3=PN"]);
    await assert.rejects(run("answer", [id, "1.1=Maybe"]), /should look like/);
    await assert.rejects(run("answer", [id, "9.9=Y"]), /no question 9.9/);
    out.length = 0;
    await run("show", [id]);
    const shown = out.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
    assert.match(shown, /Bias arising from the randomization process: Low risk of bias/);
    assert.match(shown, /only question ids are shown/);
    assert.match(shown, /Overall: pending/);
    await assert.rejects(run("judge", [id, "overall", "high"]), /reason/);
    await run("judge", [id, "overall", "high"], { reason: "Fatal flaw." });
    await run("export", [id], { format: "methods", out: join(w.root, "m.txt") });
    assert.match(readFileSync(join(w.root, "m.txt"), "utf8"), /Ultimate Research Tool version/);
    await run("export", [id], { format: "csv", out: join(w.root, "r.csv") });
    assert.match(readFileSync(join(w.root, "r.csv"), "utf8"), /High risk of bias \(set by reviewer\)/);
    await run("export", [id], { out: join(w.root, "t.svg") });
    assert.match(readFileSync(join(w.root, "t.svg"), "utf8"), /^<svg /);
    await assert.rejects(run("prefill", [id]), /official question text/);
  } finally {
    console.log = log;
  }
});

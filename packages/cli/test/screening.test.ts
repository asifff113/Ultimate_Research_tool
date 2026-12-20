import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readProject } from "@urt/core";
import screeningCommand from "../src/commands/screening.ts";
import { loadMcpTools } from "../src/mcp-tools/index.ts";

const here = dirname(fileURLToPath(import.meta.url));

// Hand-written records: sleep and memory (relevant) against tax (not).
const rows = Array.from({ length: 40 }, (_, i) => (i % 4 === 0
  ? `Sleep and memory consolidation study ${i},"Adults slept and recall was scored after a night of sleep, group ${i}.",1`
  : `Tax policy and firm revenue study ${i},"Firms reported revenue and tax compliance in a panel, wave ${i}.",0`));
const CSV = `title,abstract,label\n${rows.join("\n")}\n`;

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(ok));
  return port;
}

/** An OpenAI-compatible server on this computer: it includes records about sleep and quotes their title, and invents a quote for the rest. */
async function stub(): Promise<{ port: number; close: () => void }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const user: string = JSON.parse(body).messages.at(-1).content;
      const title = /Title: (.*)\n/.exec(user)![1]!;
      const answer = title.startsWith("Sleep") ? { vote: "include", quote: title, reason: "about sleep" } : { vote: "exclude", quote: "words that are not in the record", reason: "not about sleep" };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(answer) }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      res.end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { port: (server.address() as { port: number }).port, close: () => server.close() };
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

test("urt screening: new, next, decide, status, export, simulate; urt_screening_status reads it", async () => {
  const root = mkdtempSync(join(tmpdir(), "urt-screening-"));
  const ws = join(root, "papers");
  writeFileSync(join(root, "records.csv"), CSV);
  const out: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  try {
    const run = async (sub: string, args: string[], values: Record<string, string | boolean | undefined> = {}) => screeningCommand.run({ name: "screening", args: [sub, ...args], dirArg: sub, values: { workspace: ws, ...values } });
    await run("new", [], { title: "Sleep review", csv: join(root, "records.csv"), include: "Adults;About sleep", exclude: "Not about sleep;Not a human sample" });
    assert.match(out.join("\n"), /Created sleep-review: 40 records, 4 criteria/);
    out.length = 0;
    await run("next", ["sleep-review"]);
    assert.match(out.join("\n"), /Random sample/);
    assert.match(out.join("\n"), /Decide: urt screening decide sleep-review \d+ include\|exclude\|maybe/);
    await assert.rejects(run("decide", ["sleep-review", "1", "exclude"]), /Say why/);
    await run("decide", ["sleep-review", "1", "include"]);
    await run("decide", ["sleep-review", "2", "exclude"], { criterion: "e1" });
    out.length = 0;
    await run("status", ["sleep-review"]);
    const text = out.join("\n");
    assert.match(text, /Screened 2 of 40/);
    assert.match(text, /Keep screening\. Nothing yet says you can stop/);
    assert.match(text, /identified 40, screened 2, excluded 1/);
    assert.equal(readProject(ws, "sleep-review").decisions.length, 2);
    await run("export", ["sleep-review"], { format: "history", out: join(root, "history.csv") });
    assert.match(readFileSync(join(root, "history.csv"), "utf8"), /seq,record,title,reviewer,stage,decision,reason,order,via,time,note/);
    out.length = 0;
    await run("simulate", [join(root, "records.csv")]);
    assert.match(out.join("\n"), /40 records, 10 relevant/);
    assert.match(out.join("\n"), /Work saved over sampling \(WSS\): /);
    const tool = (await loadMcpTools()).find((t) => t.name === "urt_screening_status")!;
    assert.equal(tool.readOnly, true);
    assert.match((await tool.run({}, { workspace: ws, say: () => {} })).text, /sleep-review: Sleep review \(40 records, 2 decisions/);
    const one = await tool.run({ project: "sleep-review" }, { workspace: ws, say: () => {} });
    assert.match(one.text, /2 of 40 screened/);
    assert.match(one.text, /PRISMA: \{"databases":40/);
  } finally {
    console.log = log;
  }
});

test("the screening routes: make a project, decide, stop check, model reviewer, export", async () => {
  const root = mkdtempSync(join(tmpdir(), "urt-screening-"));
  const ws = join(root, "papers");
  const model = await stub();
  const { port, child } = await serve(ws);
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/api/screening/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const made = (await (await call("new", { title: "Route test", source: { kind: "csv", text: CSV, name: "records.csv" }, include: ["About sleep"], exclude: ["Not about sleep"] })).json()) as { id: string };
    assert.equal(made.id, "route-test");
    const got = (await (await call(`get?id=${made.id}`)).json()) as { next: { record: { id: number; title: string }; via: string }; status: { records: number } };
    assert.equal(got.status.records, 40);
    assert.equal(got.next.via, "random-sample");
    // Excluding needs a reason; the page shows the message.
    assert.equal((await call("decide", { id: made.id, reviewer: "reviewer", record: got.next.record.id, decision: "exclude" })).status, 500);
    let view = got;
    for (let i = 0; i < 12; i++) {
      const yes = view.next.record.title.startsWith("Sleep");
      view = (await (await call("decide", { id: made.id, reviewer: "reviewer", record: view.next.record.id, decision: yes ? "include" : "exclude", ...(yes ? {} : { criterion: "e1" }) })).json()) as typeof got;
    }
    assert.equal(view.next.via, "ranked");
    assert.ok(view.next.record.title.startsWith("Sleep"), view.next.record.title); // the order learned what you include
    const chk = (await (await call("check", { id: made.id, reviewer: "reviewer" })).json()) as { status: { stop: { canStop: boolean; check: { size: number } } } };
    assert.equal(chk.status.stop.canStop, false);
    assert.ok(chk.status.stop.check.size > 0);
    // The model reviewer needs the comparison first.
    assert.equal((await call("model", { id: made.id, action: "on" })).status, 500);
    const choice = { provider: "openai-compatible", name: "stub", baseUrl: `http://127.0.0.1:${model.port}/v1` };
    assert.equal((await call("model", { id: made.id, action: "calibrate", model: choice })).status, 202);
    for (let i = 0; i < 100; i++) {
      const job = (await (await fetch(`http://127.0.0.1:${port}/api/job`)).json()) as { running: boolean; error?: string };
      assert.ok(!job.error, job.error);
      if (!job.running) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const p = readProject(ws, made.id);
    assert.ok(p.model.calibration && p.model.calibration.n > 0);
    // The stub quotes nothing real when it excludes: those votes became "unsure", so nothing is excluded for you.
    assert.ok(p.model.votes.some((v) => v.claimed === "exclude" && v.vote === "unsure"));
    assert.equal(p.model.calibration.specificity, 0);
    assert.equal((await call("model", { id: made.id, action: "on" })).status, 200);
    const csv = await call(`export?id=${made.id}&format=history`);
    assert.match(csv.headers.get("content-type")!, /csv/);
    assert.equal((await csv.text()).trim().split("\n").length, 13);
    assert.equal((await call("export?id=route-test&format=prisma")).status, 200);
    assert.equal((await call("get?id=..%2Fx")).status, 500);
    assert.match(readFileSync(join(ws, "library", "screening", "route-test.json"), "utf8"), /"decisions"/);
  } finally {
    child.kill();
    model.close();
  }
});

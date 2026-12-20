import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openLibrary, saveMatrix } from "@urt/core";
import gapsCommand from "../src/commands/gaps.ts";
import { corpusMatrix, paperText } from "../../core/test/gaps/corpus.ts";

const here = dirname(fileURLToPath(import.meta.url));

/** A workspace whose library holds T17's twelve fictional papers (ids 1 to 12) and the corpus matrix over them. */
function workspace() {
  const ws = join(mkdtempSync(join(tmpdir(), "urt-gaps-")), "papers");
  const lib = openLibrary(ws);
  for (let n = 1; n <= 12; n++) {
    const t = paperText(n);
    lib.addWork({ title: /^title: "(.*)"$/m.exec(t)![1]!, doi: `10.0000/fictional.${String(n).padStart(2, "0")}`, year: /^year: (\d+)$/m.exec(t)![1]!, authors: [`Author ${n}`] });
  }
  lib.close();
  saveMatrix(ws, corpusMatrix().matrix);
  return ws;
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

test("the gaps routes: choose axes, see the grid, the stated list and the contradictions apart, export each", async () => {
  const ws = workspace();
  const { port, child } = await serve(ws);
  const call = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/api/gaps/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const state = (await (await call("state")).json()) as { matrices: { id: string }[] };
    assert.deepEqual(state.matrices.map((m) => m.id), ["corpus"]);
    const before = (await (await call("get?id=corpus")).json()) as { grid: unknown; stated: { source: string }; contradictions: { needs: string[] } };
    assert.equal(before.grid, null);
    assert.equal(before.stated.source, "column");
    assert.deepEqual(before.contradictions.needs, []);
    assert.equal((await call("settings", { id: "corpus", axes: [{ column: "nope" }, { column: "design" }] })).status, 500);
    const saved = await call("settings", {
      id: "corpus",
      axes: [{ column: "design" }, { column: "year", bin: 5 }],
      synonyms: [{ canonical: "students of one course or college", aliases: ["first-year undergraduates at Brackenmoor Polytechnic", "students at Tamsin Valley College"] }, { canonical: "exam score", aliases: ["score on the end-of-term exam, out of 100", "mean exam score across four subjects"] }],
    });
    assert.equal(saved.status, 200);
    const got = (await (await call("get?id=corpus")).json()) as {
      grid: { gaps: { text: string; count: number }[]; cells: { count: number }[]; counted: number };
      stated: { groups: { theme: string; items: { quote: string }[] }[] };
      contradictions: { groups: { pairs: { kind: string }[] }[] };
    };
    assert.equal(got.grid.counted, 12);
    assert.equal(got.grid.gaps.length, 9);
    assert.match(got.grid.gaps[0]!.text, /^No study in your matrix of 12 papers has: /);
    assert.ok(got.stated.groups.every((g) => g.items.every((i) => i.quote)));
    assert.deepEqual(got.contradictions.groups.flatMap((g) => g.pairs.map((p) => p.kind)), ["effect and none"]);
    const grid = await call("export.csv?id=corpus&part=grid");
    assert.match(grid.headers.get("content-type")!, /csv/);
    assert.match(await grid.text(), /^design,Year,studies in the matrix/);
    assert.match(await (await call("export.csv?id=corpus&part=stated")).text(), /^list,theme,kind/);
    assert.match(await (await call("export.csv?id=corpus&part=contradictions")).text(), /effect and none/);
    assert.equal((await call("export.csv?id=corpus&part=all")).status, 500);
    const md = await (await call("export.md?id=corpus")).text();
    assert.ok(md.indexOf("## Gaps shown by the grid") < md.indexOf("## Stated by the authors"));
    assert.equal((await call("quote", { id: "corpus" })).status, 500); // no model chosen
    assert.equal((await call("get?id=..%2Fx")).status, 500);
  } finally {
    child.kill();
  }
});

test("urt gaps grid, stated and contradictions print what the matrix holds", async () => {
  const ws = workspace();
  const out: string[] = [];
  const log = console.log;
  const write = process.stdout.write.bind(process.stdout);
  console.log = (...a: unknown[]) => void out.push(a.join(" "));
  try {
    const run = async (sub: string, values: Record<string, string | boolean | undefined> = {}) => gapsCommand.run({ name: "gaps", args: [sub, "corpus"], dirArg: sub, values: { workspace: ws, ...values } });
    await run("grid", { axes: "design,year:5" });
    const grid = out.join("\n");
    assert.match(grid, /Candidate gaps \(zero or one study in your matrix\): 9/);
    assert.match(grid, /No study in your matrix of 12 papers has: cross-sectional study × 2020–2024\./);
    assert.doesNotMatch(grid, /in the literature/);
    await assert.rejects(run("grid", { axes: "design" }), /two or three axes/);
    await assert.rejects(run("grid", { axes: "design,year:x" }), /size of a bin/);
    out.length = 0;
    await run("grid", { axes: "design,comparator" });
    assert.match(out.join("\n"), /Unknown, not counted \(2\)/);
    out.length = 0;
    await run("stated");
    const stated = out.join("\n");
    assert.match(stated, /Stated by the authors/);
    assert.match(stated, /"The trial ran for one term only\./);
    out.length = 0;
    await run("contradictions", { synonyms: "students of one course or college=first-year undergraduates at Brackenmoor Polytechnic|students at Tamsin Valley College;exam score=score on the end-of-term exam, out of 100|mean exam score across four subjects" });
    assert.match(out.join("\n"), /effect and none/);
    assert.match(out.join("\n"), /"4\.2 points out of 100"/);
    // A file for each list, on its own.
    out.length = 0;
    const file = join(dirname(ws), "stated.csv");
    await run("stated", { out: file });
    assert.match(readFileSync(file, "utf8"), /^list,theme,kind/);
    await assert.rejects(async () => gapsCommand.run({ name: "gaps", args: ["nope", "corpus"], dirArg: "nope", values: { workspace: ws } }), /Usage: urt gaps/);
  } finally {
    console.log = log;
    process.stdout.write = write;
  }
});

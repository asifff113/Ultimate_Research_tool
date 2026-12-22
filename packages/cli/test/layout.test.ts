import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Script } from "node:vm";
import { TOOLS } from "@urt/core";
import { loadCommands } from "../src/commands/index.ts";
import { loadMcpTools } from "../src/mcp-tools/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..", "web", "tools");
const screens = readdirSync(web).filter((f) => f.endsWith(".js"));

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(ok));
  return port;
}

async function start(): Promise<{ port: number; child: ChildProcess }> {
  const home = mkdtempSync(join(tmpdir(), "urt-home-"));
  const port = await freePort();
  const script = `const { serve } = await import(${JSON.stringify(pathToFileURL(join(here, "..", "src", "serve.ts")).href)});
serve(${JSON.stringify(join(home, "papers"))}, ${port}, { onListening: () => console.log("READY") });`;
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

const get = (port: number, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; type: string; body: string }>((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, method: "GET", path, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => ok({ status: res.statusCode!, type: String(res.headers["content-type"]), body: text }));
    });
    req.on("error", fail);
    req.end();
  });

test("every tool screen is a script file named after a tool of tools.ts, and is valid JavaScript", () => {
  const ids = new Set(TOOLS.map((t) => t.id));
  for (const file of screens) {
    const id = file.replace(/\.js$/, "");
    assert.ok(ids.has(id), `${file} is not the id of a tool in packages/core/src/tools.ts`);
    assert.doesNotThrow(() => new Script(readFileSync(join(web, file), "utf8"), { filename: file }), file);
  }
  for (const id of ["literature", "reader", "reviewer", "rebuttal"]) assert.ok(screens.includes(`${id}.js`), id);
});

test("the page loads the screens of the tools, which are served from /tools/ to the app's own page only", async () => {
  const { port, child } = await start();
  try {
    const page = await get(port, "/");
    assert.equal(page.status, 200);
    assert.ok(!page.body.includes("<!--TOOL_SCRIPTS-->"));
    for (const file of screens) {
      assert.ok(page.body.includes(`<script src="/tools/${file}"></script>`), file);
      const script = await get(port, `/tools/${file}`);
      assert.equal(script.status, 200);
      assert.match(script.type, /javascript/);
      assert.equal(script.body, readFileSync(join(web, file), "utf8"));
      // Another website's name for this computer (DNS rebinding) gets nothing.
      assert.equal((await get(port, `/tools/${file}`, { host: "evil.example" })).status, 403);
    }
    // Only the listed files: nothing outside the folder, nothing that is not a screen.
    for (const path of ["/tools/../index.html", "/tools/%2e%2e/index.html", "/tools/", "/tools/nope.js", "/tools/index.html", "/tools/..%5Cindex.html"])
      assert.notEqual((await get(port, path)).status, 200, path);
  } finally {
    child.kill();
  }
});

test("the routes of each tool are reached by its id; other paths are not taken by the tools", async () => {
  const { port, child } = await start();
  try {
    for (const path of ["/api/reviewer/result", "/api/rebuttal/state", "/api/literature/state", "/api/reader/state"]) assert.equal((await get(port, path)).status, 200, path);
    assert.equal((await get(port, "/api/reviewer/nothing")).status, 404);
    assert.equal((await get(port, "/api/library/state")).status, 200);
    assert.equal((await get(port, "/api/review-workflow/state")).status, 200);
    const unknown = await get(port, "/api/made-up-tool/state");
    assert.equal(unknown.status, 409);
    assert.equal(JSON.parse(unknown.body).error, "No paper is open.");
  } finally {
    child.kill();
  }
});

test("the commands of the tools come from their own files and show in the help in a fixed order", async () => {
  const commands = await loadCommands();
  assert.deepEqual(commands.flatMap((c) => c.names), ["review", "respond", "search", "read", "library", "ask", "matrix", "evidence", "screening", "citation-map", "citation-check", "bibliometrics", "risk-of-bias", "statistics", "stats", "gaps", "review-workflow"]);
  for (const c of commands) assert.ok(c.help.startsWith(`  ${c.names[0]} `), c.names[0]);
});

test("the MCP tools of the tools come from their own files", async () => {
  assert.deepEqual((await loadMcpTools()).map((t) => t.name), ["urt_literature_search", "urt_literature_related", "urt_reader_explain", "urt_reader_compare", "urt_library_search", "urt_library_get", "urt_library_add", "urt_library_ask", "urt_matrix_get", "urt_evidence_ask", "urt_evidence_get", "urt_screening_status", "urt_citation_check_draft"]);
  assert.ok(existsSync(join(here, "..", "src", "mcp-tools", "index.ts")));
});

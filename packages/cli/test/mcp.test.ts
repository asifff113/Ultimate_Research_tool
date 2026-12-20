import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMcpServer, toolList, type McpOptions } from "../src/mcp.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");

type Reply = { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, any>; error?: { code: number; message: string; data?: any } };

function client(options: McpOptions) {
  const sent: Reply[] = [];
  const handle = createMcpServer(options, (m) => sent.push(m as Reply));
  let next = 0;
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  return {
    sent,
    handle,
    async call(method: string, params: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
      const id = ++next;
      await handle({ jsonrpc: "2.0", id, method, params: { ...params, _meta: { ...meta, ...extra } } });
      return sent.find((m) => m.id === id)!;
    },
    async tool(name: string, args: Record<string, unknown> = {}) {
      return (await this.call("tools/call", { name, arguments: args })).result!;
    },
  };
}

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), "urt-mcp-"));
  const paper = join(root, "demo");
  cpSync(join(repo, "examples", "hybrid-retrieval"), paper, { recursive: true });
  mkdirSync(join(paper, ".urt"), { recursive: true });
  writeFileSync(
    join(paper, ".urt", "draft.json"),
    JSON.stringify({ title: "Demo", abstract: "Our method outperforms BM25 on Recall@20.", sections: [{ id: "results", heading: "Results", text: "Recall was {{main.bm25.recall_20}}%." }], model: "x:y", generatedAt: "2026-11-30" }),
  );
  return root;
}

test("the new protocol: discover, list, per-request version, and its errors", async () => {
  const c = client({ workspace: workspace() });
  const d = await c.call("server/discover");
  assert.equal(d.result!.resultType, "complete");
  assert.deepEqual(d.result!.supportedVersions, ["2026-07-28"]);
  assert.equal(d.result!._meta["io.modelcontextprotocol/serverInfo"].name, "ultimate-research-tool");
  const list = await c.call("tools/list");
  assert.deepEqual(list.result!.tools.map((t: { name: string }) => t.name), ["urt_write", "urt_revise", "urt_check", "urt_export", "urt_papers", "urt_literature_search", "urt_literature_related", "urt_reader_explain", "urt_reader_compare", "urt_library_search", "urt_library_get", "urt_library_add", "urt_library_ask", "urt_matrix_get", "urt_screening_status", "urt_evidence_ask", "urt_evidence_get", "urt_citation_check_draft"]);
  assert.equal(list.result!.cacheScope, "public");
  assert.equal(list.result!.tools[0].inputSchema.required[0], "text");
  const old = await c.call("tools/list", {}, { "io.modelcontextprotocol/protocolVersion": "1900-01-01" });
  assert.equal(old.error!.code, -32022);
  assert.equal(old.error!.data.requested, "1900-01-01");
  assert.ok(old.error!.data.supported.includes("2025-11-25"));
  await c.handle({ jsonrpc: "2.0", id: 99, method: "tools/list", params: {} });
  assert.equal(c.sent.at(-1)!.error!.code, -32602);
  assert.equal((await c.call("nothing/here")).error!.code, -32601);
});

test("older clients: the handshake, ping, and plain results", async () => {
  const sent: Reply[] = [];
  const handle = createMcpServer({ workspace: workspace() }, (m) => sent.push(m as Reply));
  await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(sent[0]!.result!.protocolVersion, "2025-06-18");
  assert.deepEqual(sent[0]!.result!.capabilities, { tools: {} });
  await handle({ jsonrpc: "2.0", method: "notifications/initialized" });
  await handle({ jsonrpc: "2.0", id: 2, method: "ping" });
  await handle({ jsonrpc: "2.0", id: 3, method: "tools/list" });
  assert.equal(sent.length, 3, "a notification gets no answer");
  assert.equal(sent[2]!.result!.resultType, undefined);
  assert.equal(sent[2]!.result!.tools.length, toolList().length);
  await handle({ jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: "2030-01-01" } });
  assert.equal(sent.at(-1)!.result!.protocolVersion, "2025-11-25");
});

test("check, export and list work on workspace papers, and nothing outside it", async () => {
  const root = workspace();
  const c = client({ workspace: root });
  const papers = await c.tool("urt_papers");
  assert.deepEqual(papers.structuredContent.papers.map((p: { paper: string }) => p.paper), ["demo"]);
  const check = await c.tool("urt_check", { paper: "demo" });
  assert.match(check.content[0].text, /URT110 .*Abstract ¶1/);
  assert.match(check.content[0].text, /Value from the tables: \(71\.4 vs\. 61\.2\)/);
  const out = await c.tool("urt_export", { paper: "demo", formats: ["md"], includeText: true });
  assert.ok(existsSync(join(root, "demo", "out", "paper.md")));
  assert.match(out.content[0].text, /Recall was 61\.2%\./);
  for (const paper of ["..", "../..", repo, ".", "nope"]) {
    const r = await c.tool("urt_check", { paper });
    assert.equal(r.isError, true, paper);
    assert.match(r.content[0].text, /workspace/);
  }
  assert.equal((await c.tool("urt_write", {})).isError, true);
  assert.equal((await c.call("tools/call", { name: "urt_delete" })).error!.code, -32602);
});

test("a call cannot send text to a remote provider the user did not set up", async () => {
  const c = client({ workspace: workspace() });
  const r = await c.tool("urt_revise", { text: "# T\n\nSome draft text that is long enough to count.", provider: "openai" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /not on this computer/);
});

test("writing runs the whole writer and reports progress", async () => {
  // A stand-in model server speaking the OpenAI streaming API.
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const prompt = JSON.parse(body).messages[1].content as string;
      const reply = /Collect every quantitative result/.test(prompt) ? '{"tables":[]}'
        : /List every claim/.test(prompt) ? JSON.stringify({ claims: [{ id: "C1", type: "method", text: "We tested recall.", cells: [], citations: [], strength: "direct" }] })
        : /Plan EVERY section/.test(prompt) ? '{"sections":[]}'
        : "We tested how well students recall words.";
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const root = mkdtempSync(join(tmpdir(), "urt-mcp-"));
  const port = (server.address() as { port: number }).port;
  try {
    const c = client({ workspace: root, provider: "openai-compatible", model: "fake", baseUrl: `http://127.0.0.1:${port}/v1` });
    const r = (await c.call("tools/call", { name: "urt_write", arguments: { text: "# Recall\n\nWe tested recall in 40 students with a word list.", genre: "short-paper" } }, { progressToken: "p1" })).result!;
    assert.equal(r.isError, false, r.content[0].text);
    assert.match(r.content[0].text, /Written: Recall/);
    assert.match(r.content[0].text, /Model: openai-compatible \/ fake \(local\)/);
    assert.ok(existsSync(join(root, r.structuredContent.paper, "out", "paper.docx")));
    const progress = c.sent.filter((m) => m.method === "notifications/progress");
    assert.ok(progress.length > 3);
    assert.ok(progress.every((m, i) => m.params!.progressToken === "p1" && m.params!.progress === i + 1));
    assert.match(readFileSync(join(root, r.structuredContent.paper, "urt.yaml"), "utf8"), /genre: short-paper/);
  } finally {
    server.close();
  }
});

test("the command speaks the protocol on stdio and writes nothing else to stdout", async () => {
  const child = spawn(process.execPath, [join(repo, "packages", "cli", "src", "main.ts"), "mcp", "--workspace", workspace()], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  for (const m of [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {} } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "urt_check", arguments: { paper: "demo" }, _meta: meta } },
  ])
    child.stdin.write(`${JSON.stringify(m)}\n`);
  child.stdin.end("not json\n");
  const code = await new Promise<number | null>((ok) => child.on("close", ok));
  assert.equal(code, 0, err);
  const replies = out.trim().split("\n").map((l) => JSON.parse(l) as Reply);
  assert.equal(replies.length, 3);
  assert.equal(replies.find((r) => r.id === 1)!.result!.protocolVersion, "2025-11-25");
  assert.equal(replies.find((r) => r.id === 2)!.result!.resultType, "complete");
  assert.ok(replies.some((r) => r.error?.code === -32700));
  assert.match(err, /MCP server on stdio/);
});

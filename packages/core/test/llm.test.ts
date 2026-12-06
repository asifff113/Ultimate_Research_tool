import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { extractJson, jsonSchemaFor, stripThinking, structured, type ChatModel } from "../src/llm.ts";

test("json schema is strict: no extra properties, every field required", () => {
  const js = jsonSchemaFor(z.object({ a: z.string(), b: z.array(z.object({ c: z.number() })) })) as any;
  assert.equal(js.additionalProperties, false);
  assert.deepEqual(js.required, ["a", "b"]);
  assert.equal(js.properties.b.items.additionalProperties, false);
  assert.equal(js.$schema, undefined);
});

test("extractJson tolerates fences, thinking and chatter", () => {
  assert.deepEqual(extractJson('```json\n{"x":1}\n```'), { x: 1 });
  assert.deepEqual(extractJson('<think>hmm</think>Sure! Here it is: {"x": [1,2]} Hope that helps.'), { x: [1, 2] });
  assert.equal(stripThinking("<think>a</think> b"), "b");
});

test("structured retries with the validation error until the reply is valid", async () => {
  const replies = ['{"n": "three"}', '{"n": 3}'];
  const seen: string[] = [];
  const fake: ChatModel = {
    provider: "fake",
    model: "fake",
    remote: false,
    async complete(req) {
      seen.push(req.user);
      return replies.shift()!;
    },
  };
  const r = await structured(fake, z.object({ n: z.number() }), { system: "s", user: "u" });
  assert.deepEqual(r, { n: 3 });
  assert.match(seen[1]!, /previous reply was not valid/);
});

test("command-line providers send the prompt on stdin and read the reply from stdout", async () => {
  const { createModel } = await import("../src/llm.ts");
  const { ModelConfig } = await import("../src/project.ts");
  // A stand-in for a vendor CLI: echoes a JSON reply that includes how many characters it received.
  const script = 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify({ok:true,got:s.length>20})))';
  const cfg = ModelConfig.parse({ provider: "command", name: "default", command: `node -e ${JSON.stringify(script)}` });
  const m = createModel(cfg);
  assert.equal(m.remote, true);
  assert.equal(m.draftUnit, "section");
  const r = await structured(m, z.object({ ok: z.boolean(), got: z.boolean() }), { system: "sys", user: "user prompt" });
  assert.deepEqual(r, { ok: true, got: true });
});

test("a missing command-line tool gives an install hint", async () => {
  const { createModel } = await import("../src/llm.ts");
  const { ModelConfig } = await import("../src/project.ts");
  const m = createModel(ModelConfig.parse({ provider: "command", name: "default", command: "definitely-not-a-real-ai-cli-xyz" }));
  await assert.rejects(m.complete({ system: "s", user: "u" }), /exited with code|not installed|Could not start/);
});

test("a command-line tool that leaves a process holding its folder does not end the run", async () => {
  // Found with the Claude Code subscription on Windows: the folder could not be removed (EPERM) and the throw
  // from the "close" handler ended the whole write before the reply was used.
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createModel, ModelConfig, removeQuietly } = await import("../src/index.ts");
  const folder = mkdtempSync(join(tmpdir(), "urt-hold-"));
  try {
    const tool = join(folder, "tool.cjs");
    // Starts a helper that keeps working in the tool's folder for a while, then answers and exits.
    writeFileSync(tool, `require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 2500)"], { detached: true, stdio: "ignore" }).unref(); console.log("an answer");`);
    const model = createModel(ModelConfig.parse({ provider: "command", name: "default", command: `node "${tool}"` }));
    assert.equal(await model.complete({ system: "s", user: "u" }), "an answer");
  } finally {
    removeQuietly(folder);
  }
  assert.doesNotThrow(() => removeQuietly("a\0b"), "an invalid path is left alone, not thrown");
  rmSync(folder, { recursive: true, force: true });
});

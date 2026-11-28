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

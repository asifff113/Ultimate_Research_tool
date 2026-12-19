import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_EMBEDDING_MODEL, ollamaEmbedder } from "../../src/grounding/embed.ts";
import type { Fetcher } from "../../src/scholar.ts";

const reply = (status: number, body: unknown): ReturnType<Fetcher> => Promise.resolve({ ok: status < 300, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), headers: { get: () => null } });

test("the Ollama embedder posts the texts to /api/embed on this computer and returns the vectors", async () => {
  const calls: { url: string; body: { model: string; input: string[] }; method?: string }[] = [];
  const fetcher: Fetcher = (url, init) => {
    calls.push({ url, body: JSON.parse(init.body!), method: init.method });
    return reply(200, { model: "nomic-embed-text", embeddings: [[1, 0], [0, 1]] });
  };
  const e = ollamaEmbedder({ model: "nomic-embed-text", fetcher });
  assert.equal(e.id, "ollama:nomic-embed-text");
  assert.deepEqual(await e.embed(["a", "b"]), [[1, 0], [0, 1]]);
  assert.deepEqual(calls, [{ url: "http://localhost:11434/api/embed", body: { model: "nomic-embed-text", input: ["a", "b"] }, method: "POST" }]);
  assert.deepEqual(await e.embed([]), []);
  assert.equal(calls.length, 1, "nothing is sent for no texts");
});

test("the base URL is the model settings' one, with a trailing /v1 or slash removed", async () => {
  const urls: string[] = [];
  const fetcher: Fetcher = (url) => (urls.push(url), reply(200, { embeddings: [[1]] }));
  await ollamaEmbedder({ model: "m", baseUrl: "http://127.0.0.1:5555/v1/", fetcher }).embed(["x"]);
  assert.deepEqual(urls, ["http://127.0.0.1:5555/api/embed"]);
});

test("an address that is not on this computer is refused, so no text can leave it", () => {
  assert.throws(() => ollamaEmbedder({ model: "m", baseUrl: "https://example.com", fetcher: () => reply(200, {}) }), /localhost/);
  assert.throws(() => ollamaEmbedder({ model: " ", fetcher: () => reply(200, {}) }), /embedding model/);
  assert.equal(ollamaEmbedder({ fetcher: () => reply(200, {}) }).id, `ollama:${DEFAULT_EMBEDDING_MODEL}`);
});

test("errors from Ollama are said plainly", async () => {
  const embed = (f: Fetcher) => ollamaEmbedder({ model: "m", fetcher: f }).embed(["x", "y"]);
  await assert.rejects(embed(() => reply(404, { error: "model not found" })), /HTTP 404.*model not found/);
  await assert.rejects(embed(() => reply(200, "not json")), /not JSON/);
  await assert.rejects(embed(() => reply(200, { embeddings: [[1, 2]] })), /2 vector/);
  await assert.rejects(embed(() => reply(200, { embeddings: [[1, "a"], [2, 3]] })), /vector/);
  await assert.rejects(embed(() => Promise.reject(Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }))), /Is it running/);
});

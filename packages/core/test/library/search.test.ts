import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openLibrary, MIGRATIONS } from "../../src/library/index.ts";
import { openDb } from "../../src/library/db.ts";
import { ftsQuery } from "../../src/library/search.ts";
import { findQuote } from "../../src/reader.ts";
import type { Embedder } from "../../src/grounding/embed.ts";
import { corpus } from "../grounding/corpus.ts";
import { tempDir, writeText } from "./fixtures.ts";

const integrity = (db: import("node:sqlite").DatabaseSync) => db.exec("INSERT INTO chunks_fts(chunks_fts, rank) VALUES ('integrity-check', 1)");
const para = (n: number, extra = "") => `Paragraph ${n} describes the setting of the study in plain words, with enough of them to be a real paragraph of the paper. ${extra}`.trim();

/** A paper with twelve paragraphs in one section, so one chunk covers several of them. */
const LONG = `# A long single-section paper

## Methods

${Array.from({ length: 12 }, (_, i) => para(i + 1, i === 6 ? "Only this paragraph mentions the zebrafish assay." : "The sentences here are filler written for the tests, repeated in many shapes to reach a decent length for a chunk of text.")).join("\n\n")}
`;

test("search ranks chunks across the whole library, and every hit resolves to a quotable passage with its provenance", async () => {
  const c = await corpus();
  const hits = c.lib.search("recall spaced practice");
  assert.ok(hits.length >= 3);
  assert.equal(hits[0]!.title, "Spacing study notes");
  assert.deepEqual(hits.map((h) => h.lexicalRank), hits.map((_, i) => i + 1));
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i - 1]!.score >= hits[i]!.score, "best first");
  assert.ok(new Set(hits.map((h) => h.workId)).size >= 2, "more than one work");
  for (const h of hits) {
    // Each hit names a file, a section, paragraph ids and the paragraphs themselves, which the stored text confirms.
    const doc = c.lib.getDocument(h.fileId)!;
    assert.deepEqual(h.passageIds, h.passages.map((p) => p.id));
    for (const p of h.passages) assert.deepEqual(doc.passages.find((d) => d.id === p.id), p);
    assert.ok(h.passageIds.includes(h.bestPassage.id));
    assert.ok(findQuote(doc, h.bestPassage.text.slice(0, 40), h.bestPassage.id), "a quote from the hit grounds in its file");
    assert.equal(h.workId, doc && c.lib.getFile(h.fileId)!.workId);
    assert.equal(h.source, "test");
    assert.ok(h.fetchedAt);
  }
  const sleep = hits.find((h) => h.workId === c.sleep)!;
  assert.equal(sleep.license, "CC-BY-4.0");
  assert.equal(sleep.licenseUrl, "https://creativecommons.org/licenses/by/4.0/");
  assert.equal(c.lib.getChunk(sleep.chunkId)!.passageIds.join(), sleep.passageIds.join());
  c.lib.close();
});

test("the best paragraph of a multi-paragraph chunk is the one that matches", async () => {
  const dir = tempDir("long");
  const lib = openLibrary(dir);
  const id = lib.addWork({ title: "Long paper" }).id;
  const f = await lib.attachFile(id, writeText(dir, "long.md", LONG));
  const chunks = lib.db.prepare("SELECT para_from, para_to, words FROM chunks WHERE file_id = ? ORDER BY id").all(f.fileId) as { para_from: number; para_to: number; words: number }[];
  assert.ok(chunks.length >= 2 && chunks.every((c) => c.words <= 400));
  const [hit] = lib.search("zebrafish assay");
  assert.ok(hit!.passages.length > 1);
  assert.equal(hit!.bestPassage.id, "P7");
  assert.equal(hit!.section, "Methods");
  lib.close();
});

test("workIds and licence filters, and the limit", async () => {
  const c = await corpus();
  assert.deepEqual([...new Set(c.lib.search("recall", { workIds: [c.sleep] }).map((h) => h.workId))], [c.sleep]);
  assert.deepEqual(c.lib.search("recall", { workIds: [] }), []);
  assert.equal(c.lib.search("recall", { limit: 1 }).length, 1);
  assert.deepEqual(c.lib.search("recall", { limit: 0 }), []);
  const open = c.lib.search("pupils scored term", { licensed: "open" });
  assert.ok(!open.some((h) => h.workId === c.retrieval));
  assert.ok(c.lib.search("pupils scored term", { licensed: false }).every((h) => h.workId === c.retrieval && h.license === ""));
  assert.ok(c.lib.search("pupils scored term", { licensed: true }).every((h) => h.license !== ""));
  c.lib.close();
});

test("words that look like search syntax are only words: nothing throws and nothing is injected", async () => {
  const c = await corpus();
  for (const q of ['"', '""', "(", ")", "*", "spac*", "a AND", "OR", "NOT recall", "NEAR(recall practice, 2)", "recall -practice", "text:recall", "^recall", "recall; DROP TABLE works;--", "'", "x\"y", "\\", "{", "[]", "\u0000recall", "recall\nspaced", "  ", ""]) {
    assert.doesNotThrow(() => c.lib.search(q), JSON.stringify(q));
  }
  assert.deepEqual(c.lib.search(""), []);
  assert.deepEqual(c.lib.search("   ... !!! "), []);
  assert.deepEqual(c.lib.search("zzzzqqqq"), []);
  // Operators are words, not operators: "recall AND practice" is not a request for both.
  assert.ok(c.lib.search("sleep AND zebra").some((h) => h.workId === c.sleep));
  assert.ok(c.lib.search('recall" OR "spaced').length > 0);
  assert.equal(c.lib.stats().works, 3, "the library is intact");
  // The query as built for MATCH.
  assert.equal(ftsQuery('What is "spaced" practice, AND NOT x?'), '"spaced" OR "practice"');
  assert.equal(ftsQuery("recall NEAR/2 practice -x:y"), '"recall" OR "NEAR" OR "2" OR "practice"');
  assert.equal(ftsQuery("the of and"), '"the" OR "of" OR "and"');
  assert.equal(ftsQuery("***"), "");
  c.lib.close();
});

test("accents and plural forms do not matter", async () => {
  const dir = tempDir("fold");
  const lib = openLibrary(dir);
  const id = lib.addWork({ title: "Café study" }).id;
  await lib.attachFile(id, writeText(dir, "c.md", "# Café study\n\n## Results\n\nStudents practised retrieval at the café every morning before lessons began."));
  assert.equal(lib.search("cafe").length, 1);
  assert.equal(lib.search("practising retrievals").length, 1);
  lib.close();
});

test("the index follows removing and restoring a work", async () => {
  const c = await corpus();
  const before = c.lib.search("sleep memory pairs");
  assert.ok(before.some((h) => h.workId === c.sleep));
  c.lib.removeWork(c.sleep, "test");
  assert.ok(!c.lib.search("sleep memory pairs").some((h) => h.workId === c.sleep));
  assert.ok(c.lib.search("sleep memory pairs", { includeRemoved: true }).some((h) => h.workId === c.sleep));
  c.lib.restoreWork(c.sleep);
  assert.deepEqual(c.lib.search("sleep memory pairs").map((h) => h.chunkId), before.map((h) => h.chunkId));
  // Adding the same work again also brings it back.
  c.lib.removeWork(c.sleep);
  c.lib.addWork({ title: "Night sleep and memory", doi: "10.1000/sleep" });
  assert.ok(c.lib.search("sleep memory pairs").some((h) => h.workId === c.sleep));
  c.lib.close();
});

test("the index follows attaching, re-reading and removing a file", async () => {
  const c = await corpus();
  assert.equal(c.lib.search("zebrafish").length, 0);
  const extra = await c.lib.attachFile(c.retrieval, writeText(c.dir, "z.md", "# Notes\n\n## Results\n\nThe zebrafish assay showed the effect in every tank we tried this season."));
  assert.equal(c.lib.search("zebrafish")[0]!.workId, c.retrieval);
  assert.equal(c.lib.search("zebrafish")[0]!.fileId, extra.fileId);
  const count = () => (c.lib.db.prepare("SELECT COUNT(*) AS n FROM chunks WHERE file_id = ?").get(extra.fileId) as { n: number }).n;
  assert.equal(count(), 1);
  await c.lib.reparseFile(extra.fileId);
  assert.equal(count(), 1, "re-reading replaces the chunks");
  assert.equal(c.lib.search("zebrafish").length, 1);
  c.lib.removeFile(extra.fileId);
  assert.equal(count(), 0);
  assert.equal(c.lib.search("zebrafish").length, 0);
  integrity(c.lib.db);
  c.lib.close();
});

test("the search index stays consistent with its chunks through every change", async () => {
  const c = await corpus();
  integrity(c.lib.db);
  c.lib.removeWork(c.spaced);
  c.lib.restoreWork(c.spaced);
  await c.lib.reparseFile(c.files.spaced);
  c.lib.removeFile(c.files.sleep);
  integrity(c.lib.db);
  // Deleting a work row outright (which the library itself never does) takes its chunks and index entries along.
  c.lib.db.prepare("DELETE FROM works WHERE id = ?").run(c.retrieval);
  assert.equal((c.lib.db.prepare("SELECT COUNT(*) AS n FROM chunks WHERE work_id = ?").get(c.retrieval) as { n: number }).n, 0);
  integrity(c.lib.db);
  c.lib.close();
});

test("a library made before the index existed is indexed on first search, and can be rebuilt on demand", async () => {
  const dir = tempDir("old");
  const old = openDb(join(dir, "library", "library.db"), MIGRATIONS.slice(0, 2));
  old.prepare("INSERT INTO works (title, title_key, added, updated) VALUES ('Old paper', 'old paper', 'n', 'n')").run();
  old.prepare("INSERT INTO files (work_id, path, name, kind, sha256, bytes, parsed, added) VALUES (1, 'x', 'x.md', 'txt', 'h', 1, 1, 'n')").run();
  old.prepare("INSERT INTO texts (work_id, file_id, section, page, para, text, norm) VALUES (1, 1, 'Results', 0, 1, 'The old library already held this sentence about kestrels.', 'x')").run();
  old.close();
  const lib = openLibrary(dir);
  assert.equal((lib.db.prepare("SELECT COUNT(*) AS n FROM chunks").get() as { n: number }).n, 0);
  const [hit] = lib.search("kestrels");
  assert.equal(hit!.workId, 1);
  assert.equal(hit!.bestPassage.id, "P1");
  assert.deepEqual(lib.rebuildSearchIndex(), { files: 1, chunks: 1 });
  assert.equal(lib.search("kestrels").length, 1);
  integrity(lib.db);
  lib.close();
});

// ---------- optional vectors ----------

/** Three axes: spacing, sleep, school. A text points along each axis whose words it has. */
const fake: Embedder = {
  id: "fake:three-axes",
  async embed(texts) {
    return texts.map((t) => [/spac|massed|vocab/i.test(t) ? 1 : 0, /sleep|slept|overnight|rest\b/i.test(t) ? 1 : 0, /pupil|lesson|teacher/i.test(t) ? 1 : 0.01]);
  },
};

test("without embeddings nothing is embedded and search is BM25 alone", async () => {
  const c = await corpus();
  assert.equal((c.lib.db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors").get() as { n: number }).n, 0);
  assert.equal(c.lib.search("overnight rest").length, 0);
  c.lib.close();
});

test("embeddings are made on request, once, and fused with BM25 by rank", async () => {
  const c = await corpus();
  let calls = 0;
  const counting: Embedder = { id: fake.id, embed: (t) => (calls++, fake.embed(t)) };
  const progress: number[] = [];
  const first = await c.lib.embedChunks(counting, { batchSize: 4, onProgress: (done) => progress.push(done) });
  assert.deepEqual(first, { embedded: 9, remaining: 0 });
  assert.deepEqual(progress, [4, 8, 9]);
  assert.deepEqual(await c.lib.embedChunks(counting), { embedded: 0, remaining: 0 });
  assert.equal(calls, 3);

  // "overnight rest" shares no word with the text, so BM25 finds nothing; the vectors find the sleep paper.
  assert.equal(c.lib.search("overnight rest").length, 0);
  const hybrid = await c.lib.searchHybrid("overnight rest", fake, { limit: 3 });
  assert.equal(hybrid[0]!.workId, c.sleep);
  assert.equal(hybrid[0]!.lexicalRank, undefined);
  assert.equal(hybrid[0]!.vectorRank, 1);
  assert.ok(hybrid[0]!.similarity! > 0.9);

  // A chunk that both rankings like beats one that only one likes.
  const both = await c.lib.searchHybrid("sleep and recall of word pairs", fake, { limit: 9 });
  assert.equal(both[0]!.workId, c.sleep);
  assert.ok(both[0]!.lexicalRank !== undefined && both[0]!.vectorRank !== undefined);
  for (let i = 1; i < both.length; i++) assert.ok(both[i - 1]!.score >= both[i]!.score);

  // Filters and removal apply to the vector ranking too.
  c.lib.removeWork(c.sleep);
  assert.ok(!(await c.lib.searchHybrid("overnight rest", fake)).some((h) => h.workId === c.sleep));
  assert.ok((await c.lib.searchHybrid("overnight rest", fake, { workIds: [c.spaced] })).every((h) => h.workId === c.spaced));

  // Vectors of another model are never mixed in, and vectors go with their chunks.
  assert.equal(c.lib.search("overnight rest", { vector: { model: "other", vector: [0, 1, 0] } }).length, 0);
  c.lib.removeFile(c.files.spaced);
  assert.equal((c.lib.db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors v JOIN chunks c ON c.id = v.chunk_id WHERE c.file_id = ?").get(c.files.spaced) as { n: number }).n, 0);
  assert.equal((c.lib.db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors WHERE chunk_id NOT IN (SELECT id FROM chunks)").get() as { n: number }).n, 0);
  c.lib.close();
});

test("embedding only some chunks leaves the rest to do later", async () => {
  const c = await corpus();
  assert.deepEqual(await c.lib.embedChunks(fake, { limit: 2 }), { embedded: 2, remaining: 7 });
  assert.deepEqual(await c.lib.embedChunks(fake, { workIds: [c.sleep] }), { embedded: 3, remaining: 0 });
  assert.deepEqual(await c.lib.embedChunks(fake), { embedded: 4, remaining: 0 });
  c.lib.close();
});

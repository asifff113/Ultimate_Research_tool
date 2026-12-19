import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { groundClaims, hashPrompt, readRuns, recordRun, findRun, type ClaimInput } from "../../src/grounding/index.ts";
import { libraryPaths } from "../../src/library/db.ts";
import { corpus } from "./corpus.ts";

const FIRST = "Recall after one week was 72% in the spaced group and 55% in the massed group.";

test("a sentence whose quote and numbers are in the work is kept, with where it came from", async () => {
  const c = await corpus();
  const [r] = groundClaims(c.lib, [{ sentence: "Recall after one week was 72% in the spaced group. [P3]", workId: c.spaced, quote: FIRST, passage: "P3" }]);
  assert.equal(r!.status, "kept");
  assert.equal(r!.sentence, "Recall after one week was 72% in the spaced group.");
  assert.equal(r!.reason, undefined);
  assert.deepEqual({ ...r!.passage! }, {
    workId: c.spaced,
    title: "Spacing study notes",
    fileId: c.files.spaced,
    fileName: "spaced.md",
    passage: "P3",
    section: "Results",
    page: 0,
    text: r!.passage!.text,
    fromAbstract: false,
    source: "test",
    fetchedAt: r!.passage!.fetchedAt,
    license: "CC-BY-4.0",
    licenseUrl: "",
  });
  assert.ok(r!.passage!.text.startsWith("Recall after one week"));
  c.lib.close();
});

test("a quote shortened with an ellipsis, and typographic quotation marks, still ground", async () => {
  const c = await corpus();
  const [r] = groundClaims(c.lib, [{ sentence: "Rare words gained more.", workId: c.spaced, quote: "“The difference was larger ... than for common words.”" }]);
  assert.equal(r!.status, "kept");
  assert.equal(r!.passage!.passage, "P3");
  c.lib.close();
});

test("a quote that the work does not contain is dropped: quote not found", async () => {
  const c = await corpus();
  const [r] = groundClaims(c.lib, [{ sentence: "Spacing doubled recall.", workId: c.spaced, quote: "Spacing doubled recall for every learner in the sample." }]);
  assert.equal(r!.status, "dropped");
  assert.equal(r!.reason, "quote-not-found");
  assert.match(r!.detail, /Spacing study notes/);
  assert.equal(r!.passage, undefined);
  c.lib.close();
});

test("a quote that is in a different work is dropped as attribution drift, naming that work", async () => {
  const c = await corpus();
  // A true sentence from the sleep paper, cited to the spacing paper.
  const [r] = groundClaims(c.lib, [{ sentence: "Sleepers recalled 9 more word pairs.", workId: c.spaced, quote: "Participants who slept recalled 9 more word pairs than participants who stayed awake." }]);
  assert.equal(r!.status, "dropped");
  assert.equal(r!.reason, "wrong-work");
  assert.equal(r!.foundIn!.workId, c.sleep);
  assert.equal(r!.foundIn!.passage, "P2");
  assert.equal(r!.foundIn!.title, "Night sleep and memory");
  assert.match(r!.detail, /Night sleep and memory/);
  c.lib.close();
});

test("a quote that is in another work's abstract only is also drift", async () => {
  const c = await corpus();
  const [r] = groundClaims(c.lib, [{ sentence: "A sleep study exists.", workId: c.spaced, quote: "whether a night of sleep protects newly learned word pairs from forgetting" }]);
  // The abstract is also the first paragraph of the stored text, so either source can be named; the work is what matters.
  assert.equal(r!.reason, "wrong-work");
  assert.equal(r!.foundIn!.workId, c.sleep);
  c.lib.close();
});

test("the same quote cited to a removed work is not drift", async () => {
  const c = await corpus();
  c.lib.removeWork(c.sleep);
  const [r] = groundClaims(c.lib, [{ sentence: "Sleepers recalled 9 more word pairs.", workId: c.spaced, quote: "Participants who slept recalled 9 more word pairs than participants who stayed awake." }]);
  assert.equal(r!.reason, "quote-not-found");
  c.lib.close();
});

test("a number that is not in the quote's passage is dropped, naming the number", async () => {
  const c = await corpus();
  const [r] = groundClaims(c.lib, [{ sentence: "Recall was 73% in the spaced group.", workId: c.spaced, quote: FIRST }]);
  assert.equal(r!.status, "dropped");
  assert.equal(r!.reason, "number-not-in-passage");
  assert.deepEqual(r!.missingNumbers, ["73%"]);
  assert.match(r!.detail, /73%/);
  // The passage the quote is in is still reported, so the reader can see what the paper says.
  assert.equal(r!.passage!.passage, "P3");
  // A number from elsewhere in the same paragraph is fine, and so is a reformatted one.
  const ok = groundClaims(c.lib, [
    { sentence: "The massed group reached 55%.", workId: c.spaced, quote: "Recall after one week was 72% in the spaced group" },
    { sentence: "The sample was 48 students.", workId: c.spaced, quote: "in a small classroom sample of 48 students" },
  ]);
  assert.deepEqual(ok.map((x) => x.status), ["kept", "kept"]);
  c.lib.close();
});

test("work that is unknown or removed, a quote too short to show anything, and an empty sentence each have their own reason", async () => {
  const c = await corpus();
  c.lib.removeWork(c.retrieval);
  const rs = groundClaims(c.lib, [
    { sentence: "x", workId: 9999, quote: FIRST },
    { sentence: "Pupils did better.", workId: c.retrieval, quote: "Pupils who answered questions at the start of lessons scored 12 points higher" },
    { sentence: "Recall was high.", workId: c.spaced, quote: "Recall was" },
    { sentence: "  [P3] ", workId: c.spaced, quote: FIRST },
  ]);
  assert.deepEqual(rs.map((r) => r.reason), ["unknown-work", "unknown-work", "quote-too-short", "no-sentence"]);
  assert.match(rs[1]!.detail, /removed/);
  c.lib.close();
});

test("the result has one entry per claim, in order, and abstract text counts as a source", async () => {
  const c = await corpus();
  const claims: ClaimInput[] = [
    { sentence: "Sample of 48.", workId: c.spaced, quote: "Recall after one week was 72% in the spaced group" },
    { sentence: "Nonsense.", workId: c.spaced, quote: "A sentence nobody wrote anywhere in these papers." },
    { sentence: "Sleep protects memory.", workId: c.sleep, quote: "whether a night of sleep protects newly learned word pairs" },
  ];
  const rs = groundClaims(c.lib, claims);
  assert.deepEqual(rs.map((r) => r.claim), claims);
  assert.deepEqual(rs.map((r) => r.status), ["dropped", "dropped", "kept"]);
  assert.equal(rs[0]!.reason, "number-not-in-passage");
  // A work with no stored text can still be quoted from its abstract.
  const bare = c.lib.addWork({ title: "Only an abstract", abstract: "Interleaving topics during practice helped pupils transfer the method to new problems." }).id;
  const [a] = groundClaims(c.lib, [{ sentence: "Interleaving helped transfer.", workId: bare, quote: "Interleaving topics during practice helped pupils transfer the method" }]);
  assert.equal(a!.status, "kept");
  assert.equal(a!.passage!.fromAbstract, true);
  assert.equal(a!.passage!.fileId, null);
  c.lib.close();
});

test("with a licence filter, text without a recorded licence is not used to back a claim", async () => {
  const c = await corpus();
  const claim = { sentence: "Pupils did better.", workId: c.retrieval, quote: "Pupils who answered questions at the start of lessons scored 12 points higher" };
  assert.equal(groundClaims(c.lib, [claim])[0]!.status, "kept");
  assert.equal(groundClaims(c.lib, [claim], { licensed: true })[0]!.reason, "quote-not-found");
  assert.equal(groundClaims(c.lib, [{ ...claim, workId: c.spaced, quote: FIRST, sentence: "Recall was 72%." }], { licensed: "open" })[0]!.status, "kept");
  c.lib.close();
});

test("the run log appends one line per run, with an id, the full prompt and its hash, and what was kept and dropped", async () => {
  const c = await corpus();
  const claims = groundClaims(c.lib, [
    { sentence: "Recall was 72% in the spaced group.", workId: c.spaced, quote: FIRST },
    { sentence: "Recall was 73% in the spaced group.", workId: c.spaced, quote: FIRST },
    { sentence: "Sleepers recalled 9 more word pairs.", workId: c.spaced, quote: "Participants who slept recalled 9 more word pairs than participants who stayed awake." },
  ]);
  const hits = c.lib.search("recall spaced practice", { limit: 3 });
  const first = recordRun(c.dir, { tool: "ask-library", provider: "ollama", model: "test-model", temperature: 0, prompt: "the whole prompt", query: "Does spacing help recall?", chunks: hits.map((h) => h.chunkId), claims }, new Date("2026-12-19T10:20:30.000Z"));
  assert.match(first.id, /^run-20261219102030-[0-9a-f]{6}$/);
  const second = recordRun(c.lib, { tool: "matrix", provider: "p", model: "m", promptHash: "abc", query: "q", chunks: [], claims: [], extra: { version: 1 } });
  assert.notEqual(first.id, second.id);

  const file = join(libraryPaths(c.dir).dir, "runs.jsonl");
  assert.ok(existsSync(file));
  const lines = readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  const line = JSON.parse(lines[0]!);
  assert.equal(line.id, first.id);
  assert.equal(line.time, "2026-12-19T10:20:30.000Z");
  assert.equal(line.tool, "ask-library");
  assert.equal(line.provider, "ollama");
  assert.equal(line.model, "test-model");
  assert.equal(line.temperature, 0);
  assert.equal(line.promptHash, hashPrompt("the whole prompt"));
  assert.equal(line.prompt, "the whole prompt");
  assert.equal(line.query, "Does spacing help recall?");
  assert.deepEqual(line.chunks, hits.map((h) => h.chunkId));
  assert.equal(line.kept.length, 1);
  assert.deepEqual({ workId: line.kept[0].workId, passage: line.kept[0].passage, fileId: line.kept[0].fileId }, { workId: c.spaced, passage: "P3", fileId: c.files.spaced });
  assert.deepEqual(line.dropped.map((d: { reason: string }) => d.reason), ["number-not-in-passage", "wrong-work"]);
  assert.match(line.dropped[1].detail, /Night sleep and memory/);

  assert.deepEqual(readRuns(c.dir).map((r) => r.id), [first.id, second.id]);
  assert.equal(findRun(c.lib, second.id)!.promptHash, "abc");
  assert.equal(findRun(c.lib, second.id)!.prompt, undefined, "a caller that gives only a hash stores no prompt");
  assert.deepEqual(second.extra, { version: 1 });
  assert.equal(findRun(c.dir, "run-none"), undefined);
  c.lib.close();
});

test("drift is found even when the other work has no stored text, only an abstract", async () => {
  const c = await corpus();
  const bare = c.lib.addWork({ title: "Only an abstract", abstract: "Interleaving topics during practice helped pupils transfer the method to new problems." }).id;
  const [r] = groundClaims(c.lib, [{ sentence: "Interleaving helped transfer.", workId: c.spaced, quote: "Interleaving topics during practice helped pupils transfer the method" }]);
  assert.equal(r!.reason, "wrong-work");
  assert.equal(r!.foundIn!.workId, bare);
  assert.equal(r!.foundIn!.fromAbstract, true);
  c.lib.close();
});

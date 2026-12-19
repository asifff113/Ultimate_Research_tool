import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkPassages, paraOf } from "../../src/grounding/chunk.ts";
import type { Passage } from "../../src/reader.ts";

const words = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");
const para = (n: number, section: string, words_: number, page = 0): Passage => ({ id: `P${n}`, section, page, text: words(words_, `s${n}x`) });

test("chunks never cross a section border", () => {
  const ps = [para(1, "Methods", 60), para(2, "Methods", 60), para(3, "Results", 60), para(4, "Results", 60), para(5, "Discussion", 30)];
  const chunks = chunkPassages(ps);
  assert.deepEqual(chunks.map((c) => [c.section, c.passageIds]), [["Methods", ["P1", "P2"]], ["Results", ["P3", "P4"]], ["Discussion", ["P5"]]]);
});

test("a chunk holds consecutive whole paragraphs of about 150 to 400 words", () => {
  const ps = Array.from({ length: 30 }, (_, i) => para(i + 1, "Results", 70, 1 + Math.floor(i / 10)));
  const chunks = chunkPassages(ps);
  assert.ok(chunks.length > 4);
  for (const c of chunks) assert.ok(c.words <= 400, `chunk of ${c.words} words`);
  // All but the last of a section are at least 150 words.
  for (const c of chunks.slice(0, -1)) assert.ok(c.words >= 150, `chunk of ${c.words} words`);
  // Every paragraph is in exactly one chunk, in order, and none is cut.
  assert.deepEqual(chunks.flatMap((c) => c.passageIds), ps.map((p) => p.id));
  for (const c of chunks) assert.equal(c.text, c.passageIds.map((id) => ps.find((p) => p.id === id)!.text).join("\n\n"));
  // Consecutive: the numbers inside a chunk run without gaps.
  for (const c of chunks) c.passageIds.forEach((id, i) => assert.equal(paraOf(id), paraOf(c.passageIds[0]!) + i));
  // Pages are those of the first and the last paragraph.
  assert.equal(chunks[0]!.page, 1);
  assert.equal(chunks.at(-1)!.pageTo, 3);
});

test("a short tail of a section joins the chunk before it when they fit, and a short section stays its own chunk", () => {
  const ps = [para(1, "A", 200), para(2, "A", 150), para(3, "A", 40), para(4, "B", 40)];
  const chunks = chunkPassages(ps);
  // 200 + 150 = 350 words; the 40-word tail would make 390, which fits under 400.
  assert.deepEqual(chunks.map((c) => c.passageIds), [["P1", "P2", "P3"], ["P4"]]);
  assert.equal(chunks[0]!.words, 390);
});

test("a paragraph longer than the limit is kept whole in a chunk of its own", () => {
  const chunks = chunkPassages([para(1, "A", 100), para(2, "A", 500), para(3, "A", 100)]);
  assert.deepEqual(chunks.map((c) => c.passageIds), [["P1"], ["P2"], ["P3"]]);
  assert.equal(chunks[1]!.words, 500);
});

test("no paragraphs, no chunks", () => {
  assert.deepEqual(chunkPassages([]), []);
});

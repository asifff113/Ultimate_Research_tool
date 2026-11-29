import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep all learning in a temporary folder for this test file.
process.env.URT_HOME = mkdtempSync(join(tmpdir(), "urt-home-"));
const L = await import("../src/learn.ts");

const para = (topic: string, n: number) =>
  `In study ${n}, ${topic.toLowerCase()} was examined in a cohort of older adults recruited from community centres. Participants completed a structured interview and a short battery of memory tasks, and the sessions lasted about forty minutes. Attrition was low and most participants completed every task. The analysis compared groups defined in advance, and the comparison was planned before data collection began. Variant ${n}.`;

const PAPER = (i: number) => `# Sleep and memory study ${i}

## Abstract

${para("Sleep duration", i)}

## Introduction

${para("Memory consolidation", i)}

## Methods

${para("Sleep extension", i)}

## Results

${para("Recall", i)}

## Discussion

${para("Robust consolidation", i)}

## References

1. Someone. A paper. 2017.
`;

test("PDF text is rebuilt into headings and paragraphs, with hyphenated words joined", () => {
  const raw = "1 Introduction\nSleep supports memory consolida-\ntion in older adults and this has been shown in many studies of the topic over time.\nShort line.\n2. Methods\nWe recruited participants.\n12";
  const out = L.pdfTextToParagraphs(raw);
  assert.match(out, /## Introduction/);
  assert.match(out, /memory consolidation in older adults/);
  assert.match(out, /## Methods/);
  assert.doesNotMatch(out, /^12$/m);
});

test("learning from papers builds a pack with examples by section and field word rates", () => {
  const pack = L.emptyPack("life-sciences");
  const r = L.learnFromTexts(pack, [1, 2, 3, 4, 5, 6].map((i) => ({ name: `paper${i}.md`, text: PAPER(i) })));
  assert.equal(r.added, 6);
  assert.ok(pack.paragraphs.some((p) => p.kind === "methods"));
  assert.ok(pack.paragraphs.some((p) => p.kind === "results"));
  assert.ok(pack.sentences.methods && pack.sentences.methods.mean > 5);
  const again = L.learnFromTexts(pack, [{ name: "paper1.md", text: PAPER(1) }]);
  assert.equal(again.added, 0, "the same paper is not learned twice");
  L.savePack(pack);
  assert.equal(L.listPacks()[0]!.documents, 6);
  const ex = L.learnedExamples("life-sciences", "methods", 2);
  assert.equal(ex.length, 2, "one example per paper");
  assert.match(ex[0]!, /sleep extension/);
});

test("field word rates need enough text before they count", () => {
  assert.equal(L.fieldRate("life-sciences", "robust"), null, "too few words learned so far");
});

test("training data includes style examples and rejected rewrites", () => {
  L.appendFeedback({ kind: "rewrite-rejected", field: "life-sciences", genre: "short-paper", section: "Results", before: "Recall rose.", after: "Recall rose markedly." });
  const lines = L.trainingData();
  assert.ok(lines.some((l) => JSON.parse(l).messages?.[2]?.content?.includes("sleep extension")));
  assert.ok(lines.some((l) => JSON.parse(l).chosen === "Recall rose."));
});

test("packs built elsewhere merge without duplicating papers", () => {
  const local = L.loadPack("life-sciences")!;
  const other = L.emptyPack("life-sciences");
  L.learnFromTexts(other, [7, 1].map((i) => ({ name: `paper${i}.md`, text: PAPER(i) })));
  const before = local.documents.length;
  L.mergePacks(local, other);
  assert.equal(local.documents.length, before + 1);
});

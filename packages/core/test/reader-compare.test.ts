import { test } from "node:test";
import { readFileSync } from "node:fs";
import { OVERCLAIM_FLAG } from "../src/grounding/index.ts";
import assert from "node:assert/strict";
import { documentFrom } from "../src/reader.ts";
import { comparePapers, comparisonCsv, comparisonMarkdown, DEFAULT_ASPECTS } from "../src/reader-compare.ts";
import { readRuns } from "../src/grounding/index.ts";
import type { ChatModel } from "../src/llm.ts";
import { corpus } from "./grounding/corpus.ts";

const A = documentFrom("a.md", [`# Spacing and recall

## Abstract

We compare spaced and massed practice for 48 students and measure recall after one week.

## Methods

Each student learned forty words over two weeks, and the spaced group practised on alternate days.

## Results

Recall after one week was 72% in the spaced group and 55% in the massed group.
`], false);

const B = documentFrom("b.md", [`# Sleep and memory

## Abstract

We ask whether a night of sleep protects newly learned word pairs from forgetting in healthy adults.

## Results

Participants who slept recalled 9 more word pairs than participants who stayed awake.

## Limitations

The sample was small and all participants were university students.
`], false);

const QA = "Recall after one week was 72% in the spaced group and 55% in the massed group.";
const QB = "Participants who slept recalled 9 more word pairs than participants who stayed awake.";

/** Answers each paper's call from its own table of replies, and the differences call from `differences`. */
function fake(cells: { A: unknown[]; B: unknown[] }, differences: unknown[] = []): ChatModel & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    provider: "fake", model: "stub", remote: false, prompts,
    complete: async (req) => {
      prompts.push(req.user);
      if (/^Paper A:/.test(req.user)) return JSON.stringify({ cells: cells.A });
      if (/^Paper B:/.test(req.user)) return JSON.stringify({ cells: cells.B });
      return JSON.stringify({ differences });
    },
  };
}

const cell = (aspect: number, sentence: string, passage: string, quote: string) => ({ aspect, found: true, sentence, passage, quote });
const none = (aspect: number) => ({ aspect, found: false });

test("every cell quotes its own paper, and what is missing says not found", async () => {
  const model = fake(
    { A: [cell(4, "Spaced recall was 72%.", "P3", QA), none(1), cell(3, "Spacing was tested.", "P1", "We compare spaced and massed practice for 48 students")], B: [cell(4, "Sleepers recalled 9 more pairs.", "P2", QB), cell(5, "The sample was small.", "P3", "The sample was small and all participants were university students.")] },
  );
  const c = await comparePapers([A, B], { model });
  assert.deepEqual(c.aspects, DEFAULT_ASPECTS);
  assert.deepEqual(c.papers.map((p) => p.letter), ["A", "B"]);
  assert.equal(c.rows.length, 5);
  const result = c.rows[3]!.cells;
  assert.deepEqual(result.map((x) => [x.status, x.passage]), [["found", "P3"], ["found", "P2"]]);
  assert.equal(c.rows[4]!.cells[0]!.status, "not-found");
  assert.equal(c.rows[4]!.cells[1]!.status, "found");
  assert.equal(c.rows[1]!.cells[0]!.status, "not-found");
  assert.equal(c.rows[0]!.cells[1]!.status, "not-found");
  assert.equal(c.rows[2]!.cells[0]!.status, "found");
  assert.equal(c.model, "fake:stub");
});

test("a quote from the other paper is refused, and so is a number the passage lacks", async () => {
  const model = fake({
    A: [cell(4, "Sleepers recalled 9 more pairs.", "P2", QB), cell(2, "Forty words were learned over 3 weeks.", "P2", "Each student learned forty words over two weeks"), cell(1, "Something invented.", "P1", "A sentence that is nowhere in any of the papers")],
    B: [],
  });
  const c = await comparePapers([A, B], { model });
  const wrong = c.rows[3]!.cells[0]!;
  assert.equal(wrong.status, "not-found");
  assert.equal(wrong.reason, "wrong-work");
  assert.match(wrong.detail!, /paper B/);
  assert.equal(c.rows[1]!.cells[0]!.reason, "number-not-in-passage");
  assert.equal(c.rows[0]!.cells[0]!.reason, "quote-not-found");
  assert.match(c.notes.join(" "), /3 cell\(s\)/);
});

test("the differences keep only points that cite found cells of two papers, with numbers the cells have", async () => {
  const model = fake(
    { A: [cell(4, "Spaced recall was 72%.", "P3", QA)], B: [cell(4, "Sleepers recalled 9 more pairs.", "P2", QB), cell(5, "The sample was small.", "P3", "The sample was small and all participants were university students.")] },
    [
      { point: "Paper A measured percent recall (72%), paper B counted word pairs (9).", cells: ["A4", "B4"] },
      { point: "Paper A reports 99% recall.", cells: ["A4", "B4"] },
      { point: "Only paper A has a result.", cells: ["A4"] },
      { point: "Both have limitations.", cells: ["A5", "B5"] },
      { point: "A cell that does not exist.", cells: ["A4", "C4"] },
    ],
  );
  const c = await comparePapers([A, B], { model });
  assert.deepEqual(c.differences.map((d) => d.cells), [[{ paper: 0, aspect: 3 }, { paper: 1, aspect: 3 }]]);
  assert.equal(c.droppedDifferences, 4);
});

test("custom aspects are used, and the number of papers is checked", async () => {
  const model = fake({ A: [cell(1, "It studied recall.", "P1", "We compare spaced and massed practice for 48 students")], B: [] });
  const c = await comparePapers([A, B], { model, aspects: ["Sample size", " sample SIZE ", "Funding"] });
  assert.deepEqual(c.aspects, ["Sample size", "Funding"]);
  assert.equal(c.rows[0]!.cells[0]!.status, "found");
  assert.match(model.prompts[0]!, /1\. Sample size\n2\. Funding/);
  await assert.rejects(comparePapers([A]), /2 to 5/);
  await assert.rejects(comparePapers([A, B, A, B, A, B]), /2 to 5/);
  await assert.rejects(comparePapers([A, B], { aspects: Array.from({ length: 9 }, (_, i) => `x${i}`) }), /at most 8/);
});

test("without a model each cell is a sentence quoted from its paper", async () => {
  const c = await comparePapers([A, B], { aspects: ["Main result"] });
  assert.equal(c.model, "");
  assert.equal(c.rows[0]!.cells[0]!.quote, QA);
  assert.equal(c.rows[0]!.cells[1]!.quote, QB);
  assert.deepEqual(c.differences, []);
});

test("the export has a Markdown table and a CSV that a spreadsheet cannot run", async () => {
  const model = fake({ A: [cell(1, "Spaced recall was 72%, higher | better.", "P3", QA)], B: [cell(1, "=HYPERLINK(\"x\")", "P2", QB)] });
  const c = await comparePapers([A, B], { model, aspects: ["Main result", "Funding"] });
  const md = comparisonMarkdown(c);
  assert.match(md, /\| Aspect \| A\. Spacing and recall \| B\. Sleep and memory \|/);
  assert.match(md, /higher \\\| better/);
  assert.match(md, /\| Funding \| not found \| not found \|/);
  const csv = comparisonCsv(c);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0]!, /^Aspect,A\. Spacing and recall,A: quote,A: where,B\. Sleep and memory,B: quote,B: where$/);
  assert.match(lines[1]!, /"'=HYPERLINK\(""x""\)"/);
  assert.match(lines[2]!, /^Funding,not found,,,not found,,$/);
});

test("papers of the library are grounded by the library, a quote of another work is wrong-work, and the run is logged", async () => {
  const c = await corpus();
  try {
    const sleepQuote = "Participants who slept recalled 9 more word pairs than participants who stayed awake.";
    const spacedQuote = "Recall after one week was 72% in the spaced group and 55% in the massed group.";
    const model = fake({
      A: [cell(1, "Spaced recall was 72%.", "P3", spacedQuote)],
      B: [cell(1, "Sleepers recalled 9 more pairs.", "P2", spacedQuote)],
    });
    const result = await comparePapers([{ workId: c.spaced }, { workId: c.sleep }], { model, library: c.lib, aspects: ["Main result"] });
    assert.equal(result.rows[0]!.cells[0]!.status, "found");
    assert.equal(result.rows[0]!.cells[1]!.reason, "wrong-work");
    assert.ok(result.runId);
    const runs = readRuns(c.lib);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.tool, "reader-compare");
    assert.equal(runs[0]!.kept.length, 1);
    assert.equal(runs[0]!.dropped[0]!.reason, "wrong-work");
    await assert.rejects(comparePapers([{ workId: 9999 }, A], { library: c.lib }), /no work 9999/);
    await assert.rejects(comparePapers([{ workId: c.spaced }, A]), /needs the library/);
    void sleepQuote;
  } finally {
    c.lib.close();
  }
});

test("the wave-2 unsupported sample-size claim and funding-as-limitation cell are kept and flagged", async () => {
  const paper = (id: string) => documentFrom(id, [readFileSync(new URL(`./fixtures/corpus/${id}.md`, import.meta.url), "utf8")], false);
  const scopeQuote = "The survey covered one university, so the results may not generalise to other campuses.";
  const scopeOverclaim = "The study's limitations included a small sample size for certain groups and the use of self-reported data.";
  const funding = "The study was supported by a grant from the Penhallow Trust.";
  const papers = [paper("paper-08"), paper("paper-04")];
  const result = await comparePapers(papers, {
    aspects: ["Limitations", "Funding"],
    model: fake({ A: [cell(1, scopeOverclaim, "P13", scopeQuote)], B: [cell(1, funding, "P14", funding), cell(2, funding, "P14", funding)] }),
  });
  assert.deepEqual(result.rows[0]!.cells.map((c) => [c.status, c.flag]), [
    ["found", OVERCLAIM_FLAG], ["found", OVERCLAIM_FLAG],
  ]);
  assert.equal(result.rows[1]!.cells[1]!.flag, undefined);
  assert.equal(result.rows[0]!.cells[0]!.sentence, scopeOverclaim);
  assert.ok(comparisonMarkdown(result).includes(OVERCLAIM_FLAG));
  assert.ok(comparisonCsv(result).includes(OVERCLAIM_FLAG));
  const accurate = await comparePapers(papers, {
    aspects: ["Limitations"],
    model: fake({ A: [cell(1, scopeQuote, "P13", scopeQuote)], B: [] }),
  });
  assert.equal(accurate.rows[0]!.cells[0]!.flag, undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { paperFromProject, paperFromText, closestSentences, namePlaces, numberedChunks } from "../src/paper.ts";
import { checkObjections, reviewPaper, reviewMarkdown, type Category } from "../src/review.ts";
import { writeState, paths, appendLog } from "../src/project.ts";
import { disclosureStatement } from "../src/export.ts";
import { loadProject } from "../src/project.ts";
import { TOOLS } from "../src/tools.ts";
import type { ChatModel } from "../src/llm.ts";

const here = dirname(fileURLToPath(import.meta.url));

const FLAWED = `# Screen time and sleep

## Abstract

We surveyed teenagers about screen time. Screen time causes poor sleep. This is the first study of its kind and it clearly proves the link. Sleep quality dropped by 14.2%.

## Introduction

Sleep matters for health [citation needed]. Screens are everywhere.

## Methods

We recruited 18 participants for a cross-sectional survey.

## Results

Heavy users had significantly worse sleep. Our model outperforms earlier approaches. Sleep quality was lower in the evening group.

## Conclusion

Screen time harms sleep and schools should act.
`;

const find = (list: { category: Category; objection: string; sentences: { text: string }[] }[], category: Category, text: RegExp) => list.find((o) => o.category === category && o.sentences.some((s) => text.test(s.text)));

test("sentences are numbered and found again by their wording", () => {
  const paper = paperFromText(FLAWED);
  assert.equal(paper.title, "Screen time and sleep");
  assert.equal(paper.sentences[0]!.id, "S1");
  assert.equal(paper.sentences.find((s) => /recruited 18/.test(s.text))!.kind, "methods");
  assert.match(closestSentences(paper, "The claim that screen time causes poor sleep is too strong.")[0]!.text, /causes poor sleep/);
  const chunks = numberedChunks(paper, 200);
  assert.ok(chunks.length > 2);
  assert.equal(chunks.reduce((n, c) => n + c.ids.size, 0), paper.sentences.length);
});

test("sentence ids in a model's wording become places a reader can find", () => {
  const paper = paperFromText(FLAWED);
  assert.equal(namePlaces(paper, "Remove the values from [S2], [S3], and [S4]; see also S5."), "Remove the values from Abstract ¶1; see also Introduction ¶1.");
  assert.equal(namePlaces(paper, "Series S999 is unchanged."), "Series S999 is unchanged.");
});

test("built-in checks raise the objections a reviewer would, tied to the sentences", () => {
  const found = checkObjections(paperFromText(FLAWED));
  assert.ok(find(found, "support", /Sleep matters/), "citation needed");
  assert.ok(find(found, "limitations", /schools should act/), "no limitations");
  assert.ok(find(found, "overclaiming", /clearly proves/), "absolute wording");
  assert.ok(find(found, "overclaiming", /causes poor sleep/), "causal words, survey design");
  assert.ok(find(found, "novelty", /first study/), "priority");
  assert.ok(find(found, "baselines", /outperforms/), "no baseline");
  assert.ok(find(found, "statistics", /significantly worse/), "significant without a test");
  assert.ok(find(found, "statistics", /18 participants/), "small sample");
  assert.ok(find(found, "method", /18 participants/), "thin methods");
  assert.ok(find(found, "consistency", /14\.2/), "abstract number nowhere else");
  assert.ok(found.every((o) => o.sentences.length && o.fix.length > 10));
});

test("a careful paper draws no major objection from the checks", () => {
  const careful = `# A study

## Abstract

We compared two tutoring schedules in 240 students. Spaced practice was associated with higher recall than massed practice (71.4 vs 63.0, p = .004).

## Methods

We recruited 240 students from four schools and randomly assigned them to spaced or massed practice. Each group studied the same word lists for the same total time. Recall was measured one week later with a free recall test scored by two raters who did not know the group. We compared groups with an independent samples t-test and report means with standard deviations. The study materials and anonymised data are available in an OSF repository. The analysis plan was registered before data collection began, and we report every measure we collected, including the exploratory ones, in the supplementary material that accompanies this paper for readers. Sessions took place during ordinary lessons, and attendance was recorded at each session so that missing data could be reported.

## Results

Recall was higher after spaced practice than after massed practice (71.4 vs 63.0, p = .004).

## Discussion

Spacing may help students retain vocabulary. A limitation is that we tested only one week later and only in four schools.
`;
  assert.deepEqual(checkObjections(paperFromText(careful)).filter((o) => o.severity === "major"), []);
});

test("the model's objections must point at real sentences and bring no new numbers", async () => {
  const reply = {
    objections: [
      { sentences: ["S3"], category: "method", severity: "major", objection: "Screen time was self-reported, which is known to be inaccurate.", fix: "Validate against device logs or say so as a limitation." },
      { sentences: ["S999"], category: "method", severity: "major", objection: "This points at a sentence that does not exist.", fix: "x" },
      { sentences: ["S2"], category: "clarity", severity: "minor", objection: "Earlier work found an effect of 37.5 percent, which is ignored.", fix: "Discuss it." },
    ],
  };
  const model: ChatModel = { provider: "fake", model: "m", remote: false, complete: async () => JSON.stringify(reply) };
  const review = await reviewPaper(paperFromText(FLAWED), model);
  const mine = review.objections.filter((o) => o.source === "model");
  assert.equal(mine.length, 1);
  assert.equal(mine[0]!.sentences[0]!.id, "S3");
  assert.match(review.notes[0]!, /2 model objection/);
  assert.equal(review.model, "fake:m");
  assert.deepEqual(review.objections.map((o) => o.severity), [...review.objections.map((o) => o.severity)].sort());
  assert.match(reviewMarkdown(review), /> .*causes poor sleep/);
});

test("a model that answers nonsense still leaves the checks", async () => {
  const model: ChatModel = { provider: "fake", model: "m", remote: false, complete: async () => "no" };
  const review = await reviewPaper(paperFromText(FLAWED), model);
  assert.ok(review.objections.length > 5);
  assert.match(review.notes.join(" "), /no usable answer/);
});

test("a project's draft is reviewed with its claims, and reviewing is not writing", () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-review-"));
  const example = join(here, "..", "..", "..", "examples", "hybrid-retrieval");
  cpSync(join(example, "results"), join(dir, "results"), { recursive: true });
  writeFileSync(join(dir, "urt.yaml"), "title: T\n");
  writeState(paths(dir).draft, { title: "T", abstract: "", sections: [{ id: "results", heading: "Results", text: "The reranker gives users much better answers in daily practice (p = {{main.bm25.recall_20}})." }], model: "x:y", generatedAt: "2026-11-30" });
  writeState(paths(dir).ledger, { claims: [{ id: "C1", type: "observation", text: "The reranker gives users much better answers in daily practice.", cells: [], citations: [], strength: "direct" }] });
  const paper = paperFromProject(dir);
  assert.match(paper.sentences[0]!.text, /p = 61\.2/);
  const found = checkObjections(paper);
  assert.ok(found.some((o) => o.category === "support" && /rests on no value/.test(o.objection)));
  appendLog(dir, { action: "review", provider: "ollama", model: "reviewer-model", remote: false, inputChars: 1, outputChars: 1, kind: "review" });
  assert.doesNotMatch(disclosureStatement(loadProject(dir)), /reviewer-model/);
});

test("the reviewer card is ready", () => {
  assert.equal(TOOLS.find((t) => t.id === "reviewer")!.status, "ready");
});

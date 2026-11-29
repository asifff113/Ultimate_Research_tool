import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitReviews, planResponse, draftResponses, createSession, openSession, updatePoint, mergeUp, progress, targetStatus, letterMarkdown, writeLetter } from "../src/respond.ts";
import { paperFromText } from "../src/paper.ts";
import type { ChatModel } from "../src/llm.ts";

const PAPER = `# Spacing and recall

## Methods

We recruited 240 students from four schools and assigned them to spaced or massed practice.

## Results

Recall was higher after spaced practice than after massed practice (71.4 vs 63.0, p = .004).

## Discussion

Spacing may help students retain vocabulary in classroom settings.
`;

const REVIEWS = `Reviewer #1
This paper investigates spacing in classrooms and is clearly written.

Major comments:
1. The recruitment of students from four schools is not described in enough detail. How were
   schools chosen?
2. Please justify the one-week delay before the recall test.

Minor comments:
- Typos on page 3.

Reviewer 2 (Remarks to the Author):

The discussion overstates what spacing can do for students in classroom settings. Please tone it down.

The authors should report effect sizes with the recall comparison.

Associate Editor
Please answer both reviewers.
`;

test("reviews are split into numbered points per reviewer", () => {
  const points = splitReviews(REVIEWS);
  assert.deepEqual(points.map((p) => `${p.reviewer}/${p.kind}`), ["Reviewer 1/general", "Reviewer 1/major", "Reviewer 1/major", "Reviewer 1/minor", "Reviewer 2/general", "Reviewer 2/general", "Associate Editor/general"]);
  assert.match(points[1]!.comment, /^The recruitment .* How were schools chosen\?$/);
  assert.equal(points[3]!.comment, "Typos on page 3.");
});

test("other common layouts: R1.1 style, weaknesses and questions", () => {
  const p = splitReviews("R2\nWeaknesses:\n(1) Small sample.\n(2) No baseline is reported.\nQuestions for the authors:\nQ1: Why one week?\n");
  assert.deepEqual(p.map((x) => [x.reviewer, x.kind, x.comment]), [
    ["Reviewer 2", "major", "Small sample."],
    ["Reviewer 2", "major", "No baseline is reported."],
    ["Reviewer 2", "minor", "Why one week?"],
  ]);
});

test("points are tied to the sentences they are about, and praise needs no change", () => {
  const plan = planResponse(paperFromText(PAPER), REVIEWS);
  assert.deepEqual(plan.points.map((p) => p.id), ["R1.1", "R1.2", "R1.3", "R1.4", "R2.1", "R2.2", "AE.1"]);
  assert.equal(plan.points[0]!.action, "answer");
  assert.equal(plan.points[0]!.done, true);
  assert.match(plan.points[1]!.targets[0]!.text, /240 students from four schools/);
  assert.match(plan.points[4]!.targets[0]!.text, /classroom settings/);
  assert.equal(plan.points[4]!.action, "undecided");
});

test("model drafts that invent numbers are rejected", async () => {
  const paper = paperFromText(PAPER);
  const plan = planResponse(paper, "Reviewer 1\n1. Please justify the one-week delay.\n2. Report effect sizes for the recall comparison.\n");
  let call = 0;
  const model: ChatModel = {
    provider: "fake",
    model: "m",
    remote: false,
    complete: async () => {
      call++;
      if (call === 1) return JSON.stringify({ action: "rebuttal", sentences: ["S2"], change: "", response: "We chose a delay of one week because it matches classroom testing [S2]." });
      return JSON.stringify({ action: "change", sentences: ["S2"], change: "Add the effect size of 0.83.", response: "We computed d = 0.83." });
    },
  };
  const r = await draftResponses(paper, plan, model);
  assert.equal(r.drafted, 1);
  assert.equal(r.rejected.length, 1);
  assert.equal(plan.points[0]!.action, "rebuttal");
  assert.doesNotMatch(plan.points[0]!.response, /\[S2\]/);
  assert.equal(plan.points[0]!.draftedBy, "fake:m");
  assert.equal(plan.points[1]!.response, "");
});

test("a draft that claims the change is already made is asked again", async () => {
  const paper = paperFromText(PAPER);
  const plan = planResponse(paper, "Reviewer 1\n1. Describe how the schools were chosen.\n");
  const replies = [
    { action: "change", sentences: [], change: "Describe the sampling.", response: "We have updated the Methods section to describe the sampling." },
    { action: "change", sentences: [], change: "Describe the sampling.", response: "We will describe how the schools in [S1] were chosen." },
  ];
  const asked: string[] = [];
  const model: ChatModel = { provider: "fake", model: "m", remote: false, complete: async (r) => (asked.push(r.user), JSON.stringify(replies.shift())) };
  await draftResponses(paper, plan, model);
  assert.match(plan.points[0]!.response, /^We will describe how the schools in Methods ¶1 were chosen\.$/);
  assert.match(asked[1]!, /says a change was already made/);
});

test("a session tracks what is done and the letter says what is pending", async () => {
  const folder = mkdtempSync(join(tmpdir(), "urt-respond-"));
  const s = createSession(folder, REVIEWS, { pasted: PAPER });
  assert.ok(existsSync(join(folder, "paper.md")));
  assert.throws(() => createSession(folder, REVIEWS, { pasted: PAPER }), /already exists/);
  updatePoint(folder, "R2.1", { action: "change", change: "Softened the claim in the Discussion.", response: "We agree and have softened the claim." });
  let letter = letterMarkdown(openSession(folder).plan);
  assert.match(letter, /\[DRAFT: 6 of 7 points are not yet done/);
  assert.match(letter, /\[pending: Softened the claim in the Discussion\. \(Discussion, paragraph 1/);
  assert.match(letter, /## Reviewer 2[\s\S]+\*\*Comment R2\.1\*\*\n\n> The discussion overstates/);
  updatePoint(folder, "R2.1", { done: true });
  assert.equal(progress(openSession(folder).plan).done, 2);
  letter = letterMarkdown(openSession(folder).plan);
  assert.match(letter, /\*\*Changes in the manuscript\*\*\n\nSoftened the claim in the Discussion\. \(Discussion/);

  // The sentence a point is about changed: the work is probably done.
  writeFileSync(join(folder, "paper.md"), readFileSync(join(folder, "paper.md"), "utf8").replace("Spacing may help students retain vocabulary in classroom settings.", "Spacing was associated with better recall in these four schools."));
  const now = openSession(folder);
  const point = now.plan.points.find((p) => p.id === "R2.1")!;
  assert.ok(targetStatus(now.paper, point).includes("changed"));

  const merged = mergeUp(folder, "R1.3");
  assert.ok(!merged.points.some((p) => p.id === "R1.3"));
  assert.match(merged.points.find((p) => p.id === "R1.2")!.comment, /Please justify the one-week delay/);
  assert.throws(() => mergeUp(folder, "R2.1"), /no earlier point/);
  for (const f of await writeLetter(folder, merged)) assert.ok(existsSync(f));
});

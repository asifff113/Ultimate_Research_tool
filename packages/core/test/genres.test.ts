import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProject } from "../src/project.ts";
import { checkDraft } from "../src/check.ts";
import type { Draft } from "../src/writer.ts";

function projectWith(genre: string) {
  const dir = mkdtempSync(join(tmpdir(), "urt-genre-"));
  writeFileSync(join(dir, "urt.yaml"), `title: T\ngenre: ${genre}\n`);
  return loadProject(dir);
}
const draftOf = (sections: [string, string, string][]): Draft => ({
  title: "T",
  abstract: "",
  sections: sections.map(([id, heading, text]) => ({ id, heading, text })),
  model: "test",
  generatedAt: "",
});
const rules = (genre: string, sections: [string, string, string][]) => checkDraft(projectWith(genre), draftOf(sections)).map((f) => f.rule);

test("review articles flag paragraphs about the literature that cite nothing", () => {
  const uncited: [string, string, string] = ["themes", "Current Evidence", "Most studies find that sleep improves recall. Effects are larger in older adults."];
  const cited: [string, string, string] = ["themes", "Current Evidence", "Most studies find that sleep improves recall (Walker, 2017). Effects are larger in older adults [3]."];
  assert.ok(rules("review-article", [uncited]).includes("URT201"));
  assert.ok(!rules("review-article", [cited]).includes("URT201"));
  assert.ok(!rules("research-article", [uncited]).includes("URT201"), "only reviews require this");
});

test("position papers flag heavy hedging", () => {
  const hedged = "We may possibly suggest that the policy could perhaps help. It seems that it might work, and it appears likely that it could potentially matter.";
  assert.ok(rules("position-paper", [["argument", "The Argument", hedged]]).includes("URT202"));
  assert.ok(!rules("position-paper", [["argument", "The Argument", "The policy works. We argue it should be adopted now."]]).includes("URT202"));
});

test("proposals flag planned work written in the past tense", () => {
  assert.ok(rules("research-proposal", [["methods", "Approach", "We recruited 40 participants and measured their sleep."]]).includes("URT203"));
  assert.ok(!rules("research-proposal", [["methods", "Approach", "We will recruit 40 participants. In a pilot, we recruited 10."]]).includes("URT203"));
});

test("case reports flag possible identifiers", () => {
  const r = rules("case-report", [["case", "Case Presentation", "Mrs. Smith was admitted to St Mary Hospital on 12 March 2024."]]);
  assert.equal(r.filter((x) => x === "URT204").length, 3);
  assert.ok(!rules("case-report", [["case", "Case Presentation", "A woman in her fifties was admitted in spring."]]).includes("URT204"));
});

test("conference papers expect a contributions statement; systematic reviews flag opinion; theses expect signposting", () => {
  assert.ok(rules("conference-paper", [["introduction", "Introduction", "Retrieval is hard. We study it."]]).includes("URT205"));
  assert.ok(!rules("conference-paper", [["introduction", "Introduction", "Retrieval is hard. Our contributions are three."]]).includes("URT205"));
  assert.ok(rules("systematic-review", [["discussion", "Discussion", "We believe the evidence is strong enough."]]).includes("URT206"));
  assert.ok(rules("thesis-chapter", [["introduction", "Introduction", "Sleep matters for memory."]]).includes("URT207"));
  assert.ok(!rules("thesis-chapter", [["introduction", "Introduction", "This chapter builds on the previous chapter."]]).includes("URT207"));
});

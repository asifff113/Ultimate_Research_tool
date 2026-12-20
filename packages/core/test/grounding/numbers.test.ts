import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNumbers } from "../../src/grounding/numbers.ts";

test("a sentence with the passage's numbers passes, and one without them names what is missing", () => {
  assert.deepEqual(checkNumbers("Recall was 72% in the spaced group.", "Recall after one week was 72% in the spaced group and 55% in the massed group."), { ok: true, missing: [] });
  assert.deepEqual(checkNumbers("Recall was 73% in the spaced group.", "Recall after one week was 72% in the spaced group."), { ok: false, missing: ["73%"] });
  assert.deepEqual(checkNumbers("The sample had 48 students in 2020.", "A sample of 48 students."), { ok: false, missing: ["2020"] });
  assert.deepEqual(checkNumbers("Spacing helped.", "Recall was 72%."), { ok: true, missing: [] });
});

test("the usual reformatting is allowed", () => {
  const ok = (s: string, p: string) => assert.equal(checkNumbers(s, p).ok, true, `${s} / ${p}`);
  ok("Recall was 50% higher.", "Recall was 0.5 higher.");
  ok("Recall was 0.5 higher.", "Recall was 50% higher.");
  ok("There were 1000 students.", "1,000 students took part.");
  ok("There were 1,000 students.", "1000 students took part.");
  ok("The p value was .03.", "p = 0.03");
  ok("Gains were 5 percent.", "Gains were 5%.");
  ok("The change was 5.", "The change was -5.");
  ok("Scores of 54 occurred.", "Scores ran from 0-54.");
  ok("They ran 3 experiments.", "They ran three experiments.");
  ok("Paragraph ids are ignored [P3].", "Nothing numeric here.");
});

test("a number that only looks similar is not accepted", () => {
  assert.equal(checkNumbers("There were 1,200 students.", "1,000 students took part.").ok, false);
  assert.equal(checkNumbers("Recall was 5% higher.", "Recall was 0.5 higher.").ok, false);
  assert.equal(checkNumbers("They ran 13 experiments.", "They ran 3 experiments in 2013.").ok, false);
  // Digits inside a name are not numbers.
  assert.equal(checkNumbers("The H2O sample was used.", "A water sample was used.").ok, true);
});

test("number words in the sentence are checked, except 'one'", () => {
  assert.deepEqual(checkNumbers("Two groups took part.", "Groups of 30 took part."), { ok: false, missing: ["two"] });
  assert.equal(checkNumbers("Two groups took part.", "2 groups took part.").ok, true);
  assert.equal(checkNumbers("One can see the effect.", "The effect is visible.").ok, true);
});

test("single digits can be left out of the check when asked", () => {
  assert.equal(checkNumbers("They ran 3 experiments.", "They ran several experiments.").ok, false);
  assert.equal(checkNumbers("They ran 3 experiments.", "They ran several experiments.", { ignoreSingleDigits: true }).ok, true);
  assert.equal(checkNumbers("They ran 30 experiments.", "They ran several experiments.", { ignoreSingleDigits: true }).ok, false);
});

test("numbered labels can neither introduce nor supply a measured number", () => {
  assert.deepEqual(checkNumbers("Paper 01, Table 2, Figure 3 and Study 4 report 48 students.", "There were 48 students."), { ok: true, missing: [] });
  assert.deepEqual(checkNumbers("There were 48 students.", "See Table 48 for the students."), { ok: false, missing: ["48"] });
  assert.deepEqual(checkNumbers("The study reported 15.5% in Fig. 3.", "The study reported a rate."), { ok: false, missing: ["15.5%"] });
});

test("compound number words are checked as a single value", () => {
  assert.equal(checkNumbers("Follow-up was 24 weeks.", "The follow-up took twenty-four weeks.").ok, true);
  assert.equal(checkNumbers("Follow-up was 2 years.", "Students completed a two-year course.").ok, true);
  assert.equal(checkNumbers("Follow-up was four weeks.", "The follow-up took twenty-four weeks.").ok, false);
  assert.equal(checkNumbers("There were 124 students.", "One hundred and twenty-four students enrolled.").ok, true);
});

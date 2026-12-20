import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGN_WEIGHTS, MIN_STUDIES, paperWeight, ruleText, sizeWeight, summarizeEvidence, type Design, type Verdict } from "../../src/evidence/index.ts";

type P = { status: "kept" | "dropped" | "retracted"; verdict: Verdict | null; design: Design | null; n: number | null };
const p = (verdict: Verdict, design: Design | null = "cohort", n: number | null = 150, status: P["status"] = "kept"): P => ({ status, verdict, design, n });
const many = (k: number, verdict: Verdict, design: Design | null = "cohort", n: number | null = 150) => Array.from({ length: k }, () => p(verdict, design, n));

test("weights: design times size, with the steps the docs state", () => {
  assert.equal(sizeWeight(12), 0.5);
  assert.equal(sizeWeight(30), 0.75);
  assert.equal(sizeWeight(99), 0.75);
  assert.equal(sizeWeight(100), 1);
  assert.equal(sizeWeight(1000), 1.25);
  assert.equal(sizeWeight(null), 0.5);
  assert.equal(paperWeight({ design: "RCT", n: 1200 }), DESIGN_WEIGHTS.RCT * 1.25);
  assert.equal(paperWeight({ design: null, n: null }), 0.25, "an unstated design weighs as other");
});

test("yes: papers that support hold at least 70% of the weight", () => {
  const s = summarizeEvidence([...many(5, "supports"), ...many(1, "opposes")]);
  assert.equal(s.answer, "yes");
  assert.deepEqual([s.counts.supports, s.counts.opposes, s.counts.mixed, s.counted], [5, 1, 0, 6]);
  assert.ok(s.shares!.supports > 0.8);
  assert.match(s.sentence, /5 support, 1 oppose, 0 mixed/);
});

test("no: papers that oppose hold at least 70% of the weight", () => {
  const s = summarizeEvidence([...many(1, "supports"), ...many(5, "opposes")]);
  assert.equal(s.answer, "no");
});

test("mixed: neither side reaches 70%, and papers that report mixed results pull toward mixed", () => {
  assert.equal(summarizeEvidence([...many(3, "supports"), ...many(3, "opposes")]).answer, "mixed");
  assert.equal(summarizeEvidence([...many(3, "supports"), ...many(3, "mixed")]).answer, "mixed");
});

test("weight decides, not only the count: one large trial can outweigh several small case reports", () => {
  const s = summarizeEvidence([p("supports", "meta-analysis", 5000), p("supports", "RCT", 800), ...many(3, "opposes", "case report", 5)]);
  assert.equal(s.answer, "yes");
  assert.equal(s.counts.opposes, 3, "the counts still show the three that oppose");
});

test("too few studies: fewer than the minimum with a direction, however clear they are", () => {
  const s = summarizeEvidence([...many(MIN_STUDIES - 1, "supports", "meta-analysis", 9000)]);
  assert.equal(s.answer, "too few studies");
  assert.match(s.sentence, /^Too few studies: 4 papers with a direction \(4 support, 0 oppose, 0 mixed\)/);
  assert.equal(summarizeEvidence([]).answer, "too few studies");
  assert.equal(summarizeEvidence([]).shares, null);
});

test("papers with no direction, dropped papers and retracted papers are counted apart and never counted toward the answer", () => {
  const s = summarizeEvidence([
    ...many(4, "supports"),
    p("no finding"), p("not relevant"), p("not relevant"),
    { status: "dropped", verdict: null, design: null, n: null },
    p("supports", "RCT", 500, "retracted"), p("supports", "RCT", 500, "retracted"),
  ]);
  assert.equal(s.answer, "too few studies", "four counted papers: the retracted ones do not make five");
  assert.deepEqual(s.counts, { supports: 4, opposes: 0, mixed: 0, noFinding: 1, notRelevant: 2, dropped: 1, retracted: 2, papers: 10 });
});

test("a different minimum or agreement level is applied and the rule text names it", () => {
  assert.equal(summarizeEvidence(many(3, "supports"), { minStudies: 3 }).answer, "yes");
  assert.equal(summarizeEvidence([...many(4, "supports"), ...many(2, "opposes")], { agreement: 0.9 }).answer, "mixed");
  const text = ruleText().join("\n");
  assert.match(text, /fewer than 5 papers/);
  assert.match(text, /at least 70% of the weight/);
  assert.match(text, /meta-analysis 4, RCT 3, cohort 2/);
});

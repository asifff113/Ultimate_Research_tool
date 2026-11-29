import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePaper, mask, unmask, rewriteProblems, reviseParagraph, missingSections, type ReviseContext } from "../src/revise.ts";
import { loadSkills, findGenre } from "../src/packs.ts";
import type { ChatModel } from "../src/llm.ts";

const DRAFT = `# The Impact of Sleep on Memory: A Comprehensive Study

In today's rapidly evolving world, sleep plays a crucial role in memory.

## Introduction

Sleep is pivotal for memory consolidation (Walker, 2017). It is worth noting that older adults sleep less [1].

## Methods

We recruited 64 adults aged 65 and older.

## Results

Recall improved from 64.8% to 71.3% (p = 0.012, d = 0.63).

## Conclusion

These findings underscore the multifaceted importance of sleep.

## References

1. Mander BA, Winer JR, Walker MP. Sleep and human aging. Neuron. 2017.
`;

test("parsePaper finds title, abstract, sections and references", () => {
  const p = parsePaper(DRAFT);
  assert.equal(p.title, "The Impact of Sleep on Memory: A Comprehensive Study");
  assert.equal(p.abstract.length, 1);
  assert.deepEqual(p.sections.map((s) => s.heading), ["Introduction", "Methods", "Results", "Conclusion"]);
  assert.match(p.references, /Mander BA/);
});

test("numbered and plain-word headings are recognised", () => {
  const p = parsePaper("My Title\n\nSome abstract text here.\n\n1. Introduction\n\nIntro text.\n\nDiscussion\n\nDiscussion text.");
  assert.equal(p.title, "My Title");
  assert.deepEqual(p.sections.map((s) => s.heading), ["Introduction", "Discussion"]);
});

test("mask locks numbers, citations and links; unmask restores them exactly", () => {
  const text = "Recall improved from 64.8% to 71.3% (p = 0.012) [1, 2] as reported (Walker, 2017), see https://doi.org/10.1/x and $x^2$.";
  const m = mask(text);
  assert.doesNotMatch(m.text.replace(/\[\[\d+\]\]/g, ""), /\d/);
  assert.ok(m.tokens.includes("(Walker, 2017)"));
  assert.ok(m.tokens.includes("[1, 2]"));
  assert.ok(m.tokens.includes("$x^2$"));
  assert.equal(unmask(m.text, m.tokens), text);
});

test("APA-style p-values without a leading zero are locked too", () => {
  const m = mask("lower than on-site (d = 0.48, p < .001); remote did not differ (p = .21).");
  assert.ok(m.tokens.includes(".001") && m.tokens.includes(".21"), m.tokens.join("|"));
});

test("rewrites that drop a placeholder or add a number are rejected", () => {
  const m = mask("Recall rose from 64.8% to 71.3% [1].");
  assert.deepEqual(rewriteProblems(m, "Recall rose from [[1]] to [[2]] [[3]]."), []);
  assert.match(rewriteProblems(m, "Recall rose to [[2]] [[3]].")[0]!, /missing: \[\[1\]\]/);
  assert.match(rewriteProblems(m, "Recall rose from [[1]] to [[2]] [[3]], a 6.5 point gain.").join(" "), /new: 6\.5/);
  assert.match(rewriteProblems(m, "Recall rose from [[1]] to [[2]] [[3]] [[9]].").join(" "), /do not exist/);
});

const genre = findGenre(loadSkills(), "research-article");
const ctx: ReviseContext = { title: "T", genre, fieldLabel: "General", conventions: [], samples: [] };
const scripted = (...replies: string[]): ChatModel => ({ provider: "fake", model: "fake", remote: false, complete: async () => replies.shift() ?? "" });

test("reviseParagraph restores locked values after a good rewrite", async () => {
  const para = "It is worth noting that recall improved significantly from 64.8% to 71.3% (Walker, 2017).";
  const r = await reviseParagraph(ctx, "Results", para, undefined, scripted("Recall rose from [[1]] to [[2]] [[3]]."));
  assert.equal(r.status, "rewritten");
  assert.equal(r.text, "Recall rose from 64.8% to 71.3% (Walker, 2017).");
});

test("reviseParagraph retries once, then keeps the original if the model keeps changing numbers", async () => {
  const para = "Recall improved from 64.8% to 71.3% in the group that slept more.";
  const r = await reviseParagraph(ctx, "Results", para, undefined, scripted("Recall rose to 75% [[2]].", "Recall rose to 75% [[2]]."));
  assert.equal(r.status, "kept");
  assert.equal(r.text, para);
  assert.match(r.reason!, /missing|new/);
});

test("missing sections are reported against the genre", () => {
  assert.deepEqual(missingSections(genre, ["Introduction", "Methods", "Results", "Conclusion"]), ["Discussion"]);
  assert.deepEqual(missingSections(genre, ["Background", "Materials and Methods", "Findings", "Discussion", "Conclusions"]), []);
});

test("a citation moved onto a different claim is caught; staying on its claim is fine", async () => {
  const { movedCitations } = await import("../src/revise.ts");
  const m = mask("Early-career teachers are vulnerable to exhaustion. Furthermore, the job demands–resources model (Bakker & Demerouti, 2017) provides a robust framework for understanding these dynamics.");
  assert.deepEqual(movedCitations(m, "Early-career teachers are especially susceptible to exhaustion [[1]]. The job demands–resources model provides a framework for analyzing these dynamics."), ["[[1]] (Bakker & Demerouti, 2017)"]);
  assert.deepEqual(movedCitations(m, "Early-career teachers are especially susceptible to exhaustion. The job demands–resources model [[1]] provides a framework for analyzing these dynamics."), []);
});

test("only titles with generic filler are rewritten", async () => {
  const { reviseTitle } = await import("../src/revise.ts");
  const plain = "Hybrid work and burnout in early-career teachers";
  assert.equal(await reviseTitle(ctx, plain, scripted("should not be called")), plain);
  assert.equal(await reviseTitle(ctx, "The Multifaceted Impact of Hybrid Work: A Comprehensive Analysis", scripted("Hybrid work lowers burnout in early-career teachers")), "Hybrid work lowers burnout in early-career teachers");
});

test("a title rewrite that invents bracketed text is rejected", async () => {
  const { reviseTitle } = await import("../src/revise.ts");
  const t = "The Multifaceted Impact of Hybrid Work: A Comprehensive Analysis";
  assert.equal(await reviseTitle(ctx, t, scripted("A Study of [n] Factors", "Hybrid Work and Teacher Burnout")), "Hybrid Work and Teacher Burnout");
  assert.equal(await reviseTitle(ctx, t, scripted("A Study of [n] Factors", "Another [x] title")), t);
});

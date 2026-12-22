import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { documentFrom } from "../src/reader.ts";
import { explainPassage, explanationMarkdown, resolveTarget } from "../src/reader-explain.ts";
import type { ChatModel } from "../src/llm.ts";

const TEXT = `# Spacing and recall

## Abstract

We compare spaced and massed practice for 48 students and measure recall after one week.

## Methods

We model recall with the forgetting curve r = exp(-t / s), where s is the stability of a memory and t is the time since study.

Participants studied forty words, and the spaced group practised on alternate days.

## Results

Recall after one week was 72% in the spaced group and 55% in the massed group.
`;
const doc = documentFrom("spacing.md", [TEXT], false);

/** A model that answers with a fixed JSON reply and remembers the prompt it was given. */
function fake(reply: unknown): ChatModel & { prompts: string[] } {
  const prompts: string[] = [];
  return { provider: "fake", model: "stub", remote: false, prompts, complete: async (req) => (prompts.push(req.user), JSON.stringify(reply)) };
}

const RESULT = { sentence: "Recall was 72% for the spaced group.", passage: "P5", quote: "Recall after one week was 72% in the spaced group and 55% in the massed group." };

test("the passages are numbered and a selection is found by its words", () => {
  assert.equal(doc.passages[1]!.id, "P2");
  assert.equal(resolveTarget(doc, "p3").passage.text.startsWith("Participants studied"), true);
  const sel = resolveTarget(doc, "the  stability of a memory");
  assert.equal(sel.passage.id, "P2");
  assert.equal(sel.selected, "the  stability of a memory");
  assert.throws(() => resolveTarget(doc, "P99"), /no passage P99/);
  assert.throws(() => resolveTarget(doc, "words that are nowhere in it"), /not in the paper/);
  assert.throws(() => resolveTarget(doc, "  "), /Choose a passage/);
});

test("explain keeps the sentences of the paper that quote it, and drops the others", async () => {
  const model = fake({
    paper: [
      { sentence: "Students in the spaced group remembered 72% of the words after a week.", passage: "P4", quote: "Recall after one week was 72% in the spaced group and 55% in the massed group." },
      { sentence: "The massed group remembered 80%.", passage: "P4", quote: "Recall after one week was 72% in the spaced group and 55% in the massed group." },
      { sentence: "Spacing works for every learner.", passage: "P4", quote: "Spacing works for every learner in every setting." },
    ],
    background: [{ sentence: "Spaced practice means spreading study sessions over time." }],
    symbols: [],
  });
  const e = await explainPassage(doc, "P4", { model, level: "student" });
  assert.deepEqual(e.paper.map((p) => p.passage), ["P4"]);
  assert.match(e.paper[0]!.sentence, /72%/);
  assert.deepEqual(e.dropped.map((d) => d.reason).sort(), ["number-not-in-passage", "quote-not-found"]);
  assert.deepEqual(e.background, ["Spaced practice means spreading study sessions over time."]);
  assert.equal(e.hasMath, false);
  assert.equal(e.level, "student");
  assert.equal(e.model, "fake:stub");
  assert.match(model.prompts[0]!, /student who knows the basics/);
  assert.match(e.notes.join(" "), /2 sentence\(s\)/);
});

test("a background sentence with a number moves to what the paper says, and is dropped when it cannot quote", async () => {
  const model = fake({
    paper: [],
    background: [
      { sentence: "Participants studied forty words.", passage: "P3", quote: "Participants studied forty words, and the spaced group practised on alternate days." },
      { sentence: "Participants studied 90 words.", passage: "P3", quote: "Participants studied forty words, and the spaced group practised on alternate days." },
      { sentence: "In this study, recall was best after a week.", passage: "P4", quote: "Recall was best after a week in every group." },
      { sentence: "Most people forget 50% within a day." },
      { sentence: "Forgetting is the loss of stored information over time." },
    ],
    symbols: [],
  });
  const e = await explainPassage(doc, "P3", { model });
  assert.deepEqual(e.paper.map((p) => p.sentence), ["Participants studied forty words."]);
  assert.equal(e.moved, 1);
  assert.deepEqual(e.background, ["Forgetting is the loss of stored information over time."]);
  assert.deepEqual(e.dropped.map((d) => d.reason), ["number-not-in-passage", "quote-not-found", "needs-quote"]);
});

test("each symbol of an equation is named with the quote that defines it, or marked as not defined", async () => {
  const model = fake({
    paper: [],
    background: [],
    symbols: [
      { symbol: "s", meaning: "The stability of a memory.", passage: "P2", quote: "where s is the stability of a memory" },
      { symbol: "t", meaning: "The time since study.", passage: "P2", quote: "t is the time since study" },
      { symbol: "r", meaning: "The recall rate.", passage: "P2", quote: "r is the fraction of words recalled by the student" },
      { symbol: "exp", meaning: "" },
      { symbol: "k", meaning: "A constant.", passage: "P2", quote: "where s is the stability of a memory" },
      { symbol: "r", meaning: "Again.", passage: "P2", quote: "t is the time since study" },
    ],
  });
  const e = await explainPassage(doc, "P2", { model });
  assert.equal(e.hasMath, true);
  assert.deepEqual(e.symbols.map((s) => [s.symbol, s.defined?.passage ?? null]), [["s", "P2"], ["t", "P2"], ["r", null], ["exp", null]]);
  assert.equal(e.symbols[0]!.defined!.quote, "where s is the stability of a memory");
  assert.match(model.prompts[0]!, /"symbols": the passage has math/);
  assert.match(explanationMarkdown(doc, e), /`r`: not defined in this paper/);
  assert.match(explanationMarkdown(doc, e), /`s`: The stability of a memory\./);
});

test("a quote that does not mention the symbol does not define it", async () => {
  const model = fake({ paper: [], background: [], symbols: [{ symbol: "s", meaning: "The time.", passage: "P2", quote: "t is the time since study" }] });
  const e = await explainPassage(doc, "P2", { model });
  assert.equal(e.symbols[0]!.defined, null);
});

test("a passage without math does not ask for symbols", async () => {
  const model = fake({ paper: [], background: [], symbols: [{ symbol: "x", meaning: "y", passage: "P4", quote: "Recall after one week was 72% in the spaced group" }] });
  const e = await explainPassage(doc, "P4", { model });
  assert.deepEqual(e.symbols, []);
  assert.match(model.prompts[0]!, /"symbols": leave empty/);
});

test("without a model, the passage is shown sentence by sentence", async () => {
  const e = await explainPassage(doc, "P3");
  assert.equal(e.model, "");
  assert.equal(e.paper.length, 1);
  assert.equal(e.paper[0]!.quote, e.paper[0]!.sentence);
  assert.match(e.notes[0]!, /Without a model/);
  await assert.rejects(explainPassage(doc, "P3", { level: "kid" as never }), /level/);
});

test("a selected sentence is what is explained, inside its passage", async () => {
  const model = fake({ paper: [RESULT], background: [], symbols: [] });
  const e = await explainPassage(doc, "Recall after one week was 72% in the spaced group", { model });
  assert.equal(e.passage.id, "P4");
  assert.match(model.prompts[0]!, /selected text from P4/);
});

test("paper-12 defines symbols in the sentence after its equation", async () => {
  const paper = readFileSync(new URL("./fixtures/corpus/paper-12.md", import.meta.url), "utf8");
  const equation = "score_i = a + b * hours_i + k * e_i";
  const e = await explainPassage(documentFrom("paper-12.md", [paper], false), equation, {
    model: fake({ symbols: ["a", "b", "e_i", "k"].map((symbol) => ({ symbol })) }),
  });
  assert.deepEqual(e.symbols.map(({ symbol, defined }) => [symbol, defined?.quote ?? null]), [
    ["a", "where a is the intercept, b is the slope and e_i is random noise."],
    ["b", "where a is the intercept, b is the slope and e_i is random noise."],
    ["e_i", "where a is the intercept, b is the slope and e_i is random noise."],
    ["k", null],
  ]);
  assert.match(e.symbols[0]!.defined!.passage, /^P\d+$/);
});

test("a missing symbol can be recovered from the sentence after the equation in the same passage", async () => {
  const paper = documentFrom("math.md", ["We used x = k + s. Here k denotes the offset."], false);
  const e = await explainPassage(paper, "x = k + s", { model: fake({ symbols: [{ symbol: "k" }, { symbol: "s" }] }) });
  assert.equal(e.symbols[0]!.defined?.quote, "Here k denotes the offset.");
  assert.equal(e.symbols[1]!.defined, null);
});

test("a symbol definition can be in the next passage", async () => {
  const paper = {
    name: "math.md", title: "Model",
    passages: [
      { id: "P1", text: "x = s + k", section: "Methods", page: 1 },
      { id: "P2", text: "Here k is the intercept. The fit was good.", section: "Methods", page: 1 },
    ],
  };
  const e = await explainPassage(paper, "P1", { model: fake({ symbols: [{ symbol: "k" }, { symbol: "s" }] }) });
  assert.equal(e.symbols[0]!.defined?.passage, "P2");
  assert.equal(e.symbols[0]!.defined?.quote, "Here k is the intercept.");
  assert.equal(e.symbols[1]!.defined, null);
});

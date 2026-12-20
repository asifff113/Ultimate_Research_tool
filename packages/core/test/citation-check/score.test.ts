import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatCitationScore, parseCitationGold, scoreCitationGold, type CitationGoldItem } from "../../src/citation-check/index.ts";
import type { ChatModel } from "../../src/llm.ts";

const here = dirname(fileURLToPath(import.meta.url));
const gold = parseCitationGold(readFileSync(join(here, "gold.jsonl"), "utf8"));
const draft = gold.filter((g): g is Extract<CitationGoldItem, { kind: "draft" }> => g.kind === "draft");

/**
 * A model that answers every gold pair with the gold label, except for the few mistakes listed here, so that
 * the numbers the scorer must report are known beforehand.
 */
function model(): ChatModel {
  const mistakes: Record<string, { label: string; quote?: string }> = {
    d03: { label: "partly" }, // gold: supported
    d10: { label: "supported" }, // gold: partly
    d13: { label: "not supported", quote: "The moths were drawn to every lamp in the garden." }, // invented quote: dropped, so cannot check
    d18: { label: "not supported" }, // gold: cannot check
  };
  return {
    provider: "fake",
    model: "gold-reader",
    remote: false,
    async complete(req) {
      const asked = /Sentence from the draft:\n"([^\n]*)"/.exec(req.user)?.[1] ?? "";
      const item = draft.find((d) => d.sentence === asked);
      if (!item) throw new Error(`unknown sentence: ${asked}`);
      const label = mistakes[item.id]?.label ?? (item.label === "cannot check" ? "silent" : item.label);
      const firstSentence = item.passage.split(/(?<=\.)\s/)[0]!;
      return JSON.stringify({ label, passage: "P1", quote: label === "silent" ? "" : (mistakes[item.id]?.quote ?? firstSentence), why: "scripted" });
    },
  };
}

const row = (k: NonNullable<Awaited<ReturnType<typeof scoreCitationGold>>["draft"]>, label: string) => k.classes.find((c) => c.label === label)!;

test("the gold set is about thirty pairs of invented text, in both kinds", () => {
  assert.equal(gold.length, 33);
  assert.equal(draft.length, 20);
  assert.equal(gold.filter((g) => g.kind === "citing").length, 13);
  for (const label of ["supported", "partly", "not supported", "cannot check"]) assert.equal(draft.filter((d) => d.label === label).length, 5, label);
  assert.equal(new Set(gold.map((g) => g.id)).size, gold.length);
});

test("draft pairs: precision and recall per class, with a dropped quote counted as cannot check", async () => {
  const score = await scoreCitationGold(gold, { model: model() });
  const d = score.draft!;
  assert.equal(d.pairs, 20);
  assert.equal(d.by, "fake:gold-reader");
  // supported: the model gave it to d01 d02 d04 d05 and d10 (wrong); d03 was missed. d06 was lowered to partly by the number rule (right).
  assert.deepEqual([row(d, "supported").support, row(d, "supported").predicted, row(d, "supported").correct], [5, 5, 4]);
  assert.deepEqual([row(d, "partly").support, row(d, "partly").predicted, row(d, "partly").correct], [5, 5, 4]);
  assert.deepEqual([row(d, "not supported").support, row(d, "not supported").predicted, row(d, "not supported").correct], [5, 5, 4]);
  assert.deepEqual([row(d, "cannot check").support, row(d, "cannot check").predicted, row(d, "cannot check").correct], [5, 5, 4]);
  assert.equal(row(d, "supported").precision, 0.8);
  assert.equal(row(d, "supported").recall, 0.8);
  assert.deepEqual(d.wrong.map((w) => [w.id, w.gold, w.given]).sort(), [["d03", "supported", "partly"], ["d10", "partly", "supported"], ["d13", "not supported", "cannot check"], ["d18", "cannot check", "not supported"]]);
  assert.match(d.wrong.find((w) => w.id === "d13")!.detail, /dropped/);
  assert.equal(d.confusion["supported"]!["partly"], 1);
  assert.equal(score.notes.length, 0);
});

test("a sentence with a number the passage lacks is lowered from supported to partly by code, not by the model", async () => {
  const score = await scoreCitationGold(gold.filter((g) => g.id === "d06"), { model: model() });
  assert.equal(score.draft!.wrong.length, 0, "the model said supported; the gold label partly is what the number rule gives");
});

test("citing pairs are scored by the rule alone: exact, repeatable, and its misses are listed", async () => {
  const a = await scoreCitationGold(gold);
  const b = await scoreCitationGold(gold);
  assert.deepEqual(a, b);
  const c = a.citing!;
  assert.equal(c.by, "rule");
  assert.equal(c.pairs, 13);
  const get = (l: string) => c.classes.find((x) => x.label === l)!;
  assert.deepEqual([get("supports").support, get("supports").predicted, get("supports").correct], [4, 3, 3]);
  assert.deepEqual([get("contrasts").support, get("contrasts").predicted, get("contrasts").correct], [5, 4, 4]);
  assert.deepEqual([get("mentions").support, get("mentions").predicted, get("mentions").correct], [4, 6, 4]);
  assert.equal(get("supports").precision, 1);
  assert.equal(get("supports").recall, 0.75);
  assert.equal(get("mentions").precision, 4 / 6);
  assert.deepEqual(c.wrong.map((w) => w.id).sort(), ["c10", "c13"]);
  assert.match(c.wrong.find((w) => w.id === "c10")!.detail, /^R4/);
  // No model was given, so the draft pairs are said to be skipped rather than silently left out.
  assert.equal(a.draft, null);
  assert.match(a.notes[0]!, /20 draft pairs were not scored/);
});

test("the printed score shows precision and recall for every class, and the pairs that were wrong", async () => {
  const text = formatCitationScore(await scoreCitationGold(gold, { model: model() }));
  assert.match(text, /Draft check: 20 pairs, labelled by fake:gold-reader/);
  assert.match(text, /Citing statements: 13 pairs, labelled by rule/);
  assert.match(text, /supported\s+5\s+5\s+4\s+80%\s+80%/);
  assert.match(text, /mentions\s+4\s+6\s+4\s+67%\s+100%/);
  assert.match(text, /d13: gold not supported, given cannot check/);
});

test("a gold file with a bad line is refused with the line number", () => {
  assert.throws(() => parseCitationGold('{"id":"x","kind":"draft","sentence":"s","label":"supported"}\n'), /Line 1 .*not a valid pair/);
  assert.throws(() => parseCitationGold("not json\n"), /Line 1 of the gold file is not JSON/);
  const one = '{"id":"a","kind":"citing","sentence":"s","label":"mentions"}';
  assert.throws(() => parseCitationGold(`${one}\n${one}\n`), /used twice/);
});

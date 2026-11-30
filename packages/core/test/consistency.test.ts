import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../src/project.ts";
import { checkDraft, RULES } from "../src/check.ts";
import { consistencyFindings, longFormBefore, type Part } from "../src/consistency.ts";
import type { Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const p = loadProject(join(here, "..", "..", "..", "examples", "hybrid-retrieval"));

const run = (abstract: string, ...sections: [string, string][]) => {
  const parts: Part[] = [{ id: "abstract", heading: "Abstract", text: abstract }, ...sections.map(([heading, text]) => ({ id: heading.toLowerCase(), heading, text }))];
  return consistencyFindings(p, parts, "A paper");
};
const rules = (f: { rule: string }[]) => [...new Set(f.map((x) => x.rule))].sort();

test("an abstract number that appears nowhere else is reported", () => {
  const f = run("Recall reached 99.9% on all languages.", ["Results", "Recall@20 was {{main.bm25.recall_20}}%."]);
  assert.deepEqual(rules(f), ["URT301"]);
  assert.match(f[0]!.message, /99\.9/);
  assert.equal(run("Recall reached {{main.bm25.recall_20}}%.", ["Results", "Recall@20 was {{main.bm25.recall_20}}%."]).length, 0);
});

test("abstract and results must agree about significance and direction", () => {
  const a = "The difference was significant ({{main.bm25.recall_20}}).";
  assert.ok(rules(run(a, ["Results", "The difference was not significant ({{main.bm25.recall_20}})."])).includes("URT302"));
  assert.ok(rules(run("Latency increased to {{main.bm25.latency_ms}} ms.", ["Results", "Latency decreased to {{main.bm25.latency_ms}} ms."])).includes("URT302"));
  assert.equal(run("Latency was {{main.bm25.latency_ms}} ms.", ["Results", "Latency was {{main.bm25.latency_ms}} ms."]).length, 0);
});

test("a claim made only in the abstract is reported", () => {
  const f = run("Clinicians reported dramatically better satisfaction, adherence, wellbeing and retention throughout hospital rotations.", ["Results", "Recall@20 was {{main.bm25.recall_20}}%. The reranker added latency."]);
  assert.ok(rules(f).includes("URT303"));
});

test("the same quantity written two ways", () => {
  const f = run(
    "",
    ["Results", "The score was 71.4% for ours. We used 12,000 queries and p < .001."],
    ["Discussion", "A score of 71.40% was reached with 12000 queries, p < 0.05. That is 12 percent more."],
  );
  assert.ok(rules(f).includes("URT304"), "decimals");
  const style = f.filter((x) => x.rule === "URT305").map((x) => x.message).join(" ");
  assert.match(style, /leading zero/);
  assert.match(style, /Thousands separators/);
});

test("abbreviations: late, missing, repeated definitions and long forms", () => {
  const f = run(
    "We study reciprocal rank fusion (RRF) for retrieval.",
    ["Introduction", "We use RRF to merge lists. Reciprocal rank fusion (RRF) is simple. XLM is a baseline."],
    ["Methods", "We apply reciprocal rank fusion (RRF) again. Reciprocal rank fusion needs no training."],
  );
  const got = rules(f);
  assert.ok(got.includes("URT306"), "used before definition");
  assert.ok(got.includes("URT307"), "defined twice");
  assert.ok(got.includes("URT308"), "XLM never defined");
  assert.ok(got.includes("URT309"), "long form after definition");
  assert.ok(!f.some((x) => x.rule === "URT308" && x.message.includes("BM25")));
});

test("long forms are recognised from initials", () => {
  assert.equal(longFormBefore("This uses the job demands-resources", "JDR"), "job demands-resources");
  assert.equal(longFormBefore("We study large language models", "LLM"), "large language models");
  assert.equal(longFormBefore("see the earlier", "LLM"), null);
});

test("one form per term and one spelling", () => {
  const f = run(
    "",
    ["Introduction", "Fine-tuning helps. We analyse each dataset."],
    ["Methods", "Finetuning was done on the data set. Participants were recruited."],
    ["Results", "Participants improved. Two subjects left."],
  );
  const got = rules(f);
  assert.ok(got.includes("URT310"));
  assert.ok(got.includes("URT311"), "analyse in a US paper");
  assert.ok(got.includes("URT312"), "participants and subjects");
});

test("consistency findings appear in the normal check, and every rule is explained", () => {
  const d: Draft = { title: "t", abstract: "Recall reached 99.9%.", sections: [{ id: "results", heading: "Results", text: "Recall@20 was {{main.bm25.recall_20}}%." }], model: "test:none", generatedAt: "2026-11-28T00:00:00Z" };
  const flags = checkDraft(p, d);
  assert.ok(flags.some((f) => f.rule === "URT301"));
  for (const f of flags) assert.ok(RULES[f.rule]?.title, f.rule);
  for (let i = 301; i <= 312; i++) assert.ok(RULES[`URT${i}`]?.explain, `URT${i}`);
});

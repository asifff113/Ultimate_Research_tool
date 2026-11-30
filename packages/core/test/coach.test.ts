import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../src/project.ts";
import { checkDraft, claimSpecificity, attachSuggestion } from "../src/check.ts";
import { suggestFor, unquantifiedComparison, attachToSentence } from "../src/coach.ts";
import { renderRefs, findStrayNumbers } from "../src/refs.ts";
import type { Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const p = loadProject(join(here, "..", "..", "..", "examples", "hybrid-retrieval"));
const suggest = (s: string) => suggestFor(p, s, unquantifiedComparison(s)!);
const draftWith = (text: string, id = "results", heading = "Results"): Draft => ({ title: "t", abstract: "", sections: [{ id, heading, text }], model: "test:none", generatedAt: "2026-11-28T00:00:00Z" });

test("only comparisons without a number are picked up", () => {
  for (const s of ["Our method outperforms BM25.", "Latency is lower with the dense retriever.", "The hybrid system significantly improves Recall@20.", "BM25 is the fastest and has the lowest latency."]) assert.ok(unquantifiedComparison(s), s);
  for (const s of [
    "Recall@20 rose from {{main.bm25.recall_20}}% to a higher value.",
    "The hybrid system improves recall by 10.2 points.",
    "We aim to improve retrieval for low-resource languages.",
    "Reranking may reduce latency in future work.",
    "The difference between the two was not significant.",
    "We evaluate on three collections.",
  ])
    assert.equal(unquantifiedComparison(s), null, s);
  assert.equal(unquantifiedComparison("This improvement was larger for Swahili.", "Recall rose by 10 points."), null);
});

test("a comparison of two named rows gets both values as references", () => {
  const s = suggest("The BM25 baseline has lower latency than the dense retriever.");
  assert.ok(s.attach, s.question);
  assert.equal(s.refs.length, 2);
  assert.ok(s.refs[0]!.startsWith("main.bm25.latency"), s.refs.join(" "));
  // Whatever is attached is built from references only, and renders from the tables.
  assert.equal(findStrayNumbers(s.attach!, new Set()).length, 0);
  assert.deepEqual(renderRefs(s.attach!, p.cells).errors, []);
});

test("a claim the table contradicts is a question, not an attachment", () => {
  const s = suggest("Our method has lower Recall@20 than BM25.");
  assert.equal(s.attach, undefined);
  assert.match(s.question, /opposite/);
  assert.ok(s.refs.every((r) => p.cells.has(r)));
});

test("without a matching measure the coach asks and lists what the tables hold", () => {
  const s = suggest("The new interface is better for teachers.");
  assert.equal(s.attach, undefined);
  assert.match(s.question, /Which measure/);
  assert.match(s.question, /Recall@20/);
});

test("check reports the coach, and attaching puts references before the full stop", () => {
  const d = draftWith("Our method outperforms BM25 on Recall@20.");
  const flag = checkDraft(p, d).find((f) => f.rule === "URT110")!;
  assert.equal(flag.severity, "warning");
  assert.ok(flag.coach?.attach, flag.fix);
  const next = attachSuggestion(p, d, flag);
  assert.equal(next, d.sections[0]!.text);
  assert.match(next!, /BM25 on Recall@20 \(\{\{main\.[\w.]+recall_20\}\} vs\. \{\{main\.bm25\.recall_20\}\}\)\.$/);
  assert.equal(checkDraft(p, d).filter((f) => f.rule === "URT110").length, 0);
});

test("methods and related work are not coached", () => {
  const d = draftWith("Reranking reduces the candidate list.", "method", "Method");
  assert.equal(checkDraft(p, d).filter((f) => f.rule === "URT110").length, 0);
});

test("claims that compare without table values are listed before writing", () => {
  const list = claimSpecificity(p, {
    claims: [
      { id: "C1", type: "observation", text: "Our method outperforms BM25 on Recall@20.", cells: [], citations: [], strength: "direct" },
      { id: "C2", type: "observation", text: "Our method outperforms BM25.", cells: ["main.bm25.recall_20"], citations: [], strength: "direct" },
      { id: "C3", type: "background", text: "Dense retrievers are better on English.", cells: [], citations: [], strength: "supported" },
    ],
  });
  assert.deepEqual(list.map((x) => x.claim), ["C1"]);
  assert.ok(list[0]!.suggestion.refs.length > 0);
});

test("attaching keeps closing punctuation", () => {
  assert.equal(attachToSentence('It was "better".', " (x)"), 'It was "better" (x).');
  assert.equal(attachToSentence('They called it "better."', " (x)"), 'They called it "better (x)."');
  assert.equal(attachToSentence("No full stop", " (x)"), "No full stop (x)");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../src/project.ts";
import { checkDraft } from "../src/check.ts";
import { toMarkdown, toLatex, toDocx, paperHtml } from "../src/export.ts";
import { validateLedger, linkClaimText, type Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const p = loadProject(join(here, "..", "..", "..", "examples", "hybrid-retrieval"));

const draft: Draft = {
  title: p.config.title,
  abstract: "Hybrid retrieval reaches {{main.hybrid_reranker_ours.recall_20}}% Recall@20.",
  sections: [
    {
      id: "introduction",
      heading: "Introduction",
      text: "In recent years, retrieval has garnered significant attention [@karpukhin2020dpr].\n\nStudies have shown that BM25 is strong. Our method significantly improves recall. We provide the first controlled comparison.",
    },
    {
      id: "results",
      heading: "Results",
      text: "Recall@20 rose from {{main.bm25.recall_20}}% to {{main.hybrid_reranker_ours.recall_20}}% (+{{main.hybrid_reranker_ours.recall_20 - main.bm25.recall_20}} points) [@robertson2009bm25; @ghost2024]. The dense model reached 99.9% on a subset. We used 1,200 questions per language. This may potentially reflect lexical overlap.",
    },
  ],
  model: "test:none",
  generatedAt: "2026-11-28T00:00:00Z",
};

test("example project loads tables, cells and library", () => {
  assert.equal(p.tables.length, 3);
  assert.ok(p.cells.has("main.hybrid_reranker_ours.recall_20"));
  assert.ok(p.cells.has("per_language.swahili.ours"));
  assert.equal(p.bib.length, 5);
});

test("check flags what reviewers would notice, and nothing it should not", () => {
  const flags = checkDraft(p, draft);
  const rules = flags.map((f) => f.rule);
  assert.ok(rules.includes("URT004"), "unknown citation key");
  assert.ok(rules.includes("URT002"), "typed number 99.9%");
  assert.ok(!flags.some((f) => f.rule === "URT002" && f.message.includes("1,200")), "1,200 is in the notes, so it is allowed");
  assert.ok(rules.includes("URT101"), "vague 'significantly improves'");
  assert.ok(rules.includes("URT102"), "stacked hedge");
  assert.ok(rules.includes("URT104"), "generic opener");
  assert.ok(rules.includes("URT107"), "uncited 'studies have shown'");
  assert.ok(rules.includes("URT108"), "priority claim");
  assert.ok(!rules.includes("URT001"), "all references are valid");
});

test("markdown renders values and numbered citations", () => {
  const md = toMarkdown(p, draft);
  assert.match(md, /rose from 61\.2% to 71\.4% \(\+10\.2 points\) \[2\]/);
  assert.doesNotMatch(md, /ghost2024/);
  assert.match(md, /## References/);
  assert.match(md, /## AI Use Statement/);
});

test("latex escapes percent signs and uses \\cite", () => {
  const tex = toLatex(p, draft);
  assert.match(tex, /61\.2\\% to 71\.4\\%/);
  assert.match(tex, /~\\cite\{robertson2009bm25\}/);
  assert.match(tex, /\\bibliography\{refs\}/);
});

test("docx is produced", async () => {
  const buf = await toDocx(p, draft);
  assert.ok(buf.length > 4000);
  assert.equal(buf.subarray(0, 2).toString(), "PK");
});

test("html links every number to its source cell", () => {
  const html = paperHtml(p, draft);
  assert.match(html, /<span class="num" data-refs="main.bm25.recall_20" title="main › BM25 › Recall@20 = 61.2">61.2<\/span>/);
});

test("ledger validation reports unknown cells and missing citations", () => {
  const problems = validateLedger(p, {
    claims: [
      { id: "C1", type: "observation", text: "x", cells: ["main.nope.x"], citations: [], strength: "direct" },
      { id: "C2", type: "background", text: "y", cells: [], citations: [], strength: "supported" },
    ],
  });
  assert.equal(problems.length, 2);
});

test("typed values in claim text become references to the claim's own cells", () => {
  const text = linkClaimText(p, { id: "C1", type: "observation", text: "BM25 reaches 61.2 Recall@20, not 161.25.", cells: ["main.bm25.recall_20"], citations: [], strength: "direct" });
  assert.equal(text, "BM25 reaches {{main.bm25.recall_20}} Recall@20, not 161.25.");
});

test("outline repair fills empty sections, strips invented facts, and places unused claims", async () => {
  const { repairOutline } = await import("../src/writer.ts");
  const ledger = {
    claims: [
      { id: "C1", type: "background" as const, text: "b", cells: [], citations: [], strength: "supported" as const },
      { id: "C2", type: "method" as const, text: "m", cells: [], citations: [], strength: "direct" as const },
      { id: "C3", type: "observation" as const, text: "o1", cells: [], citations: [], strength: "direct" as const },
      { id: "C4", type: "observation" as const, text: "o2", cells: [], citations: [], strength: "direct" as const },
      { id: "C5", type: "interpretation" as const, text: "i", cells: [], citations: [], strength: "tentative" as const },
      { id: "C6", type: "contribution" as const, text: "c", cells: [], citations: [], strength: "direct" as const },
    ],
  };
  const raw = { sections: [{ id: "method", heading: "Method", paragraphs: [{ point: "Describe the setup. We used an A100 with 5 runs and lr 0.001.", claims: ["C2", "C99"] }] }] };
  const out = repairOutline(p, ledger, raw);
  assert.deepEqual(out.sections.map((s) => s.id), ["introduction", "related_work", "method", "experiments", "results", "discussion", "conclusion"]);
  const method = out.sections.find((s) => s.id === "method")!;
  assert.equal(method.paragraphs[0]!.point, "Describe the setup.");
  assert.deepEqual(method.paragraphs[0]!.claims, ["C2"]);
  assert.deepEqual(out.sections.find((s) => s.id === "results")!.paragraphs.flatMap((x) => x.claims), ["C3", "C4"]);
  assert.deepEqual(out.sections.find((s) => s.id === "discussion")!.paragraphs.flatMap((x) => x.claims), ["C5"]);
  assert.ok(out.sections.every((s) => s.paragraphs.length > 0));
});

test("leaked claim ids and repeated sentences are flagged", () => {
  const d: Draft = {
    ...draft,
    sections: [
      { id: "introduction", heading: "Introduction", text: "Dense retrievers trained on English data transfer poorly to low-resource languages in our setting [C19]." },
      { id: "related_work", heading: "Related Work", text: "Dense retrievers trained on English data transfer poorly to many low-resource languages in our setting." },
    ],
  };
  const rules = checkDraft(p, d).map((f) => f.rule);
  assert.ok(rules.includes("URT005"));
  assert.ok(rules.includes("URT109"));
});

test("a percent sign on a non-percentage value is flagged; comparison signs render cleanly", async () => {
  const { renderRefs } = await import("../src/refs.ts");
  const d: Draft = { ...draft, sections: [{ id: "results", heading: "Results", text: "Latency was {{main.bm25.latency_ms}}% of the budget, and accuracy {{main.bm25.accuracy}}%." }] };
  const flags = checkDraft(p, d).filter((f) => f.rule === "URT006");
  assert.equal(flags.length, 1, "latency is not a percentage; the accuracy column header has (%)");
  const cells = new Map([["t.r.p", { ref: "t.r.p", table: "t", row: "r", col: "p", raw: "< .001", value: null, decimals: 0 }]]);
  assert.equal(renderRefs("significant (p = {{t.r.p}}).", cells).text, "significant (p < .001).");
});

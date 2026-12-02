import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, type Project } from "../src/project.ts";
import { cellsOf, tableFromCsv } from "../src/tables.ts";
import type { ChatModel, ChatRequest } from "../src/llm.ts";
import { proseIssues, repeatedFrom } from "../src/style.ts";
import {
  addComparisonCells,
  alreadyWritten,
  claimsPreviewed,
  coverMethods,
  draftSection,
  keepEveryNote,
  keepLooseNumbers,
  mergeShortParagraphs,
  paragraphWords,
  repairOutline,
  styleRepairList,
  type Claim,
  type Ledger,
  type Outline,
} from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const p = loadProject(join(here, "..", "..", "..", "examples", "hybrid-retrieval"));
const claim = (id: string, type: Claim["type"], text: string, extra: Partial<Claim> = {}): Claim => ({ id, type, text, cells: [], citations: [], strength: "direct", ...extra });

// ---------- prose checks the writer repairs ----------

test("prose checks catch generated-sounding sentences", () => {
  const text = [
    "In recent years, retrieval has received growing attention. Hybrid retrieval reached the best recall.",
    "Previous research has established that lexical matching helps. This distinction is important for practitioners. The findings offer a more nuanced understanding of transfer. Taken together, these results matter.",
    "Autonomy serves as a primary mechanism for mitigating burnout in modern educational settings, and the model may potentially generalise.",
  ].join("\n\n");
  const problems = proseIssues(text, { sectionId: "discussion", start: true }).map((x) => x.problem).join("\n");
  assert.match(problems, /generic opener/);
  assert.match(problems, /without a citation/);
  assert.match(problems, /distinction is important/);
  assert.match(problems, /nuanced understanding/);
  assert.match(problems, /sum/, "paragraph-closing summary");
  assert.match(problems, /serves as a primary mechanism/);
  assert.match(problems, /modern educational settings/);
  assert.match(problems, /more than one hedge/);
});

test("prose checks leave plain research prose alone", () => {
  const text =
    "Hybrid retrieval reached {{main.hybrid_rrf.recall_20}}% Recall@20, against {{main.bm25.recall_20}}% for BM25 [@robertson2009bm25]. Removing BM25 cost more than removing the dense retriever. The reranker adds most of the latency.\n\nLexical matching may carry most of the signal when the dense model has not seen the language. Prior work has shown that dense retrievers transfer poorly [@thakur2021beir]. This suggests that the reranking stage transfers better than retrieval.";
  assert.deepEqual(proseIssues(text, { sectionId: "discussion", start: true }), []);
});

test("a sentence that repeats an earlier section is found, a new one is not", () => {
  // From a real local-model draft: the Introduction and the Results opened with the same sentence.
  const intro = { heading: "Introduction", text: "Hybrid arrangements resulted in the lowest emotional exhaustion scores at {{w.hybrid.ee}} points compared to other work models. Autonomy mediated part of the effect." };
  const results = "Hybrid arrangements resulted in the lowest emotional exhaustion scores at {{w.hybrid.ee}} points. The difference from on-site work was significant (d = {{c.hybrid.d}}).";
  const found = repeatedFrom(results, [intro]);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.heading, "Introduction");
  assert.match(styleRepairList(results, { sectionId: "results", start: true, before: [intro] }), /repeats Introduction/);
});

// ---------- ledger: nothing in the notes is lost ----------

const notes = `we wanted to know whether working partly from home changes burnout in teachers in their first five years. most work on remote work and burnout is about office workers. teachers barely studied.

we think the benefit comes from control over planning time, not from less time at school. remote teachers had fewest hours but not the lowest burnout, which fits that.

contribution: first look at hybrid arrangements for teachers specifically (as far as we know), and evidence for autonomy as the mechanism.`;

test("note sentences no claim covers are attached to the right claim", () => {
  const claims = keepEveryNote(notes, [
    claim("C1", "background", "Most work on remote work and burnout is based on the job demands-resources model."),
    claim("C2", "background", "Teachers are barely studied in the context of remote work and burnout."),
    claim("C3", "interpretation", "The benefit of hybrid work is thought to come from control over planning time, rather than less time at school.", { strength: "tentative" }),
    claim("C4", "observation", "Hybrid teachers had the lowest emotional exhaustion scores."),
    claim("C5", "contribution", "This is the first look at hybrid arrangements for teachers specifically, and evidence for autonomy as the mechanism."),
  ]);
  const src = (id: string) => claims.find((c) => c.id === id)!.source ?? "";
  assert.match(src("C1"), /office workers/, "a detail the claim dropped");
  assert.match(src("C5"), /first five years/, "the aim of the study goes with the contribution");
  assert.match(src("C3"), /fewest hours/, "a sentence that points back goes with the one before it");
  assert.doesNotMatch(src("C4"), /fewest hours/);
  assert.match(src("C5"), /as far as we know/, "a hedge the claim dropped");
});

test("a comparing observation gets the values it compares against", () => {
  const cells = new Map(cellsOf(tableFromCsv("w", "w.csv", "Arrangement,Exhaustion,Hours\nOn-site,27.4,51.2\nHybrid,22.1,48.6\nRemote,25.9,46.3\n")).map((c) => [c.ref, c]));
  const q = { cells } as unknown as Project;
  const [lowest, plain, mixed] = addComparisonCells(q, [
    claim("C1", "observation", "Hybrid teachers had the lowest exhaustion.", { cells: ["w.hybrid.exhaustion"] }),
    claim("C2", "observation", "Hybrid teachers reported their exhaustion.", { cells: ["w.hybrid.exhaustion"] }),
    claim("C3", "observation", "Hybrid teachers had lower exhaustion and fewer hours.", { cells: ["w.hybrid.exhaustion", "w.hybrid.hours"] }),
  ]);
  assert.deepEqual(lowest!.cells.sort(), ["w.hybrid.exhaustion", "w.on_site.exhaustion", "w.remote.exhaustion"]);
  assert.deepEqual(plain!.cells, ["w.hybrid.exhaustion"], "no comparison, nothing added");
  assert.equal(mixed!.cells.length, 2, "cells from two columns are left as they are");
});

test("a design number in no table reaches the methods; a citation year does not", () => {
  const notes = "Recall@20 is our metric.\n\n1,200 test questions per language, 3,600 in total.\n\nMost work is about office workers (Bakker & Demerouti 2017).";
  const claims = coverMethods(notes, [claim("C1", "method", "We evaluated three systems on three languages."), claim("C2", "background", "Most work uses the JD-R model.")], ["61.2", "71.4"]);
  assert.ok(claims.some((c) => c.type === "method" && /1,200 test questions/.test(`${c.text} ${c.source ?? ""}`)));
  assert.ok(!claims.some((c) => c.type === "method" && /office workers/.test(`${c.text} ${c.source ?? ""}`)));
});

test("the paper's own claims lose a [citation needed]; claims about others' work keep it", async () => {
  const { dropOwnCitationNeeded } = await import("../src/writer.ts");
  const text = "As far as we know, this study provides the first examination of hybrid work [citation needed]. Prior studies found the opposite [citation needed].\n\nWe surveyed 412 teachers [citation needed].";
  assert.equal(dropOwnCitationNeeded(text), "As far as we know, this study provides the first examination of hybrid work. Prior studies found the opposite [citation needed].\n\nWe surveyed 412 teachers.");
});

test("a citation year is not a result number", () => {
  const claims = keepLooseNumbers(
    "most work on remote work is about office workers (Bakker & Demerouti 2017).",
    [claim("C1", "observation", "The difference between mostly remote and on-site workers was not significant.")],
    ["27.4"],
  );
  assert.equal(claims[0]!.source, undefined);
});

test("the introduction previews one result, not all of them", () => {
  const q = {
    genre: {
      sections: [
        { id: "introduction", heading: "Introduction", takes: ["background", "contribution"], excludes: [] },
        { id: "methods", heading: "Methods", takes: ["method"], excludes: [] },
        { id: "results", heading: "Results", takes: ["observation"], excludes: [] },
      ],
    },
  } as unknown as Project;
  const ledger: Ledger = { claims: [claim("C1", "background", "Known."), claim("C2", "method", "Survey."), claim("C3", "observation", "Lowest."), claim("C4", "observation", "Significant."), claim("C5", "observation", "Not significant.")] };
  const raw: Outline = {
    sections: [
      { id: "introduction", heading: "Introduction", paragraphs: [{ point: "Gap", claims: ["C1"] }, { point: "Summarise the study", claims: ["C2", "C3", "C4", "C5"] }] },
      { id: "methods", heading: "Methods", paragraphs: [{ point: "Survey", claims: ["C2"] }] },
      { id: "results", heading: "Results", paragraphs: [{ point: "Report", claims: ["C3", "C4", "C5"] }] },
    ],
  };
  const out = repairOutline(q, ledger, raw);
  assert.deepEqual(out.sections[0]!.paragraphs.map((x) => x.claims), [["C1"], ["C2", "C3"]]);
  assert.deepEqual(out.sections[2]!.paragraphs[0]!.claims, ["C3", "C4", "C5"], "Results still reports every result");
});

// ---------- planning the prose ----------

test("the introduction only previews a result that Results reports", () => {
  const q = { genre: { sections: [{ id: "introduction", takes: ["background", "contribution"] }, { id: "results", takes: ["observation"] }] } } as unknown as Project;
  const ledger: Ledger = { claims: [claim("C1", "background", "Known."), claim("C2", "observation", "Hybrid lowest.")] };
  const outline: Outline = {
    sections: [
      { id: "introduction", heading: "Introduction", paragraphs: [{ point: "Gap", claims: ["C1"] }, { point: "Preview", claims: ["C2"] }] },
      { id: "results", heading: "Results", paragraphs: [{ point: "Report", claims: ["C2"] }] },
    ],
  };
  assert.deepEqual([...claimsPreviewed(q, ledger, outline, "introduction")], [["C2", "Results"]]);
  assert.equal(claimsPreviewed(q, ledger, outline, "results").size, 0);
});

test("a paragraph's length follows what its claims have to say", () => {
  const spec = { id: "discussion", heading: "Discussion", purpose: "", words: 900, takes: [], excludes: [] };
  assert.equal(paragraphWords(spec, 3, [claim("C1", "interpretation", "One idea.")]), 110);
  assert.equal(paragraphWords(spec, 3, [claim("C1", "limitation", "a."), claim("C2", "limitation", "b.")]), 160);
  assert.equal(paragraphWords(spec, 3, [claim("C1", "limitation", "a."), claim("C2", "limitation", "b."), claim("C3", "limitation", "c.", { source: "One sentence here. And another one here." })]), 300, "the section's share caps it");
  assert.equal(paragraphWords(spec, 9, Array.from({ length: 9 }, (_, i) => claim(`C${i}`, "limitation", "x"))), 100, "never more than the section's share");
  // A result is stated, not explained: "Autonomy mediated 41% of the effect" is not a 110-word paragraph.
  assert.equal(paragraphWords(spec, 3, [claim("C1", "observation", "Autonomy mediated 41%.", { cells: ["m.a.pct"] })]), 40);
  assert.equal(paragraphWords(spec, 3, [claim("C1", "method", "A survey.", { source: "survey of 412 teachers in 38 schools." })]), 60);
});

test("a garbled citation key resolves to the library key it was meant to be", async () => {
  const { resolveCitationKey: resolveKey, sanitizeCitations } = await import("../src/refs.ts");
  const known = new Set(["bakker2017demandsresources", "smith2020a", "smith2020b", "lee2019"]);
  assert.equal(resolveKey("bakker2017demercources", known), "bakker2017demandsresources");
  assert.equal(resolveKey("smith2020", known), undefined, "two keys fit equally: not guessed");
  assert.equal(resolveKey("smith2020b2", known), "smith2020b");
  assert.equal(resolveKey("jones2020", known), undefined);
  assert.equal(sanitizeCitations("Known [@bakker2017demursources; @lee2019].", known).text, "Known [@bakker2017demandsresources; @lee2019].");
});

test("one-sentence paragraphs are merged", () => {
  const text = "A survey was run with 412 teachers.\n\nThree groups were compared: on-site, hybrid and remote, each defined by how many days a week teachers planned lessons from home.\n\nBurnout was measured with the MBI.";
  const out = mergeShortParagraphs(text).split("\n\n");
  assert.equal(out.length, 1);
  assert.match(out[0]!, /^A survey.*MBI\.$/);
  assert.equal(mergeShortParagraphs("x ".repeat(40).trim() + "\n\n" + "y ".repeat(40).trim()).split("\n\n").length, 2);
});

test("earlier sentences about the same values are shown to the writer", () => {
  const before = [{ heading: "Introduction", text: "Our hybrid reached {{main.hybrid_reranker_ours.recall_20}}% Recall@20. Retrieval matters." }];
  const shown = alreadyWritten(before, [claim("C1", "observation", "Best recall.", { cells: ["main.hybrid_reranker_ours.recall_20"] })]);
  assert.match(shown, /Introduction: "Our hybrid reached/);
  assert.doesNotMatch(shown, /Retrieval matters/);
});

// ---------- the repair pass ----------

const ledger: Ledger = { claims: [claim("C1", "observation", "The hybrid with a reranker has the best Recall@20.", { cells: ["main.hybrid_reranker_ours.recall_20"], citations: ["robertson2009bm25"] })] };
const section = p.genre.sections.find((s) => s.takes.includes("observation")) ?? p.genre.sections[0]!;
const outline: Outline = { sections: [{ id: section.id, heading: section.heading, paragraphs: [{ point: "Report the main result.", claims: ["C1"] }] }] };
const scripted = (draftUnit: "section" | "paragraph", ...replies: string[]) => {
  const asked: ChatRequest[] = [];
  const model: ChatModel = { provider: "fake", model: "fake", remote: false, draftUnit, complete: async (r) => (asked.push(r), replies.shift() ?? "") };
  return { model, asked };
};

test("style problems are sent back to the model and the clean version is kept", async () => {
  for (const unit of ["section", "paragraph"] as const) {
    const { model, asked } = scripted(
      unit,
      "The hybrid with a reranker reached {{main.hybrid_reranker_ours.recall_20}}% Recall@20 [@robertson2009bm25]. This finding offers a deeper understanding of retrieval.",
      "The hybrid with a reranker reached {{main.hybrid_reranker_ours.recall_20}}% Recall@20 [@robertson2009bm25], the highest of the four systems.",
    );
    const out = await draftSection(p, ledger, outline, section.id, model);
    assert.equal(asked.length, 2, `${unit}: one repair request`);
    assert.match(asked[1]!.user, /deeper understanding/);
    assert.match(asked[1]!.user, /Change only what the list names/);
    assert.match(out.text, /highest of the four systems/);
  }
});

test("a repair that loses a citation is thrown away", async () => {
  const first = "The hybrid with a reranker reached {{main.hybrid_reranker_ours.recall_20}}% Recall@20 [@robertson2009bm25]. This finding offers a deeper understanding of retrieval.";
  const { model } = scripted("section", first, "The hybrid with a reranker reached {{main.hybrid_reranker_ours.recall_20}}% Recall@20, the highest of all four systems we compared.");
  const out = await draftSection(p, ledger, outline, section.id, model);
  assert.match(out.text, /\[@robertson2009bm25\]/);
});

test("a section that repeats an earlier one is asked to say it differently", async () => {
  const before = [{ heading: "Introduction", text: "The hybrid with a reranker reached the best Recall@20 of all systems at {{main.hybrid_reranker_ours.recall_20}}% in our experiments." }];
  const { model, asked } = scripted(
    "section",
    "The hybrid with a reranker reached the best Recall@20 of all systems at {{main.hybrid_reranker_ours.recall_20}}% in our experiments [@robertson2009bm25].",
    "Recall@20 was {{main.hybrid_reranker_ours.recall_20}}% for the reranked hybrid [@robertson2009bm25].",
  );
  await draftSection(p, ledger, outline, section.id, model, before);
  assert.match(asked[0]!.user, /Already written in earlier sections/);
  assert.match(asked[1]!.user, /repeats Introduction/);
});

test("a clean first draft needs no second request", async () => {
  const { model, asked } = scripted("section", "The hybrid with a reranker reached {{main.hybrid_reranker_ours.recall_20}}% Recall@20 [@robertson2009bm25].");
  await draftSection(p, ledger, outline, section.id, model);
  assert.equal(asked.length, 1);
});

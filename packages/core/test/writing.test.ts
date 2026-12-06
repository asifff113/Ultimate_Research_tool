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
  cleanProse,
  coverMethods,
  coverUnclaimed,
  draftSection,
  keepEveryNote,
  keepLooseNumbers,
  keepTableNumbers,
  mergeShortParagraphs,
  paragraphWords,
  repairOutline,
  restoreOperators,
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

test("a method restated as its purpose, a result restated as its own proof, and a back-reference are caught", () => {
  // Three kinds of filler from real local-model drafts of the teacher-burnout paper.
  const text = [
    "This sample was gathered from multiple schools to assess burnout across work arrangements. Teachers completed the scale in the autumn.",
    "Hybrid teachers scored lowest on emotional exhaustion ({{c.hybrid.ee}} points). This statistical significance confirms the observed lower levels of exhaustion. As previously noted, hybrid work gave teachers control over planning time.",
  ].join("\n\n");
  const problems = proseIssues(text, { sectionId: "results", start: false }).map((x) => x.problem);
  assert.equal(problems.length, 3);
  assert.match(problems[0]!, /what the method was for/);
  assert.match(problems[1]!, /its own proof/);
  assert.match(problems[2]!, /point back at the text/);
  assert.equal(proseIssues("While earlier sections established this link, these findings address teachers in their first five years.", { sectionId: "discussion", start: false }).length, 1);
  for (const s of ["These participants were recruited from diverse school settings to assess the impact of remote work on burnout.", "The survey gathered data on weekly hours worked on a scale of 1-7 to further characterize the working conditions of these teachers."]) {
    assert.equal(proseIssues(s, { sectionId: "methods", start: false }).length, 1, s);
  }
  for (const s of ["As mentioned earlier, the scale has two parts.", "As noted above, results are in Table 1.", "As already stated, hybrid work helped.", "As noted in the introduction, BM25 is a strong baseline."]) {
    assert.equal(proseIssues(s, { sectionId: "results", start: false }).length, 1, s);
  }
});

test("Results sentences that restate the result before them are caught, and only in Results", () => {
  const text = "The difference between hybrid and on-site teachers was significant (d = {{c.hybrid.d}}). This result indicates that the work arrangement influenced exhaustion. This mediation indicates that autonomy explains part of the effect.";
  assert.equal(proseIssues(text, { sectionId: "results", start: false }).length, 2);
  assert.equal(proseIssues(text, { sectionId: "discussion", start: false }).length, 0, "in the Discussion this is how an interpretation starts");
  assert.equal(proseIssues("Hybrid teachers scored lowest. This result indicates that", { sectionId: "results", start: false }).length, 1);
  assert.equal(proseIssues("This result indicates that planning control matters. Hybrid teachers scored lowest.", { sectionId: "results", start: false }).length, 0, "a paragraph's first sentence restates nothing");
  assert.equal(proseIssues("While the results section established these scores, autonomy may explain them.", { sectionId: "discussion", start: false }).length, 1);
});

test("two sentences joined by a removed claim id are separated again", () => {
  assert.equal(cleanProse("Remote teachers worked fewer hours. [C5]Because they planned at home, exhaustion fell (C6)."), "Remote teachers worked fewer hours.Because they planned at home, exhaustion fell.".replace(".Because", ". Because"));
  assert.equal(cleanProse("It was measured with the MBI [C2]. Next we e.g. Smith"), "It was measured with the MBI. Next we e.g. Smith");
});

test("citations written with commas or in parentheses become [@a; @b]", () => {
  assert.equal(cleanProse("BM25 is a strong baseline [@robertson2009bm25, @thakur2021beir]. RRF fuses rankings (@cormack2009rrf). Plain [@a; @b] and [see Table 1] and (n = 5) stay."), "BM25 is a strong baseline [@robertson2009bm25; @thakur2021beir]. RRF fuses rankings [@cormack2009rrf]. Plain [@a; @b] and [see Table 1] and (n = 5) stay.");
});

test("earlier-section sentences are shown only to avoid repeats, not as a source of facts", () => {
  const shown = alreadyWritten([{ heading: "Introduction", text: "BM25 is a strong baseline when training data is scarce [@robertson2009bm25]." }], [claim("C1", "method", "We compare BM25 with a dense retriever.", { citations: ["robertson2009bm25"] })]);
  assert.match(shown, /only to avoid repeats/);
});

test("a comparison sign the notes state is not changed by the model", () => {
  // From a real draft: the notes say "p < .001", the table holds ".001", the model wrote "p = {{ref}}".
  const cells = new Map(cellsOf(tableFromCsv("c", "c.csv", "Pair,d,p\nHybrid vs on-site,0.48,.001\nRemote vs on-site,,.21\n")).map((x) => [x.ref, x]));
  const q = { cells, notes: "difference hybrid vs on-site significant, d = 0.48, p < .001. remote vs on-site not significant (p = .21)." } as unknown as Project;
  assert.equal(restoreOperators(q, "It was significant (d = {{c.hybrid_vs_on_site.d}}, p = {{c.hybrid_vs_on_site.p}}), unlike remote (p = {{c.remote_vs_on_site.p}})."), "It was significant (d = {{c.hybrid_vs_on_site.d}}, p < {{c.hybrid_vs_on_site.p}}), unlike remote (p = {{c.remote_vs_on_site.p}}).");
  assert.equal(restoreOperators(q, "A cell the notes never mention (p = {{c.remote_vs_on_site.d}}) stays."), "A cell the notes never mention (p = {{c.remote_vs_on_site.d}}) stays.");
});

test("advice the notes never give is found; advice they do give is left", () => {
  const text = "Hybrid teachers had the lowest exhaustion. Consequently, organizational policies focusing on planning flexibility may be more effective for retention. We recommend that schools offer hybrid days.";
  const found = proseIssues(text, { sectionId: "discussion", start: false, notes: "hybrid lowest exhaustion. we think the benefit comes from planning control." });
  assert.equal(found.length, 2);
  assert.match(found[0]!.problem, /never give/);
  assert.equal(proseIssues(text, { sectionId: "discussion", start: false, notes: "hybrid lowest exhaustion. policy: schools should offer hybrid days; we recommend 2 days." }).length, 0, "the notes themselves give the advice");
  assert.equal(proseIssues(text, { sectionId: "discussion", start: false }).length, 0, "without notes there is nothing to hold it to");
});

test("flourishes, signed percents and method details the notes never give are found in a hosted-model draft", () => {
  // From real hosted-model drafts (section mode) of the two example projects.
  const notes = "survey of 412 teachers, spring term. burnout measured with the Maslach Burnout Inventory. self-selection into hybrid roles.";
  const text = "Exhaustion was {{pct(w.hybrid.ee, w.on_site.ee)}}% different in the hybrid group. All three measures came from the same survey and were self-reported. That constraint is the point. The reason is simple. Responses were anonymous.";
  const found = proseIssues(text, { sectionId: "conclusion", start: false, notes }).map((x) => x.problem);
  assert.equal(found.filter((x) => /signed percent/.test(x)).length, 1);
  assert.equal(found.filter((x) => /flourish/.test(x)).length, 2);
  assert.ok(found.some((x) => /"self-reported"/.test(x)), "self-selection in the notes does not excuse self-reported");
  assert.ok(found.some((x) => /"anonymous"/.test(x)));
  const future = "Autonomy is a candidate mechanism, and later work on teacher burnout can test it directly.";
  assert.equal(proseIssues(future, { sectionId: "conclusion", start: false, notes }).length, 1, "future work the notes never name");
  assert.equal(proseIssues(future, { sectionId: "conclusion", start: false, notes: `${notes} future work: test autonomy directly` }).length, 0);
  // The notes themselves give them, or a plain statement uses the word differently.
  assert.equal(proseIssues("The measures were self-reported. Responses were anonymous.", { sectionId: "methods", start: false, notes: "everything was self-reported; responses anonymous" }).length, 0);
  assert.equal(proseIssues("The hybrid group was 5.3 points lower. Exhaustion was {{pct(w.hybrid.ee, w.on_site.ee)}}% lower.", { sectionId: "results", start: false, notes }).length, 0);
});

test("paraphrased background repeated in a later section is found at the lower threshold", () => {
  const intro = { heading: "Introduction", text: "Few studies check whether a simple hybrid of lexical and dense retrieval closes the gap for low-resource languages without in-language training data." };
  const rw = "Combining lexical and dense rankings has not been checked for low-resource languages with no in-language training data, which leaves open whether a simple hybrid closes the gap there.";
  assert.equal(repeatedFrom(rw, [intro]).length, 1);
  assert.equal(repeatedFrom("Dense retrievers transfer poorly to languages they were not trained on, and BM25 needs no training data at all.", [intro]).length, 0);
});

test("method, result and cross-reference wording that says something is left alone", () => {
  const text = [
    "The sample was gathered from 14 schools in two districts. The scale was used to measure emotional exhaustion, with items rated from 0 to 6. This design allows no causal claim.",
    "The mediation model, as previously described [@preacher2008], was fitted with 5000 resamples. This difference supports the hypothesis that planning control matters. These results confirm earlier work [@maslach2016]. As shown in Table 2, hybrid teachers had the lowest scores. As previously described [@preacher2008], items were reverse-scored.",
  ].join("\n\n");
  assert.deepEqual(proseIssues(text, { sectionId: "results", start: false }), []);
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

test("a model that leaves out a whole kind of claim does not leave a section empty", () => {
  // A real local-model ledger: methods and results only, so the Discussion and Conclusion came out empty.
  const full = `${notes}\n\nlimitations: cross-sectional so no causal claim. self-selection into hybrid roles. one country.`;
  const got = coverUnclaimed(full, [
    claim("C1", "background", "Most work on remote work and burnout is based on the job demands-resources model."),
    claim("C2", "method", "The study surveyed 412 teachers."),
    claim("C3", "observation", "Hybrid teachers had the lowest emotional exhaustion."),
  ]);
  const of = (t: Claim["type"]) => got.filter((c) => c.type === t);
  assert.equal(of("interpretation").length, 1);
  assert.match(of("interpretation")[0]!.text, /^The benefit comes from control over planning time/);
  assert.equal(of("interpretation")[0]!.strength, "tentative");
  assert.equal(of("limitation").length, 3);
  assert.deepEqual(of("limitation").map((c) => c.text), ["Cross-sectional so no causal claim.", "Self-selection into hybrid roles.", "One country."]);
  assert.equal(of("contribution").length, 1);
  assert.match(of("contribution")[0]!.source!, /as far as we know/, "the researcher's hedge is kept");
  assert.equal(of("contribution")[0]!.strength, "tentative");
  assert.deepEqual(got.map((c) => c.id), got.map((_, i) => `C${i + 1}`));
  assert.deepEqual(got.map((c) => c.type), ["background", "method", "observation", "interpretation", "limitation", "limitation", "limitation", "contribution"]);
  // A model that kept them says nothing is added.
  const kept = [...got];
  assert.equal(coverUnclaimed(full, kept).length, kept.length);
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

test("a result number the notes give that sits in a table no claim uses gets a claim", () => {
  // From a real draft: "autonomy mediated about 41% of the hybrid effect" reached only the abstract.
  const cells = new Map(
    [
      ...cellsOf(tableFromCsv("mediation_analysis", "m.csv", "Mechanism,Percentage of Effect Explained\nAutonomy Mediation,41%\n")),
      ...cellsOf(tableFromCsv("workload", "w.csv", "Arrangement,n,Exhaustion\nOn-site,201,27.4\nHybrid,143,22.1\n")),
    ].map((c) => [c.ref, c]),
  );
  const q = {
    cells,
    notes:
      "survey of 201 teachers, spring term.\n\nhybrid lowest exhaustion. autonomy partly explains it - autonomy mediated about 41% of the hybrid effect.\n\nwe think the benefit comes from planning control. the study ran in the spring of 2024.",
  } as unknown as Project;
  const base = [claim("C1", "method", "The study surveyed 201 teachers."), claim("C2", "observation", "Hybrid teachers had the lowest exhaustion.", { cells: ["workload.hybrid.exhaustion"] })];
  const out = keepTableNumbers(q, base);
  const added = out.find((c) => c.cells.includes("mediation_analysis.autonomy_mediation.percentage_of_effect_explained"));
  assert.ok(added, "the mediation cell is used");
  assert.equal(added!.type, "observation");
  assert.equal(added!.text, "Autonomy mediated about 41% of the hybrid effect.");
  assert.match(added!.source ?? "", /autonomy partly explains it/);
  assert.deepEqual(out.map((c) => c.id), ["C1", "C2", "C3"]);
  assert.equal(out.length, 3, "the 201 typed in a method claim and the year 2024 add nothing");
  // An observation about the same thing takes the cell instead of a new claim.
  const withClaim = keepTableNumbers(q, [...base, claim("C3", "observation", "Autonomy explained part of the hybrid effect on exhaustion.")]);
  assert.equal(withClaim.length, 3);
  assert.ok(withClaim[2]!.cells.includes("mediation_analysis.autonomy_mediation.percentage_of_effect_explained"));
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

test("a Discussion the model left empty is filled before Results is trimmed, so Results does not argue the Discussion too", () => {
  // From a real local-model outline: interpretation and limitation claims sat in Results, the Discussion was empty,
  // and the Discussion was then filled with the same claims.
  const q = {
    genre: {
      sections: [
        { id: "results", heading: "Results", takes: ["observation"], excludes: [] },
        { id: "discussion", heading: "Discussion", takes: ["interpretation", "limitation"], excludes: [] },
      ],
    },
  } as unknown as Project;
  const ledger: Ledger = { claims: [claim("C1", "observation", "Lowest."), claim("C2", "interpretation", "Lexical matching carries the signal."), claim("C3", "interpretation", "Transfer works at reranking."), claim("C4", "limitation", "Three languages."), claim("C5", "limitation", "Translated questions.")] };
  const raw: Outline = {
    sections: [
      { id: "results", heading: "Results", paragraphs: [{ point: "Report", claims: ["C1"] }, { point: "Explain", claims: ["C2", "C3"] }, { point: "Limits", claims: ["C4", "C5"] }] },
      { id: "discussion", heading: "Discussion", paragraphs: [] },
    ],
  };
  const out = repairOutline(q, ledger, raw);
  const ids = (s: number) => out.sections[s]!.paragraphs.flatMap((x) => x.claims);
  assert.deepEqual(ids(1).sort(), ["C2", "C3", "C4", "C5"], "the Discussion holds the interpretation and limitations");
  assert.ok(ids(0).filter((id) => id !== "C1").length <= 2, "Results keeps at most one preview of each");
});

test("a result the outline put in the Introduction and Discussion but not in Results is added to Results", () => {
  // From a real local-model outline: the mediation result was previewed and discussed, and never reported.
  const q = {
    genre: {
      sections: [
        { id: "introduction", heading: "Introduction", takes: ["background", "contribution"], excludes: [] },
        { id: "results", heading: "Results", takes: ["observation"], excludes: [] },
        { id: "discussion", heading: "Discussion", takes: ["interpretation", "limitation"], excludes: [] },
      ],
    },
  } as unknown as Project;
  const ledger: Ledger = { claims: [claim("C1", "background", "Known."), claim("C2", "observation", "Lowest."), claim("C3", "observation", "Autonomy mediated 41%."), claim("C4", "interpretation", "Planning control.")] };
  const raw: Outline = {
    sections: [
      { id: "introduction", heading: "Introduction", paragraphs: [{ point: "Gap", claims: ["C1"] }, { point: "Preview", claims: ["C3"] }] },
      { id: "results", heading: "Results", paragraphs: [{ point: "Report", claims: ["C2"] }] },
      { id: "discussion", heading: "Discussion", paragraphs: [{ point: "Interpret", claims: ["C3", "C4"] }] },
    ],
  };
  const out = repairOutline(q, ledger, raw);
  assert.deepEqual(out.sections[1]!.paragraphs.flatMap((x) => x.claims).sort(), ["C2", "C3"]);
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
  // Background and contribution are stated, not argued: two background claims are not a 160-word paragraph.
  assert.equal(paragraphWords(spec, 3, [claim("C1", "background", "Most work is on office workers."), claim("C2", "background", "Teachers are barely studied.")]), 110);
  assert.equal(paragraphWords(spec, 3, [claim("C1", "contribution", "A first look.", { source: "first look at teachers (as far as we know). and evidence for autonomy." })]), 150);
  assert.equal(paragraphWords(spec, 3, [claim("C1", "background", "Known."), claim("C2", "interpretation", "It means this.")]), 150, "mixed paragraphs keep the base for explaining");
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

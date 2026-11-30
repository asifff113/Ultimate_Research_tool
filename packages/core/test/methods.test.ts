import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { splitPaste, extractResultTables } from "../src/importer.ts";
import { coverMethods, keepLooseNumbers, noteSentences, settleRefs, type Claim } from "../src/writer.ts";
import { sampleSizeMismatches, dropBadSampleSizes, numbersIn, findStrayNumbers, statisticMismatches, significanceConflicts, mixedMeasureMath, unnamedGroupSizes, renderRefs, linkTypedCitations, typedCitations } from "../src/refs.ts";
import { parseBib } from "../src/bib.ts";
import type { Project } from "../src/project.ts";
import { cellsOf, parseNumber, tableFromCsv } from "../src/tables.ts";
import type { ChatModel } from "../src/llm.ts";

const here = dirname(fileURLToPath(import.meta.url));
const sample = readFileSync(join(here, "..", "..", "..", "examples", "paste-notes-sample.md"), "utf8");
const notes = splitPaste(sample).rest;

const fake = (reply: unknown): ChatModel => ({ provider: "fake", model: "fake", remote: false, complete: async () => JSON.stringify(reply) });

test("study design details are not turned into result tables", async () => {
  // What a local model actually returned for the sample: design details dressed up as a table.
  const model = fake({
    tables: [
      {
        name: "study_parameters",
        caption: "Demographics and measurement scales for the study.",
        rowHeader: "Metric",
        columns: ["Sample Size", "Number of Schools"],
        rows: [
          { label: "Participants", values: ["412", ""] },
          { label: "Schools", values: ["38", ""] },
          { label: "Maslach Burnout Inventory (emotional exhaustion)", values: ["0-54", ""] },
          { label: "Perceived Autonomy", values: ["1-7", ""] },
        ],
      },
      { name: "comparisons", caption: "Group differences.", rowHeader: "Comparison", columns: ["d", "p"], rows: [{ label: "Hybrid vs on-site", values: ["0.48", "< .001"] }] },
    ],
  });
  const text = `${notes}\np < .001`;
  const { tables, design } = await extractResultTables(text, model);
  // The p-value the model left out comes back from the text itself.
  assert.deepEqual(tables.map((t) => t.name), ["comparisons", "reported_statistics"]);
  assert.deepEqual(tables[1]!.rows, [["Statement", "p"], ["remote vs on-site not significant", ".21"]]);
  assert.equal(design, 4);
});

test("an effect size filed as a p-value is corrected from the text", async () => {
  // Also from a real run: Cohen's d ended up in a p-value column, and the paper said "not significant (p = 0.48)".
  const model = fake({
    tables: [{ name: "burnout_comparison", caption: "Comparison", rowHeader: "Work Arrangement", columns: ["p-value"], rows: [{ label: "Hybrid", values: ["0.48"] }, { label: "Remote vs. On-site", values: [".21"] }] }],
  });
  const { tables, mislabelled } = await extractResultTables(notes, model);
  assert.equal(mislabelled, 1);
  assert.deepEqual(tables[0]!.rows, [["Work Arrangement", "p-value"], ["Remote vs. On-site", ".21"]]);
  const stats = tables.at(-1)!;
  assert.deepEqual(stats.rows, [["Statement", "d", "p"], ["difference hybrid vs on-site significant", "0.48", "< .001"]]);
});

test("a comparison sign the model dropped is put back", async () => {
  const model = fake({ tables: [{ name: "tests", caption: "Tests", rowHeader: "Test", columns: ["p"], rows: [{ label: "hybrid vs on-site", values: [".001"] }] }] });
  const { tables } = await extractResultTables("The difference was significant, p < .001.", model);
  assert.deepEqual(tables.map((t) => t.rows), [[["Test", "p"], ["hybrid vs on-site", "< .001"]]]);
});

test("wrong statistic names, contradicted significance and mixed arithmetic are caught", () => {
  const table = tableFromCsv("w", "w.csv", "Arrangement,Emotional exhaustion,Weekly hours,Cohen's d,p-value\nHybrid,22.1,48.6,0.48,< .001\nRemote,25.9,46.3,0.10,.21\n");
  const cells = new Map(cellsOf(table).map((c) => [c.ref, c]));
  assert.deepEqual(statisticMismatches("It differed (p = {{w.hybrid.cohen_s_d}}).", cells), ["p = {{w.hybrid.cohen_s_d}}"]);
  assert.deepEqual(statisticMismatches("It differed (d = {{w.hybrid.cohen_s_d}}, p = {{w.hybrid.p_value}}).", cells), []);
  assert.equal(significanceConflicts("The gap was not statistically significant (p = {{w.hybrid.p_value}}).", cells).length, 1);
  assert.equal(significanceConflicts("The gap was significant (p = {{w.remote.p_value}}).", cells).length, 1);
  assert.equal(significanceConflicts("The gap was not significant (p = {{w.remote.p_value}}).", cells).length, 0);
  assert.equal(significanceConflicts("The gap was significant ($p < .001$).", cells).length, 0);
  assert.deepEqual(mixedMeasureMath("They worked {{w.remote.weekly_hours - w.remote.emotional_exhaustion}} fewer hours.", cells), ["{{w.remote.weekly_hours - w.remote.emotional_exhaustion}}"]);
  assert.deepEqual(mixedMeasureMath("A gap of {{w.hybrid.weekly_hours - w.remote.weekly_hours}} hours.", cells), []);
  const transposed = new Map(cellsOf(tableFromCsv("lang", "l.csv", "Language,BM25,Ours\nSwahili,63.5,72.8\n")).map((c) => [c.ref, c]));
  assert.deepEqual(mixedMeasureMath("A gain of {{lang.swahili.ours - lang.swahili.bm25}} points.", transposed), []);
});

test("a comparison sign is never doubled, and typed citations become library keys", () => {
  const cells = new Map(cellsOf(tableFromCsv("s", "s.csv", "Test,p\nmain,< .001\n")).map((c) => [c.ref, c]));
  // Both from a real run.
  assert.equal(renderRefs("significant (d = 0.48, p < {{s.main.p}}) and p = {{s.main.p}}.", cells).text, "significant (d = 0.48, p < .001) and p < .001.");
  const bib = parseBib("@article{bakker2017, author = {Bakker, A. B. and Demerouti, E.}, title = {T}, year = {2017}}");
  assert.equal(linkTypedCitations("the model (Bakker & Demerouti 2017).", bib), "the model [@bakker2017].");
  assert.equal(linkTypedCitations("as shown (Bakker et al., 2017; Smith, 2020).", bib), "as shown [citation needed].");
  assert.equal(linkTypedCitations("surveyed in spring (March 2024 onwards) in 38 schools (2017).", bib), "surveyed in spring (March 2024 onwards) in 38 schools (2017).");
  assert.deepEqual(typedCitations("See (Smith, 2020) and [@bakker2017]."), ["(Smith, 2020)"]);
});

test("one group's size is not the whole sample", () => {
  const cells = new Map(cellsOf(tableFromCsv("w", "w.csv", "Arrangement,n,Hours\nOn-site,201,51.2\nHybrid,143,48.6\n")).map((c) => [c.ref, c]));
  // From a real run.
  assert.equal(unnamedGroupSizes("Self-selection may have influenced the results among the {{w.on_site.n}} participants.", cells).length, 1);
  assert.equal(unnamedGroupSizes("The on-site group ({{w.on_site.n}} teachers) and the hybrid group ({{w.hybrid.n}}) differed.", cells).length, 0);
});

test("typed numbers cannot hide inside a reference, and bad references fall back to the notes", () => {
  const table = tableFromCsv("w", "w.csv", "Arrangement,Hours\nHybrid,48.6\nRemote,46.3\n");
  const cells = new Map(cellsOf(table).map((c) => [c.ref, c]));
  assert.equal(renderRefs("{{pct(41, 100)}} {{40 + 1}} {{pct(w.hybrid.hours, 100)}}", cells).errors.length, 3);
  assert.equal(renderRefs("{{pct(w.hybrid.hours, w.remote.hours)}} {{w.hybrid.hours / 2}}", cells).errors.length, 0);
  const p = { cells, notesNumbers: numbersIn("mediated about 41% of the effect") } as unknown as Project;
  const claims: Claim[] = [{ id: "C10", type: "observation", text: "Autonomy mediated about 41% of the effect.", cells: [], citations: [], strength: "direct" }];
  // Both from a real run: a claim id used as a reference, and arithmetic on typed numbers.
  assert.equal(settleRefs(p, "mediated about {{C10}}% and {{pct(41, 100)}}% of {{w.hybrid.hours}}, {{w.nope.x}}", claims), "mediated about 41% and 41% of {{w.hybrid.hours}}, {{w.nope.x}}");
});

test("a result number with no table cell stays with its claim", () => {
  const claims = keepLooseNumbers(notes, [{ id: "C1", type: "interpretation", text: "Autonomy partly mediated the hybrid effect.", cells: [], citations: [], strength: "tentative" }], ["27.4", "0.48"]);
  assert.match(claims[0]!.source!, /about 41% of the hybrid effect/);
});

test("a confidence interval is still a result, and empty columns are removed", async () => {
  const model = fake({ tables: [{ name: "effect", caption: "Effect", rowHeader: "Measure", columns: ["95% CI", "Scale"], rows: [{ label: "d", values: ["0.2-0.8", "1-5"] }] }] });
  const { tables } = await extractResultTables("d had a 95% CI of 0.2-0.8 on a 1-5 scale.", model);
  assert.deepEqual(tables[0]!.rows, [["Measure", "95% CI"], ["d", "0.2-0.8"]]);
});

test("a range is not a number, but both of its ends count as the researcher's numbers", () => {
  assert.equal(parseNumber("0-54").value, null);
  assert.equal(parseNumber("1–7").value, null);
  assert.equal(parseNumber("-3.2").value, -3.2);
  assert.equal(findStrayNumbers("The subscale runs from 0 to 54.", numbersIn("burnout (0-54)")).filter((s) => !s.inNotes).length, 0);
});

test("'n =' before something that is not a count is caught and removed", () => {
  const cells = new Map(cellsOf(tableFromCsv("t", "t.csv", "Metric,Value\nScale,0-54\nPeople,412\nScore,27.4\n")).map((c) => [c.ref, c]));
  const text = "Burnout was measured with the inventory (n = {{t.scale.value}}). We surveyed teachers (n = {{t.people.value}}); scores (n = {{t.score.value}}) varied (n = 0–54).";
  assert.deepEqual(sampleSizeMismatches(text, cells), ["n = {{t.scale.value}}", "n = {{t.score.value}}", "n = 0–54"]);
  assert.equal(dropBadSampleSizes(text, cells), "Burnout was measured with the inventory. We surveyed teachers (n = {{t.people.value}}); scores varied.");
});

test("notes are split into statements without file asides or headings", () => {
  const s = noteSentences(notes);
  assert.ok(!s.some((x) => x.startsWith("(Example")));
  assert.ok(s.includes("survey of 412 early-career teachers in 38 schools, spring term."));
});

test("every methods statement in the notes reaches a method claim", () => {
  const claim = (id: string, type: Claim["type"], text: string): Claim => ({ id, type, text, cells: [], citations: [], strength: "direct" });
  // The thin list a local model produced: the three groups and the scales are missing.
  const claims = coverMethods(notes, [
    claim("C1", "method", "The study surveyed early-career teachers across schools during the spring term."),
    claim("C2", "method", "Burnout was measured using the Maslach Burnout Inventory emotional exhaustion subscale."),
    claim("C3", "observation", "Hybrid arrangements had the lowest emotional exhaustion."),
  ]);
  const methods = claims.filter((c) => c.type === "method").map((c) => `${c.text} ${c.source ?? ""}`).join("\n");
  for (const detail of ["412", "38 schools", "hybrid (1-2 days planning from home)", "mostly remote (online schools)", "0-54", "perceived autonomy (1-7)"]) assert.ok(methods.includes(detail), detail);
  // Results, opinions and limitations never become methods.
  assert.doesNotMatch(methods, /significant|we think|limitations|contribution/);
  assert.deepEqual(claims.map((c) => c.id), claims.map((_, i) => `C${i + 1}`));
  assert.equal(claims.at(-1)!.type, "observation");
});

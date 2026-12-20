import { test } from "node:test";
import assert from "node:assert/strict";
import { openLibrary, type Library } from "../../src/library/index.ts";
import { OVERCLAIM_FLAG, readRuns } from "../../src/grounding/index.ts";
import type { ChatModel, ChatRequest } from "../../src/llm.ts";
import { tempDir, writeText } from "../library/fixtures.ts";
import { checkCell, clearCell, createMatrix, editCell, matrixCsv, matrixMarkdown, normalizeColumns, readMatrix, runMatrix, updateMatrix, looksLikeTableOrFigure, cellPassage, listMatrices, FLAG_TABLE, fitType, presetColumn } from "../../src/matrix/index.ts";

// Hand-written papers. Nothing here comes from a real paper.
const TRIAL = `# Spacing trial

## Abstract

We tested spaced practice against massed practice in a school sample.

## Methods

We conducted a randomised controlled trial with 48 students in a single school. The study was funded by a small teaching grant from a regional council.

## Results

Recall after one week was 72% in the spaced group and 55% in the massed group.

Table 2. Recall by group at one week, mean scores and sample sizes in each arm. Each arm had 24 students.

## Limitations

The authors note that the sample came from one school and may not generalise.
`;

const COHORT = `# Sleep cohort

## Abstract

A cohort of adults was followed for twelve weeks to see how sleep length relates to recall.

## Methods

A prospective cohort study followed 120 adults for twelve weeks.
`;

const COLUMNS = normalizeColumns([
  { name: "Study design", instruction: "the study design", type: "text" },
  { name: "Sample size", instruction: "number of participants", type: "number" },
  { name: "Funding", instruction: "who funded the study", type: "text" },
]);

async function setup() {
  const dir = tempDir("matrix");
  const lib = openLibrary(dir);
  const trial = lib.addWork({ title: "Spacing trial", doi: "10.1000/trial", year: "2020", authors: ["Ada Test"] }).id;
  const cohort = lib.addWork({ title: "Sleep cohort", doi: "10.1000/cohort", year: "2021", authors: ["Ben Test"] }).id;
  await lib.attachFile(trial, writeText(dir, "trial.md", TRIAL), { source: "test", license: "CC-BY-4.0" });
  await lib.attachFile(cohort, writeText(dir, "cohort.md", COHORT), { source: "test" });
  const m = createMatrix(dir, { title: "Test matrix", columns: COLUMNS, works: [trial, cohort] });
  return { dir, lib, trial, cohort, id: m.id };
}

type Answer = { found: boolean; value: string; quote: string; passage?: string };

/** A model that answers each column by id from a table, or says not found. `before` runs when it is called. */
function fake(answers: Record<string, Record<string, Answer>>, before?: () => void): ChatModel & { calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  return {
    provider: "fake",
    model: "fake-1",
    remote: false,
    calls,
    async complete(req) {
      calls.push(req);
      before?.();
      const title = /Paper: (.*)/.exec(req.user)![1]!;
      const ids = [...req.user.matchAll(/column id "([^"]+)"/g)].map((m) => m[1]!);
      const mine = answers[title] ?? {};
      return JSON.stringify({ cells: ids.map((c) => ({ column: c, found: mine[c]?.found ?? false, value: mine[c]?.value ?? "", quote: mine[c]?.quote ?? "", passage: mine[c]?.passage ?? "" })) });
    },
  };
}

const GOOD: Record<string, Answer> = {
  "study-design": { found: true, value: "randomised controlled trial", quote: "We conducted a randomised controlled trial with 48 students in a single school.", passage: "P2" },
  "sample-size": { found: true, value: "48", quote: "a randomised controlled trial with 48 students" },
  funding: { found: true, value: "a small teaching grant from a regional council", quote: "The study was funded by a small teaching grant from a regional council." },
};

const cell = (lib: Library, dir: string, id: string, work: number, col: string) => readMatrix(dir, id).rows[String(work)]![col]!;

test("a grounded cell is kept with its quote, place and run id", async () => {
  const s = await setup();
  const model = fake({ "Spacing trial": GOOD });
  const r = await runMatrix(s.lib, s.id, { model });
  assert.equal(r.rows, 2);
  const c = cell(s.lib, s.dir, s.id, s.trial, "study-design");
  assert.equal(c.status, "extracted");
  assert.equal(c.value, "randomised controlled trial");
  assert.match(c.quote, /randomised controlled trial with 48 students/);
  assert.equal(c.section, "Methods");
  assert.ok(c.passage.startsWith("P"));
  assert.ok(c.runId.startsWith("run-"));
  assert.equal(c.history.length, 1);
  // The second work was answered "not found" for every column.
  assert.equal(cell(s.lib, s.dir, s.id, s.cohort, "funding").status, "not found");
  // One call per work (three columns fit one call), logged with the full prompt at temperature 0.
  assert.equal(model.calls.length, 2);
  const runs = readRuns(s.lib).filter((x) => x.tool === "matrix");
  assert.equal(runs.length, 2);
  assert.equal(runs[0]!.temperature, 0);
  assert.match(runs[0]!.prompt ?? "", /Spacing trial/);
  assert.equal(runs.find((x) => x.id === c.runId)!.kept.length, 3);
  assert.equal(readMatrix(s.dir, s.id).model, "fake:fake-1");
  s.lib.close();
});

test("a cell whose quote is not in the work becomes dropped, with the reason and what was refused", async () => {
  const s = await setup();
  const model = fake({ "Spacing trial": { ...GOOD, funding: { found: true, value: "the national science fund", quote: "The study was supported by the national science fund of the country." } } });
  await runMatrix(s.lib, s.id, { model });
  const c = cell(s.lib, s.dir, s.id, s.trial, "funding");
  assert.equal(c.status, "dropped");
  assert.equal(c.value, "");
  assert.equal(c.quote, "");
  assert.equal(c.reason, "quote-not-found");
  assert.deepEqual(c.rejected?.value, "the national science fund");
  assert.match(matrixCsv(s.lib, readMatrix(s.dir, s.id)), /not found \(dropped: /);
  s.lib.close();
});

test("a number the passage does not have is dropped", async () => {
  const s = await setup();
  const model = fake({ "Spacing trial": { ...GOOD, "sample-size": { found: true, value: "50", quote: "a randomised controlled trial with 48 students" } } });
  await runMatrix(s.lib, s.id, { model });
  const c = cell(s.lib, s.dir, s.id, s.trial, "sample-size");
  assert.equal(c.status, "dropped");
  assert.equal(c.reason, "number-not-in-passage");
  assert.equal(c.value, "");
  s.lib.close();
});

test("a value of the wrong type is dropped, and yes/no and lists are normalised", () => {
  const [num, yn, list] = normalizeColumns([{ name: "N", type: "number" }, { name: "Blind", type: "yes-no" }, { name: "Design", type: "one-of", options: ["RCT", "Cohort"] }]);
  assert.equal(fitType(num!, "about 48").ok, false);
  assert.deepEqual(fitType(num!, "1,200"), { ok: true, value: "1,200" });
  assert.deepEqual(fitType(yn!, "Yes."), { ok: true, value: "yes" });
  assert.equal(fitType(yn!, "maybe").ok, false);
  assert.deepEqual(fitType(list!, "rct"), { ok: true, value: "RCT" });
  assert.equal(fitType(list!, "case study").ok, false);
  assert.throws(() => normalizeColumns([{ name: "X", type: "one-of", options: ["only one"] }]), /at least two/);
});

test("a table or figure is flagged, plain prose is not", async () => {
  assert.ok(looksLikeTableOrFigure("Table 2. Recall by group at one week", "Table 2. Recall by group at one week"));
  assert.ok(looksLikeTableOrFigure("as shown in Fig. 3, the effect grew", "As shown in Fig. 3, the effect grew over time in all groups."));
  assert.ok(looksLikeTableOrFigure("Spaced 72 8.1 24 Massed 55 9.3 24", "Spaced 72 8.1 24 Massed 55 9.3 24"));
  assert.ok(!looksLikeTableOrFigure("We conducted a randomised controlled trial with 48 students.", "We conducted a randomised controlled trial with 48 students in one school."));
  const s = await setup();
  const model = fake({ "Spacing trial": { "study-design": { found: true, value: "randomised controlled trial", quote: "We conducted a randomised controlled trial with 48 students in a single school." }, "sample-size": { found: true, value: "48", quote: "Table 2. Recall by group at one week, mean scores and sample sizes in each arm." } } });
  // The caption holds no 48, so the number check drops it; use a value that the caption does hold.
  await runMatrix(s.lib, s.id, { model });
  assert.equal(cell(s.lib, s.dir, s.id, s.trial, "sample-size").status, "dropped");
  const m2 = fake({ "Spacing trial": { "sample-size": { found: true, value: "24", quote: "Table 2. Recall by group at one week, mean scores and sample sizes in each arm. Each arm had 24 students." } } });
  await runMatrix(s.lib, s.id, { model: m2, redo: true });
  const c = cell(s.lib, s.dir, s.id, s.trial, "sample-size");
  assert.equal(c.status, "extracted");
  assert.deepEqual(c.flags, [FLAG_TABLE]);
  assert.match(matrixCsv(s.lib, readMatrix(s.dir, s.id)), /check: from a table or figure/);
  assert.deepEqual(cell(s.lib, s.dir, s.id, s.trial, "study-design").flags, []);
  s.lib.close();
});

test("a user's edit or tick survives a re-run, even one made while the model is working", async () => {
  const s = await setup();
  await runMatrix(s.lib, s.id, { model: fake({ "Spacing trial": GOOD }) });
  updateMatrix(s.dir, s.id, (m) => {
    editCell(m, s.trial, "study-design", { value: "pilot RCT" });
    checkCell(m, s.trial, "sample-size", true);
  });
  const other = { ...GOOD, "study-design": { ...GOOD["study-design"]!, value: "cluster trial" }, "sample-size": { ...GOOD["sample-size"]!, value: "48" } };
  // While the model works on the funding cell, the person edits it.
  const model = fake({ "Spacing trial": other }, () => updateMatrix(s.dir, s.id, (m) => editCell(m, s.trial, "funding", { value: "my own note" })));
  await runMatrix(s.lib, s.id, { model, redo: true });
  const m = readMatrix(s.dir, s.id);
  assert.equal(m.rows[String(s.trial)]!["study-design"]!.value, "pilot RCT");
  assert.equal(m.rows[String(s.trial)]!["study-design"]!.status, "edited by you");
  assert.equal(m.rows[String(s.trial)]!["study-design"]!.quote, "");
  assert.equal(m.rows[String(s.trial)]!["sample-size"]!.status, "checked by you");
  assert.equal(m.rows[String(s.trial)]!.funding!.value, "my own note");
  assert.equal(m.rows[String(s.trial)]!.funding!.status, "edited by you");
  assert.ok(m.rows[String(s.trial)]!["study-design"]!.history.some((h) => h.action === "edited" && h.value === "pilot RCT"));
  // Unticking restores the status the cell had; clearing hands the cell back to the model.
  updateMatrix(s.dir, s.id, (x) => checkCell(x, s.trial, "sample-size", false));
  assert.equal(readMatrix(s.dir, s.id).rows[String(s.trial)]!["sample-size"]!.status, "extracted");
  updateMatrix(s.dir, s.id, (x) => clearCell(x, s.trial, "study-design"));
  await runMatrix(s.lib, s.id, { model: fake({ "Spacing trial": other }) });
  assert.equal(readMatrix(s.dir, s.id).rows[String(s.trial)]!["study-design"]!.value, "cluster trial");
  s.lib.close();
});

test("a run that was stopped carries on where it left off, and a failed call is tried again", async () => {
  const s = await setup();
  const calls: string[] = [];
  const broken: ChatModel = { provider: "fake", model: "x", remote: false, complete: async (req) => { calls.push(req.user); throw new Error("connection lost"); } };
  await runMatrix(s.lib, s.id, { model: broken });
  const failed = cell(s.lib, s.dir, s.id, s.trial, "funding");
  assert.equal(failed.status, "dropped");
  assert.equal(failed.reason, "model-error");
  const good = fake({ "Spacing trial": GOOD });
  await runMatrix(s.lib, s.id, { model: good });
  assert.equal(cell(s.lib, s.dir, s.id, s.trial, "funding").status, "extracted");
  // Nothing is asked again when every cell is there.
  const again = fake({});
  await runMatrix(s.lib, s.id, { model: again });
  assert.equal(again.calls.length, 0);
  s.lib.close();
});

test("a work without any text is not found without a model call", async () => {
  const s = await setup();
  const empty = s.lib.addWork({ title: "Empty record" }).id;
  updateMatrix(s.dir, s.id, (m) => void m.works.push(empty));
  const model = fake({});
  await runMatrix(s.lib, s.id, { model, workIds: [empty] });
  assert.equal(model.calls.length, 0);
  const c = cell(s.lib, s.dir, s.id, empty, "funding");
  assert.equal(c.status, "not found");
  assert.equal(c.reason, "no-text");
  s.lib.close();
});

test("the CSV has a value, a quote and a check column per column; the Markdown lists the quotes", async () => {
  const s = await setup();
  await runMatrix(s.lib, s.id, { model: fake({ "Spacing trial": GOOD }) });
  updateMatrix(s.dir, s.id, (m) => checkCell(m, s.trial, "sample-size", true));
  const m = readMatrix(s.dir, s.id);
  const csv = matrixCsv(s.lib, m);
  const [head, trial, cohort] = csv.trim().split("\r\n");
  assert.equal(head, "work_id,title,year,doi,Study design,Study design (quote),Study design (check),Sample size,Sample size (quote),Sample size (check),Funding,Funding (quote),Funding (check)");
  assert.match(trial!, /^\d+,Spacing trial,2020,10\.1000\/trial,randomised controlled trial,We conducted a randomised controlled trial with 48 students in a single school\.,"extracted; Methods, P\d+",48,/);
  assert.match(trial!, /"checked by you; Methods, P\d+"/);
  assert.match(cohort!, /^\d+,Sleep cohort,2021,10\.1000\/cohort,not found,,not found,not found,,not found/);
  const md = matrixMarkdown(s.lib, m);
  assert.match(md, /\| Work \| Study design \| Sample size \| Funding \|/);
  assert.match(md, /> "We conducted a randomised controlled trial/);
  assert.match(md, /48 \(checked\)/);
  s.lib.close();
});

test("a cell's passage can be shown in context, and matrices are listed", async () => {
  const s = await setup();
  await runMatrix(s.lib, s.id, { model: fake({ "Spacing trial": GOOD }) });
  const c = cell(s.lib, s.dir, s.id, s.trial, "study-design");
  const p = cellPassage(s.lib, c, s.trial)!;
  assert.match(p.text, /funded by a small teaching grant/);
  assert.equal(p.section, "Methods");
  const list = listMatrices(s.dir);
  assert.equal(list.length, 1);
  assert.equal(list[0]!.works, 2);
  assert.equal(list[0]!.cells, 6);
  s.lib.close();
});

test("a written follow-up is normalized while its quote stays as written", async () => {
  const s = await setup();
  try {
    const column = presetColumn("follow-up");
    const m = createMatrix(s.dir, { title: "Follow-up", works: [s.cohort], columns: [column] });
    const quote = "A prospective cohort study followed 120 adults for twelve weeks.";
    await runMatrix(s.lib, m.id, { model: fake({ "Sleep cohort": { [column.id]: { found: true, value: "twelve weeks", quote } } }) });
    const result = cell(s.lib, s.dir, m.id, s.cohort, column.id);
    assert.equal(result.value, "12 weeks");
    assert.equal(result.quote, quote);
    assert.deepEqual(result.flags, []);
    assert.deepEqual(fitType(column, "six weeks"), { ok: true, value: "6 weeks" });
    assert.deepEqual(fitType(column, "twenty-four months"), { ok: true, value: "24 months" });
    assert.equal(fitType(column, "weeks").ok, false);
  } finally {
    s.lib.close();
  }
});

test("the design preset asks for the review's design, and overclaims are exported", async () => {
  const s = await setup();
  try {
    const title = "Review of recall practice";
    const work = s.lib.addWork({ title }).id;
    const quote = "We conducted a systematic review of randomised trials and cohort studies.";
    await s.lib.attachFile(work, writeText(s.dir, "review.md", quote));
    const design = presetColumn("design");
    const limits = presetColumn("limitations");
    const m = createMatrix(s.dir, { title, works: [work], columns: [design, limits] });
    const model = fake({ [title]: {
      [design.id]: { found: true, value: "systematic review", quote },
      [limits.id]: { found: true, value: "Small samples and missing outcomes", quote },
    } });
    await runMatrix(s.lib, m.id, { model });
    assert.match(model.calls[0]!.user, /design of this paper itself.*type of review, not the designs of the included studies/);
    assert.equal(cell(s.lib, s.dir, m.id, work, design.id).value, "systematic review");
    assert.deepEqual(cell(s.lib, s.dir, m.id, work, design.id).flags, []);
    assert.deepEqual(cell(s.lib, s.dir, m.id, work, limits.id).flags, [OVERCLAIM_FLAG]);
    const result = readMatrix(s.dir, m.id);
    assert.ok(matrixMarkdown(s.lib, result).includes(OVERCLAIM_FLAG));
    assert.ok(matrixCsv(s.lib, result).includes(OVERCLAIM_FLAG));
  } finally {
    s.lib.close();
  }
});

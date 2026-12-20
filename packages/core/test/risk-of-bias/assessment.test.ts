import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { openLibrary, type Library } from "../../src/library/index.ts";
import { readRuns } from "../../src/grounding/index.ts";
import type { ChatModel, ChatRequest } from "../../src/llm.ts";
import { tempDir, writeText } from "../library/fixtures.ts";
import {
  robCohenKappa, compareAssessments, compareMany, confirmAnswer, createAssessment, evaluateAssessment, listAssessments, loadQuestions, loadTool, methodsSentence, partnersOf, prefillAssessment, questionFilePath,
  readAssessment, robCsv, chartRows, summaryBarSvg, trafficLightSvg, unconfirmAnswer, updateAssessment, setOverride, type AnswerValue,
} from "../../src/risk-of-bias/index.ts";

// A hand-written trial report. Nothing here comes from a real paper.
const TRIAL = `# Spacing trial

## Abstract

We tested spaced practice against massed practice in a school sample.

## Methods

Students were assigned by a computer-generated random number list prepared by a statistician who took no part in recruitment. Allocation was kept in sealed opaque envelopes until each student was enrolled.

Outcome assessors did not know which group each student belonged to.

## Results

Recall after one week was 72% in the spaced group and 55% in the massed group. Five students left the school before the final test.
`;

const rob2 = loadTool("rob2");

async function setup() {
  const dir = tempDir("rob");
  const lib = openLibrary(dir);
  const work = lib.addWork({ title: "Spacing trial", doi: "10.1000/trial", year: "2020", authors: ["Ada Test"] }).id;
  await lib.attachFile(work, writeText(dir, "trial.md", TRIAL), { source: "test", license: "CC-BY-4.0" });
  const a = createAssessment(dir, { workId: work, tool: "rob2", outcome: "Recall at one week" });
  return { dir, lib, work, id: a.id };
}

/** Our own stand-in for the official question text: invented here, not the tool's wording. */
function questionFile(dir: string) {
  const file = questionFilePath(dir, "rob2");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ tool: "rob2", questions: { "1.1": "Test question one.", "1.2": "Test question two.", "1.3": "Test question three.", "d2:assignment:2.1": "Test two-one." } }));
  return loadQuestions(dir, rob2)!;
}

type Said = { id: string; answer: string; quote: string; passage?: string };
function fake(said: Said[], before?: () => void): ChatModel & { calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  return { provider: "fake", model: "fake-1", remote: false, calls, async complete(req) { calls.push(req); before?.(); return JSON.stringify({ answers: said.map((s) => ({ passage: "", ...s })) }); } };
}

const CONCEALED = "Allocation was kept in sealed opaque envelopes until each student was enrolled.";
const RANDOM = "Students were assigned by a computer-generated random number list prepared by a statistician";

test("a judgement needs confirmed answers: suggestions alone leave it open, and show only as a preview", async () => {
  const s = await setup();
  const q = questionFile(s.dir);
  const model = fake([
    { id: "1.1", answer: "Y", quote: RANDOM },
    { id: "1.2", answer: "Y", quote: CONCEALED },
    { id: "1.3", answer: "NI", quote: "" },
  ]);
  const r = await prefillAssessment(s.lib, s.id, { model, questions: q, domains: ["d1"] });
  assert.equal(r.suggested, 3);
  const a = readAssessment(s.dir, s.id);
  assert.equal(a.answers["d1:main:1.1"]!.suggestion!.value, "Y");
  assert.match(a.answers["d1:main:1.1"]!.suggestion!.quote, /random number list/);
  assert.equal(a.answers["d1:main:1.1"]!.suggestion!.section, "Methods");
  assert.equal(a.answers["d1:main:1.1"]!.confirmed, null);
  const e = evaluateAssessment(rob2, a).domains[0]!;
  assert.equal(e.level, null, "nothing is confirmed, so there is no judgement");
  assert.equal(e.provisional.level, "low", "the preview shows what the suggestions would give");
  assert.deepEqual(e.waiting, ["1.2"]);
  // Confirm one by one: the judgement appears only when the last question on its path is confirmed.
  let b = updateAssessment(s.dir, s.id, (x) => { confirmAnswer(rob2, x, "d1:main:1.2"); confirmAnswer(rob2, x, "d1:main:1.1"); });
  assert.equal(evaluateAssessment(rob2, b).domains[0]!.level, null);
  b = updateAssessment(s.dir, s.id, (x) => confirmAnswer(rob2, x, "d1:main:1.3"));
  assert.equal(evaluateAssessment(rob2, b).domains[0]!.level, "low");
  assert.equal(b.answers["d1:main:1.2"]!.confirmed!.from, "suggestion");
  assert.match(b.answers["d1:main:1.2"]!.confirmed!.quote, /sealed opaque envelopes/);
  // Taking a confirmation back reopens the judgement.
  b = updateAssessment(s.dir, s.id, (x) => unconfirmAnswer(rob2, x, "d1:main:1.2"));
  assert.equal(evaluateAssessment(rob2, b).domains[0]!.level, null);
});

test("an invented quote drops the suggestion, with the reason; an answer outside the allowed ones is dropped too", async () => {
  const s = await setup();
  const q = questionFile(s.dir);
  const model = fake([
    { id: "1.1", answer: "Y", quote: "The sequence was generated by rolling a die in the school hall." },
    { id: "1.2", answer: "Y", quote: "" },
    { id: "1.3", answer: "Maybe", quote: CONCEALED },
  ]);
  const r = await prefillAssessment(s.lib, s.id, { model, questions: q, domains: ["d1"] });
  assert.equal(r.suggested, 0);
  assert.equal(r.dropped, 3);
  const a = readAssessment(s.dir, s.id);
  assert.equal(a.answers["d1:main:1.1"]!.suggestion, null);
  assert.equal(a.answers["d1:main:1.1"]!.rejected!.reason, "quote-not-found");
  assert.match(a.answers["d1:main:1.1"]!.rejected!.quote, /rolling a die/);
  assert.equal(a.answers["d1:main:1.2"]!.rejected!.reason, "no-quote");
  assert.equal(a.answers["d1:main:1.3"]!.rejected!.reason, "not-allowed");
  assert.equal(evaluateAssessment(rob2, a).domains[0]!.provisional.level ?? null, null);
  // The run is logged with the full prompt at temperature 0.
  const run = readRuns(s.lib).find((x) => x.tool === "risk-of-bias")!;
  assert.equal(run.temperature, 0);
  assert.match(run.prompt ?? "", /Test question one/);
  assert.equal(run.dropped.length, 1);
});

test("confirmed answers survive a re-run; suggestions are replaced; a confirmation made during a run is kept", async () => {
  const s = await setup();
  const q = questionFile(s.dir);
  await prefillAssessment(s.lib, s.id, { model: fake([{ id: "1.1", answer: "Y", quote: RANDOM }, { id: "1.2", answer: "Y", quote: CONCEALED }, { id: "1.3", answer: "NI", quote: "" }]), questions: q, domains: ["d1"] });
  updateAssessment(s.dir, s.id, (x) => confirmAnswer(rob2, x, "d1:main:1.1", { value: "N", quote: "my own reading" }));
  // Second run: the model now says something else about 1.1 and 1.2.
  const model = fake([{ id: "1.1", answer: "PY", quote: RANDOM }, { id: "1.2", answer: "N", quote: CONCEALED }], () =>
    // while the model "works", the person confirms 1.3
    updateAssessment(s.dir, s.id, (x) => confirmAnswer(rob2, x, "d1:main:1.3", { value: "N" })));
  const r = await prefillAssessment(s.lib, s.id, { model, questions: q, domains: ["d1"], redo: true });
  assert.equal(model.calls.length, 1);
  assert.match(model.calls[0]!.user, /question id "1\.2"/);
  assert.doesNotMatch(model.calls[0]!.user, /question id "1\.1"/, "a confirmed question is not asked again");
  const a = readAssessment(s.dir, s.id);
  assert.equal(a.answers["d1:main:1.1"]!.confirmed!.value, "N", "the confirmed answer is untouched");
  assert.equal(a.answers["d1:main:1.1"]!.confirmed!.quote, "my own reading");
  assert.equal(a.answers["d1:main:1.2"]!.suggestion!.value, "N", "an unconfirmed suggestion is replaced");
  assert.equal(a.answers["d1:main:1.3"]!.confirmed!.value, "N", "a confirmation made while the model was working is kept");
  assert.equal(r.suggested, 1);
  // Without redo, a question that has a suggestion is not asked again.
  const again = fake([]);
  await prefillAssessment(s.lib, s.id, { model: again, questions: q, domains: ["d1"] });
  assert.equal(again.calls.length, 0);
});

test("only questions with official text are asked; without the file nothing can be pre-filled", async () => {
  const s = await setup();
  assert.equal(loadQuestions(s.dir, rob2), null);
  const q = questionFile(s.dir);
  const model = fake([]);
  await prefillAssessment(s.lib, s.id, { model, questions: q, domains: ["d3"] });
  assert.equal(model.calls.length, 0, "no text for domain 3: no call");
  assert.throws(() => loadQuestions(s.dir, rob2, "does-not-exist.json"), /does not exist/);
  writeFileSync(questionFilePath(s.dir, "rob2"), JSON.stringify({ tool: "robins-i", questions: {} }));
  assert.throws(() => loadQuestions(s.dir, rob2), /not for rob2|is for "robins-i"/);
});

test("an answer must be one the question allows, and a judgement you set yourself needs a reason", async () => {
  const s = await setup();
  assert.throws(() => updateAssessment(s.dir, s.id, (x) => confirmAnswer(rob2, x, "d1:main:1.1", { value: "WY" })), /not an allowed answer/);
  assert.throws(() => updateAssessment(s.dir, s.id, (x) => confirmAnswer(rob2, x, "d9:main:1.1", { value: "Y" })), /no domain|not a question/);
  assert.throws(() => updateAssessment(s.dir, s.id, (x) => confirmAnswer(rob2, x, "d1:main:1.1")), /no suggestion/);
  const a = updateAssessment(s.dir, s.id, (x) => setOverride(rob2, x, "overall", "high", "Fatal flaw found outside the questions."));
  assert.equal(evaluateAssessment(rob2, a).overall.level, "high");
  assert.throws(() => updateAssessment(s.dir, s.id, (x) => setOverride(rob2, x, "d1", "medium", "x")), /not a level/);
});

test("two reviewers: blind until both finish, disagreements listed, kappa per domain", async () => {
  const s = await setup();
  const b0 = createAssessment(s.dir, { workId: s.work, tool: "rob2", outcome: "Recall at one week", reviewer: "Second" });
  assert.equal(partnersOf(s.dir, readAssessment(s.dir, s.id)).length, 1);
  const set = (id: string, d1: Record<string, AnswerValue>, d3: Record<string, AnswerValue>) => updateAssessment(s.dir, id, (x) => {
    for (const [k, v] of Object.entries(d1)) confirmAnswer(rob2, x, `d1:main:${k}`, { value: v });
    for (const [k, v] of Object.entries(d3)) confirmAnswer(rob2, x, `d3:main:${k}`, { value: v });
  });
  const a = set(s.id, { "1.1": "Y", "1.2": "Y", "1.3": "N" }, { "3.1": "Y" });
  const b = set(b0.id, { "1.1": "PY", "1.2": "N", "1.3": "N" }, { "3.1": "N", "3.2": "Y" });
  assert.throws(() => compareAssessments(rob2, a, b), /Blind mode/);
  const c = compareAssessments(rob2, a, b, { force: true });
  // 1.1: Y vs PY is the same answer once folded; 1.2 disagrees; 1.3 agrees.
  const d1 = c.domains.find((d) => d.domain === "d1")!;
  assert.deepEqual([d1.compared, d1.agree], [3, 2]);
  assert.ok(Math.abs(d1.kappa! - 0.4) < 1e-9, `kappa ${d1.kappa}`);
  assert.deepEqual(c.disagreements.map((d) => [d.key, d.real]), [["d1:main:1.1", false], ["d1:main:1.2", true], ["d3:main:3.1", true]]);
  assert.equal(c.overall.a, null);
  const fa = updateAssessment(s.dir, s.id, (x) => { x.finished = true; });
  const fb = updateAssessment(s.dir, b0.id, (x) => { x.finished = true; });
  assert.doesNotThrow(() => compareAssessments(rob2, fa, fb));
  assert.equal(compareMany(rob2, [[fa, fb]]).all.compared, 4);
});

test("Cohen's kappa: perfect, none beyond chance, and undefined cases", () => {
  assert.equal(robCohenKappa([["Y", "Y"], ["N", "N"], ["Y", "Y"], ["N", "N"]]), 1);
  // Textbook example: 20 of 50 and 15 of 50 yes, 10 both yes, 25 both no -> kappa 0.4.
  const pairs: [string, string][] = [...Array(20).fill(["Y", "Y"]), ...Array(5).fill(["Y", "N"]), ...Array(10).fill(["N", "Y"]), ...Array(15).fill(["N", "N"])];
  assert.ok(Math.abs(robCohenKappa(pairs)! - 0.4) < 1e-9);
  assert.equal(robCohenKappa([["Y", "Y"], ["Y", "Y"]]), null, "both used one answer only: kappa is not defined");
  assert.equal(robCohenKappa([]), null);
  assert.ok(robCohenKappa([["Y", "N"], ["N", "Y"]])! < 0);
});

test("outputs: traffic-light SVG, summary bar SVG, CSV and a methods sentence that names the tool and its version", async () => {
  const s = await setup();
  const q = questionFile(s.dir);
  await prefillAssessment(s.lib, s.id, { model: fake([{ id: "1.1", answer: "Y", quote: RANDOM }, { id: "1.2", answer: "Y", quote: CONCEALED }, { id: "1.3", answer: "N", quote: "" }]), questions: q, domains: ["d1"] });
  const a = updateAssessment(s.dir, s.id, (x) => { for (const k of ["1.1", "1.2", "1.3"]) confirmAnswer(rob2, x, `d1:main:${k}`, k === "1.3" ? { value: "N" } : {}); });
  const { tool, rows } = chartRows(s.lib, [a]);
  assert.equal(rows[0]!.domains[0], "low");
  assert.equal(rows[0]!.domains[1], null);
  assert.equal(rows[0]!.overall, null);
  const tl = trafficLightSvg(tool, rows);
  assert.match(tl, /^<svg /);
  assert.match(tl, /Ada Test 2020 \(Recall at one week\)/);
  assert.match(tl, /#2e9e5b/);
  assert.match(tl, /Pending/);
  const bars = summaryBarSvg(tool, rows);
  assert.match(bars, /Overall risk of bias/);
  assert.match(bars, /100%/);
  const csv = robCsv(s.lib, [a]);
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0]!, /^work_id,title,year,doi,outcome,reviewer,tool,finished,D1 Bias arising/);
  assert.match(lines[1]!, /Low risk of bias,1\.1=Y; 1\.2=Y; 1\.3=N/);
  assert.match(lines[1]!, /pending/);
  const m = methodsSentence([a], "9.9.9");
  assert.match(m, /RoB 2/);
  assert.match(m, /22 August 2019/);
  assert.match(m, /version 9\.9\.9/);
  assert.match(m, /fake:fake-1 at temperature 0/);
  assert.match(m, /no answer counted until the reviewer had confirmed it/);
  assert.deepEqual(listAssessments(s.dir).map((x) => x.id), [s.id]);
});

test("no question text of RoB 2 or ROBINS-I is in the repository files of this tool", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { join, dirname: d, resolve } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = resolve(d(fileURLToPath(import.meta.url)), "..", "..");
  const skills = join(root, "skills", "risk-of-bias");
  // Stems that open the official signalling questions; none may appear in what ships.
  const forbidden = [/was the allocation sequence/i, /were participants aware of their assigned/i, /were data for this outcome available/i, /did the authors control for all the important/i, /was the method of measuring the outcome inappropriate/i, /were outcome assessors aware/i];
  for (const f of readdirSync(skills)) for (const re of forbidden) assert.doesNotMatch(readFileSync(join(skills, f), "utf8"), re, f);
  for (const f of readdirSync(join(root, "src", "risk-of-bias"))) for (const re of forbidden) assert.doesNotMatch(readFileSync(join(root, "src", "risk-of-bias", f), "utf8"), re, f);
});

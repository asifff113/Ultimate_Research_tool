import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import {
  calibrateModel, checkCell, checkPrisma, confirmAnswer, decide, drawStopCheck, exportReview, loadProject, loadTool,
  newReview, openLibrary, prefillAssessment, readAssessment, readMatrix, readProject, resolveConflict, reviewFiles,
  reviewStatus, runReviewStage, screeningScopeOf, setOverride, updateAssessment, updateMatrix, updateProject,
  type ChatModel, type ChatRequest, type ReviewRunOptions, type ReviewStage, type ScreeningProject,
} from "../../src/index.ts";

const corpus = fileURLToPath(new URL("../fixtures/corpus/", import.meta.url));
const protocol = {
  title: "Sleep-related interventions and student examination scores: a systematic review",
  pico: { population: "undergraduates", intervention: "sleep-related interventions", comparator: "usual conditions", outcome: "exam scores" },
  criteria: [
    { kind: "include", text: "Randomised comparisons of sleep-related interventions in students with exam scores" },
    { kind: "exclude", text: "Ineligible study design or outcome" },
  ],
  databases: [{ id: "fixture", name: "T17 fictional corpus", query: "sleep and exams" }],
  dates: { start: "2020-01-01", end: "2025-12-31" },
  reviewers: ["reviewer-1", "reviewer-2"],
  columns: [
    { id: "effect", name: "Adjusted score difference", type: "number", instruction: "Mean exam score difference in points" },
    { id: "lower", name: "Lower confidence limit", type: "number" },
    { id: "upper", name: "Upper confidence limit", type: "number" },
  ],
  riskOfBias: { tool: "rob2", outcome: "End-of-term exam scores" },
  analyses: [{
    outcome: "Exam scores", meta: { measure: "GEN", columns: { yi: "effect" }, model: "fixed" },
    normalInterval: { lower: "lower", upper: "upper", level: 0.95 },
  }],
};

function fake(reply: (request: ChatRequest) => string): ChatModel & { calls: ChatRequest[] } {
  const calls: ChatRequest[] = [];
  return {
    provider: "fake", model: "scripted", remote: false, draftUnit: "section", calls,
    async complete(request) { calls.push(request); return reply(request); },
  };
}

test("T17 papers run from search to draft and checklist with recorded decisions and no network", async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), "urt-review-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected network request"); });
  const papers = Array.from({ length: 12 }, (_, i) => {
    const file = join(corpus, "paper-" + String(i + 1).padStart(2, "0") + ".md");
    const [, head, body] = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]*)$/.exec(readFileSync(file, "utf8"))!;
    const record = parse(head!) as { title: string; doi: string; authors: string[]; year: number; venue: string };
    const abstract = /## Abstract\s+([\s\S]+?)\s+## Introduction/.exec(body!)![1]!;
    return { file, body: body!, record: { ...record, abstract } };
  });
  const { id } = newReview(workspace, protocol);
  const run = (stage: ReviewStage, options?: ReviewRunOptions) => runReviewStage(workspace, id, stage, options);
  await assert.rejects(run("statistics"), /Complete risk of bias first/);
  const records = { fixture: [...papers.map((p) => p.record), papers[0]!.record] };
  assert.equal((await run("search", { records })).counts.identified, 13);
  assert.deepEqual((await run("dedup")).counts, { unique: 12, duplicates: 1 });
  const title = await run("title-abstract");
  assert.equal(title.status, "waiting");
  const sid = title.screening!;
  const ta = readProject(workspace, sid);
  const recordFor = (number: number) => ta.records.find((r) => r.doi === papers[number - 1]!.record.doi)!;

  const vote = (p: ScreeningProject, number: number, reviewer: string, include: boolean) => decide(p, {
    recordId: recordFor(number).id, reviewer, decision: include ? "include" : "exclude",
    criterionId: include ? undefined : "e1",
  });
  updateProject(workspace, sid, (p) => {
    for (const reviewer of p.reviewers) vote(p, 1, reviewer, true);
    drawStopCheck(p, { size: 3 });
    for (const reviewer of p.reviewers) {
      for (let i = 2; i <= 12; i++) vote(p, i, reviewer, i <= 5 && (i !== 4 || reviewer === "reviewer-1"));
    }
    resolveConflict(p, { recordId: recordFor(4).id, decision: "include", by: "reviewer-1", note: "Retained for full-text review." });
  });
  const screen = readProject(workspace, sid);
  const screeningModel = fake(({ user }) => {
    const title = /Title: (.*)\n/.exec(user)![1]!;
    return JSON.stringify({ vote: "include", quote: title, reason: "" });
  });
  await calibrateModel(screen, { model: screeningModel, workspace });
  updateProject(workspace, sid, (p) => { p.model = screen.model; });
  const screened = await run("title-abstract");
  assert.equal(screened.status, "done");
  assert.ok(typeof screened.validation.kappa === "number");
  assert.ok(typeof screened.validation.stoppingP === "number");
  assert.equal(screened.validation.calibrationN, 12);
  assert.equal(screened.models[0]?.temperature, 0);

  const lib = openLibrary(workspace);
  try {
    for (const [i, p] of papers.entries()) if (i !== 4) {
      await lib.attachFile(recordFor(i + 1).workId!, p.file, { source: "fixture" });
    }
  } finally { lib.close(); }
  assert.equal((await run("retrieval")).status, "waiting");
  assert.deepEqual((await run("retrieval", { acceptMissing: true })).counts, { sought: 5, retrieved: 4, notRetrieved: 1 });
  assert.equal((await run("full-text")).status, "waiting");
  updateProject(workspace, sid, (p) => {
    assert.equal(screeningScopeOf(p).length, 4);
    for (const reviewer of p.reviewers) for (let i = 1; i <= 4; i++) vote(p, i, reviewer, i <= 2);
  });
  assert.equal((await run("full-text")).counts.include, 2);

  const matrixFake = fake(({ user }) => {
    const title = /Paper: (.*)/.exec(user)![1]!;
    const paper = papers.find((p) => p.record.title === title)!;
    const match = /(The adjusted difference was (4\.2|0\.3) points[^\n]*?\(95% CI (-?[\d.]+) to ([\d.]+); p = [\d.]+\)\.)/.exec(paper.body)!;
    return JSON.stringify({ cells: ["effect", "lower", "upper"].map((column, i) => ({
      column, found: true, value: match[i + 2], quote: match[1], passage: "",
    })) });
  });
  const extracted = await run("extraction", { model: matrixFake, temperature: 0 });
  const matrix = readMatrix(workspace, extracted.matrix!);
  for (const work of matrix.works) for (const col of matrix.columns) {
    const cell = matrix.rows[work]![col.id]!;
    assert.ok(cell.quote);
    if (cell.flags.length) updateMatrix(workspace, matrix.id, (m) => checkCell(m, work, col.id, true));
  }
  assert.equal((await run("extraction")).status, "done");

  const readiness = await run("risk-of-bias");
  assert.equal(readiness.status, "waiting");
  const tool = loadTool("rob2");
  const assessmentId = readiness.assessments![0]!;
  const assessment = readAssessment(workspace, assessmentId);
  const withText = openLibrary(workspace);
  try {
    const paper = papers.find((_, i) => recordFor(i + 1).workId === assessment.workId)!;
    const quote = /We ran a two-arm randomised trial between September and December\.|We randomised 312 students at Tamsin Valley College to a later start time or to the existing start time\./.exec(paper.body)![0];
    const robFake = fake(() => JSON.stringify({ answers: [{ id: "1.1", answer: "Y", quote, passage: "" }] }));
    const prefill = await prefillAssessment(withText, assessmentId, {
      model: robFake, questions: { file: "", count: 1, get: (_d, _v, q) => q === "1.1" ? "Trial allocation test question" : undefined },
      domains: ["d1"],
    });
    assert.equal(prefill.suggested, 1);
    updateAssessment(workspace, assessmentId, (a) => confirmAnswer(tool, a, "d1:main:1.1"));
    updateAssessment(workspace, assessmentId, (a) => confirmAnswer(tool, a, "d1:main:1.1", { value: "PY", quote }));
  } finally { withText.close(); }
  function finish(id: string, different = false, consensus = false) {
    updateAssessment(workspace, id, (a) => {
      for (const [i, domain] of tool.domains.entries()) setOverride(tool, a, domain.id, different && i === 0 ? "high" : "low", "Fictional reviewer judgement.");
      if (consensus) a.note = "Reviewers agreed after checking the allocation passage.";
      a.finished = true;
    });
  }
  readiness.assessments!.forEach((id, i) => finish(id, i === 1));
  const risk = await run("risk-of-bias");
  assert.equal(risk.status, "waiting");
  const consensus = risk.assessments!.find((id) => id.endsWith("-consensus"))!;
  assert.ok(consensus);
  finish(consensus, false, true);
  assert.equal((await run("risk-of-bias")).status, "done");
  assert.equal((await run("statistics")).status, "done");
  assert.equal((await run("prisma")).validation.countsBalance, true);
  const writer = fake((req) => {
    if (req.system.startsWith("You turn")) return '{"claims":[]}';
    if (req.system.startsWith("You plan")) return '{"sections":[]}';
    return "This systematic review examined sleep-related interventions and examination scores in students.";
  });
  const draft = await run("draft", { model: writer, temperature: 0.4 });
  assert.ok(writer.calls.length > 2);
  assert.equal(draft.status, "done");
  const project = join(workspace, draft.paper!);
  assert.deepEqual(loadProject(project).bib.map((b) => b.doi).sort(), papers.slice(0, 2).map((p) => p.record.doi));
  assert.match(readFileSync(join(project, "out", "draft.md"), "utf8"), /## References[\s\S]+PRISMA 2020 flow diagram[\s\S]+Forest plot/);
  assert.match(readFileSync(join(project, "out", "figures", "synthesis_1-forest.svg"), "utf8"), /<svg/);
  assert.equal((await run("checklist")).status, "done");

  const files = reviewFiles(workspace, id);
  const flow = JSON.parse(files["prisma.json"]!.body);
  assert.deepEqual(flow.counts, {
    databases: 13, duplicates: 1, screened: 12, excludedScreening: 7, sought: 5, notRetrieved: 1, assessed: 4,
    excludedFullText: [{ reason: "Ineligible study design or outcome", n: 2 }], includedStudies: 2, includedReports: 2,
  });
  assert.deepEqual(checkPrisma(flow.counts), []);
  assert.match(files["prisma-flow.svg"]!.body, /<svg/);
  assert.match(files["prisma-checklist.csv"]!.body, /16a,[^\n]+,Review figures and tables/);
  assert.match(files["prisma-checklist.csv"]!.body, /26,Declare competing interests,missing/);
  assert.equal(files["prisma-checklist.csv"]!.body.trim().split("\n").length, 43);
  assert.match(files["methods.md"]!.body, /For title abstract.*kappa.*calibration n.*For checklist/);
  assert.match(files["supplement.csv"]!.body, /fake:scripted,[0-9a-f]{64},0\.4/);
  assert.match(files["decisions.csv"]!.body, /Retained for full-text review/);
  assert.match(files["decisions.csv"]!.body, /Reviewers agreed after checking the allocation passage/);
  assert.match(files["decisions.csv"]!.body, /d1:main:1\.1/);
  assert.match(files["decisions.csv"]!.body, /""value"":""Y""/);
  const events = files["review.log.jsonl"]!.body.trim().split("\n").map((s) => JSON.parse(s));
  assert.equal(new Set(events.filter((e) => e.status === "done").map((e) => e.stage)).size, 11);
  const exported = exportReview(workspace, id);
  assert.ok(exported.every(existsSync));
  await run("search", { records });
  const after = reviewStatus(workspace, id).stages;
  assert.equal(after[0]!.status, "done");
  assert.ok(after.slice(1).every((stage) => stage.status === "out of date"));
  assert.equal(reviewFiles(workspace, id)["prisma-checklist.csv"], undefined);
  assert.match(reviewFiles(workspace, id)["decisions.csv"]!.body, /Retained for full-text review/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPrisma } from "../../src/diagram-flow.ts";
import type { ChatModel } from "../../src/llm.ts";
import { readRuns } from "../../src/grounding/index.ts";
import {
  agreement, calibrationOf, calibrateModel, checkVote, cohenKappa, conflictsOf, createProject, decide, drawStopCheck, evaluateCheck, finalStandings, historyCsv, listProjects, modelExclusionSample, nextRecords,
  openCheck, prismaCounts, readProject, recordsFromCsv, resolveConflict, runModelReviewer, saveProject, screeningStatus, setModelReviewer, simulateScreening, startFullText, updateProject,
  type ScreeningProject,
} from "../../src/screening/index.ts";
import { tempDir } from "../library/fixtures.ts";
import { topicRecords } from "./helpers.ts";

const CRITERIA = ["Studies of sleep and memory in adults", { kind: "exclude" as const, text: "Not about sleep" }, { kind: "exclude" as const, text: "Not a human sample" }];

function setup(n = 60, o: { reviewers?: string[]; blind?: boolean } = {}) {
  const dir = tempDir("screening");
  const { records, relevant } = topicRecords(n);
  const p = createProject(dir, { title: "Sleep and memory", criteria: CRITERIA, records, source: { kind: "list" }, ...o });
  return { dir, p, relevant };
}

/** Screens in the order the tool shows, with the topic standing in for the human, until `count` records are decided. */
function screenAs(p: ScreeningProject, reviewer: string, relevant: boolean[], count: number) {
  for (let i = 0; i < count; i++) {
    const [next] = nextRecords(p, reviewer);
    if (!next) return;
    const yes = relevant[next.record.id - 1]!;
    decide(p, { recordId: next.record.id, reviewer, decision: yes ? "include" : "exclude", ...(yes ? {} : { criterionId: "e1" }), via: next.via });
  }
}

test("a project is a file with criteria, a stage and one or two reviewers", () => {
  const { dir, p } = setup(12);
  assert.equal(p.stage, "title-abstract");
  assert.deepEqual(p.criteria.map((c) => `${c.id}:${c.kind}`), ["i1:include", "e1:exclude", "e2:exclude"]);
  assert.equal(readProject(dir, p.id).records.length, 12);
  assert.deepEqual(listProjects(dir).map((s) => s.id), [p.id]);
  assert.throws(() => createProject(dir, { title: "x", records: [], source: { kind: "list" } }), /no records/);
  assert.throws(() => createProject(dir, { title: "x", records: p.records, reviewers: ["model"], source: { kind: "list" } }), /model reviewer/);
});

test("nothing is excluded without a human decision", () => {
  const { p } = setup(30);
  // The model votes exclude on everything, and is switched on: still no record stands at exclude.
  p.model.calibration = { n: 1, tp: 1, fn: 0, tn: 0, fp: 0, sensitivity: 1, specificity: null, at: "2026-01-01T00:00:00Z" };
  setModelReviewer(p, true);
  for (const r of p.records) p.model.votes.push({ recordId: r.id, stage: "title-abstract", vote: "exclude", quote: "x".repeat(20), reason: "", claimed: "", at: "2026-01-01T00:00:00Z" });
  const standing = finalStandings(p);
  assert.ok([...standing.values()].every((f) => f.standing === "pending"));
  assert.equal(prismaCounts(p).counts.excludedScreening, 0);
  assert.throws(() => decide(p, { recordId: 1, reviewer: "reviewer", decision: "exclude" }), /Say why/);
  decide(p, { recordId: 1, reviewer: "reviewer", decision: "exclude", criterionId: "e1" });
  // A human exclusion that the model disagrees with still goes on, and is listed.
  p.model.votes = p.model.votes.map((v) => (v.recordId === 1 ? { ...v, vote: "unsure" as const } : v));
  assert.equal(finalStandings(p).get(1)!.standing, "include");
  assert.equal(finalStandings(p).get(1)!.modelOverride, true);
  assert.deepEqual(conflictsOf(p).map((c) => [c.recordId, c.kind]), [[1, "model"]]);
  // Only a person settles it.
  resolveConflict(p, { recordId: 1, decision: "exclude", criterionId: "e1", by: "reviewer", note: "outside scope" });
  assert.equal(finalStandings(p).get(1)!.standing, "exclude");
});

test("the order starts as a fixed random sample and changes as decisions come in", () => {
  const { p, relevant } = setup(60);
  const first = nextRecords(p, "reviewer", 10).map((x) => x.record.id);
  assert.deepEqual(first, nextRecords(p, "reviewer", 10).map((x) => x.record.id)); // the same seed gives the same sample
  assert.ok(nextRecords(p, "reviewer", 10).every((x) => x.via === "random-sample"));
  screenAs(p, "reviewer", relevant, 15);
  const after = nextRecords(p, "reviewer", 5);
  assert.ok(after.every((x) => x.via === "ranked"));
  // What the sleep records taught: the top of the order is about sleep and memory.
  assert.ok(after.every((x) => relevant[x.record.id - 1]), after.map((x) => x.record.title).join("\n"));
  assert.ok(after[0]!.score >= after[4]!.score);
});

test("every decision keeps its reviewer, time, stage and order, and the history is never overwritten", () => {
  const { p } = setup(12);
  const a = decide(p, { recordId: 3, reviewer: "reviewer", decision: "maybe" }, new Date("2026-03-01T10:00:00Z"));
  const b = decide(p, { recordId: 5, reviewer: "reviewer", decision: "include" }, new Date("2026-03-01T10:01:00Z"));
  const c = decide(p, { recordId: 3, reviewer: "reviewer", decision: "exclude", criterionId: "e2" }, new Date("2026-03-01T10:02:00Z"));
  assert.deepEqual([a.order, b.order, c.order], [1, 2, 1]); // a changed mind keeps the place the record was first shown
  assert.equal(p.decisions.length, 3);
  assert.equal(a.at, "2026-03-01T10:00:00.000Z");
  assert.equal(a.stage, "title-abstract");
  assert.equal(finalStandings(p).get(3)!.standing, "exclude");
  assert.equal(finalStandings(p).get(3)!.reason, "Not a human sample");
  const csv = historyCsv(p).trim().split("\n");
  assert.equal(csv.length, 4); // header and three rows: the first decision on record 3 is still there
  assert.match(csv[1]!, /,maybe,/);
  assert.match(csv[3]!, /,exclude,Not a human sample,/);
});

test("Cohen's kappa matches a hand calculation", () => {
  // Ten records. A: in in in out out out in out in out. B: in in out out out in in out in out.
  // They agree on 8 (po = 0.8); each says in 5 times (pe = 0.5 * 0.5 + 0.5 * 0.5 = 0.5): kappa = 0.3 / 0.5 = 0.6.
  const A = "in in in out out out in out in out".split(" ");
  const B = "in in out out out in in out in out".split(" ");
  assert.ok(Math.abs(cohenKappa(A, B)! - 0.6) < 1e-12);
  assert.equal(cohenKappa(["in", "in"], ["in", "in"]), null); // one answer only: not defined
  const { p } = setup(10, { reviewers: ["ana", "ben"] });
  A.forEach((x, i) => decide(p, { recordId: i + 1, reviewer: "ana", decision: x === "in" ? "include" : "exclude", ...(x === "in" ? {} : { criterionId: "e1" }) }));
  B.forEach((x, i) => decide(p, { recordId: i + 1, reviewer: "ben", decision: x === "in" ? "maybe" : "exclude", ...(x === "in" ? {} : { criterionId: "e1" }) }));
  const ag = agreement(p)!;
  assert.equal(ag.n, 10);
  assert.equal(ag.percent, 0.8);
  assert.ok(Math.abs(ag.kappa! - 0.6) < 1e-12); // maybe counts as include
  assert.deepEqual(conflictsOf(p).map((c) => c.recordId), [3, 6]);
  // The conflicts wait for a person; the rest stand.
  assert.equal(finalStandings(p).get(3)!.standing, "conflict");
  assert.equal(finalStandings(p).get(1)!.standing, "include");
  resolveConflict(p, { recordId: 3, decision: "include", by: "ana" });
  assert.equal(finalStandings(p).get(3)!.standing, "include");
  assert.equal(p.resolutions.length, 1);
});

test("blind mode hides the other reviewer's results until both are done", () => {
  const { p } = setup(6, { reviewers: ["ana", "ben"] });
  for (const r of p.records) decide(p, { recordId: r.id, reviewer: "ana", decision: "include" });
  const mine = screeningStatus(p, { viewer: "ana" });
  assert.equal(mine.blinded, true);
  assert.equal(mine.conflicts, null);
  assert.equal(mine.agreement, null);
  assert.equal(mine.include, 0);
  for (const r of p.records) decide(p, { recordId: r.id, reviewer: "ben", decision: "include" });
  const done = screeningStatus(p, { viewer: "ana" });
  assert.equal(done.blinded, false);
  assert.equal(done.include, 6);
  assert.equal(done.agreement!.percent, 1);
});

test("the stop message comes only from the test, with the residual risk", () => {
  const { p, relevant } = setup(240);
  screenAs(p, "reviewer", relevant, 60); // all 80 relevant records are not found yet
  let st = screeningStatus(p);
  assert.equal(st.stop.canStop, false);
  assert.doesNotMatch(st.stop.message, /^You can stop/);
  // Keep screening in the order shown until every relevant record is found, then draw the random sample.
  while (finalStandings(p) && [...finalStandings(p).values()].filter((f) => f.standing === "include").length < 80) screenAs(p, "reviewer", relevant, 1);
  // A long run of irrelevant records is only a warning: it can never say "you can stop".
  assert.equal(screeningStatus(p).stop.canStop, false);
  const suggested = screeningStatus(p).stop.suggestedSample!;
  assert.ok(suggested.size >= 1 && suggested.size <= suggested.remaining);
  const check = drawStopCheck(p, {}, new Date("2026-03-02T09:00:00Z"));
  assert.equal(check.sample.length, suggested.size);
  assert.deepEqual(check.sample, drawStopCheck({ ...p, stopChecks: [] } as ScreeningProject).sample); // a fixed seed gives the same sample
  assert.ok(openCheck(p));
  // The sample is what is shown next, in its random order, until it is screened.
  assert.deepEqual(nextRecords(p, "reviewer", 3).map((x) => x.record.id), check.sample.slice(0, 3));
  assert.ok(nextRecords(p, "reviewer")[0]!.via === "stop-check");
  assert.equal(evaluateCheck(p, check).test, null);
  assert.equal(screeningStatus(p).stop.canStop, false);
  for (const id of check.sample) decide(p, { recordId: id, reviewer: "reviewer", decision: "exclude", criterionId: "e1", via: "stop-check" });
  st = screeningStatus(p);
  assert.equal(st.stop.canStop, true);
  assert.match(st.stop.message, /^You can stop: recall ≥ 95% with 95% confidence/);
  assert.match(st.stop.message, /at most \d+ at this confidence/);
  assert.ok(st.stop.passed!.recallLower >= 0.95);
  assert.equal(st.stop.passed!.k, 0);
});

test("a sample with relevant records that does not pass says to keep screening", () => {
  const { p, relevant } = setup(240);
  screenAs(p, "reviewer", relevant, 40);
  const check = drawStopCheck(p, { size: 20 });
  for (const id of check.sample) decide(p, { recordId: id, reviewer: "reviewer", decision: relevant[id - 1] ? "include" : "exclude", ...(relevant[id - 1] ? {} : { criterionId: "e1" }) });
  const st = screeningStatus(p);
  assert.equal(st.stop.canStop, false);
  assert.match(st.stop.message, /did not show recall/);
  assert.match(st.stop.message, /nothing says you can stop/);
});

test("the irrelevant-in-a-row count is a warning with no guarantee", () => {
  const { p } = setup(120);
  for (let id = 1; id <= 100; id++) decide(p, { recordId: id, reviewer: "reviewer", decision: "exclude", criterionId: "e1" });
  const st = screeningStatus(p);
  assert.equal(st.stop.canStop, false);
  assert.match(st.stop.warnings[0]!, /no guarantee/);
});

test("PRISMA counts fit the flow chart", () => {
  const { p } = setup(10);
  const ids = p.records.map((r) => r.id);
  // Title and abstract: records 1-4 excluded, 5-7 included, 8 maybe, 9-10 excluded.
  for (const id of ids) {
    const keep = id >= 5 && id <= 8;
    decide(p, { recordId: id, reviewer: "reviewer", decision: id === 8 ? "maybe" : keep ? "include" : "exclude", ...(keep ? {} : { criterionId: "e1" }) });
  }
  let r = prismaCounts(p);
  assert.equal(r.counts.screened, 10);
  assert.equal(r.counts.excludedScreening, 6);
  assert.equal(r.complete, false);
  assert.deepEqual(startFullText(p), { carried: 4 }); // the maybe goes on with the includes
  assert.deepEqual(nextRecords(p, "reviewer", 10).map((x) => x.record.id).sort((a, b) => a - b), [5, 6, 7, 8]);
  assert.throws(() => decide(p, { recordId: 1, reviewer: "reviewer", decision: "include" }), /not part of the full-text stage/);
  decide(p, { recordId: 5, reviewer: "reviewer", decision: "include" });
  decide(p, { recordId: 6, reviewer: "reviewer", decision: "exclude", criterionId: "e1" });
  decide(p, { recordId: 7, reviewer: "reviewer", decision: "exclude", criterionId: "e1" });
  decide(p, { recordId: 8, reviewer: "reviewer", decision: "exclude", criterionId: "e2" });
  r = prismaCounts(p);
  assert.deepEqual(r.counts, { databases: 10, screened: 10, excludedScreening: 6, sought: 4, assessed: 4, excludedFullText: [{ reason: "Not about sleep", n: 2 }, { reason: "Not a human sample", n: 1 }], includedStudies: 1 });
  assert.deepEqual(checkPrisma(r.counts), []);
  assert.equal(r.complete, true);
  // The title-and-abstract decisions are still there.
  assert.equal(p.decisions.filter((d) => d.stage === "title-abstract").length, 10);
});

// ---------- the model as second reviewer ----------

/** A fake model: answers from a script by looking for the record's title in the prompt. */
function fake(answer: (title: string) => { vote: string; quote: string; reason?: string }): ChatModel {
  return {
    provider: "fake",
    model: "scripted",
    remote: false,
    async complete(req) {
      const title = /Title: (.*)\n/.exec(req.user)![1]!;
      return JSON.stringify({ reason: "", ...answer(title) });
    },
  };
}

test("a quote the record does not contain turns the vote into unsure", () => {
  const rec = { id: 1, title: "Sleep and memory in adults", abstract: "We measured recall after sleep.", authors: [], year: "", doi: "" };
  assert.deepEqual(checkVote(rec, { vote: "include", quote: "we measured recall after sleep", reason: "r" }).vote, "include"); // case and spacing do not matter
  const invented = checkVote(rec, { vote: "exclude", quote: "The trial enrolled children only.", reason: "r" });
  assert.equal(invented.vote, "unsure");
  assert.equal(invented.claimed, "exclude");
  assert.equal(invented.quote, "");
  assert.equal(checkVote(rec, { vote: "include", quote: "", reason: "" }).vote, "unsure");
});

test("the model reviewer votes once per record, drops invented quotes, and its run is logged", async () => {
  const { dir, p } = setup(12);
  let calls = 0;
  const model = fake((title) => {
    calls++;
    if (title.startsWith("Sleep duration")) return { vote: "include", quote: "Sleep duration and memory consolidation" };
    if (title.startsWith("Income tax")) return { vote: "exclude", quote: "Income tax reform and household savings" };
    return { vote: "exclude", quote: "a sentence that is nowhere in the record" };
  });
  const run = await runModelReviewer(p, { model, workspace: dir });
  assert.equal(run.calls, 12);
  assert.equal(calls, 12);
  const byTitle = (s: string) => p.model.votes.find((v) => p.records[v.recordId - 1]!.title.startsWith(s))!;
  assert.equal(byTitle("Sleep duration").vote, "include");
  assert.equal(byTitle("Income tax").vote, "exclude");
  assert.ok(p.model.votes.filter((v) => v.claimed).length > 0); // the invented quotes
  assert.ok(p.model.votes.filter((v) => v.claimed).every((v) => v.vote === "unsure" && v.quote === ""));
  // A second run does not ask again.
  assert.equal((await runModelReviewer(p, { model, workspace: dir })).calls, 0);
  const runs = readRuns(dir);
  assert.equal(runs.length, 2);
  assert.equal(runs[0]!.tool, "screening");
  assert.equal(runs[0]!.temperature, 0);
});

test("the model is compared with the first human decisions before it is used, and a sample of its exclusions is shown", async () => {
  const { p, relevant } = setup(30);
  screenAs(p, "reviewer", relevant, 20);
  // A model that includes only the "Sleep duration" records and misses the other sleep ones.
  const model = fake((title) => (/^Sleep duration/.test(title) ? { vote: "include", quote: title.slice(0, 15) } : { vote: "exclude", quote: title.slice(0, 15) }));
  assert.throws(() => setModelReviewer(p, true), /Compare the model/);
  const cal = await calibrateModel(p, { model });
  assert.equal(cal.n, 20);
  assert.equal(cal.tp + cal.fn + cal.tn + cal.fp, 20);
  assert.equal(cal.specificity, 1); // every tax record was excluded
  assert.ok(cal.sensitivity! < 1 && cal.sensitivity! > 0); // the "Sleep deprivation" records were missed
  const hand = calibrationOf(p);
  assert.deepEqual([hand.tp, hand.fn], [cal.tp, cal.fn]);
  setModelReviewer(p, true);
  assert.equal(screeningStatus(p).model.enabled, true);
  assert.match(screeningStatus(p).model.warning, /kept only/);
  await runModelReviewer(p, { model });
  const sample = modelExclusionSample(p, 5);
  assert.equal(sample.length, 5);
  assert.deepEqual(sample.map((r) => r.id), modelExclusionSample(p, 5).map((r) => r.id)); // fixed by the seed
  // The model's exclusions exclude nothing: undecided records stay pending.
  const pending = [...finalStandings(p).values()].filter((f) => f.standing === "pending").length;
  assert.equal(pending, 10);
});

// ---------- input ----------

test("a CSV file becomes records", () => {
  const { records, skipped } = recordsFromCsv('Title,Abstract,Year\n"Sleep, memory and age","We measured ""recall"".",2021\n,,\nTax study,An abstract,2019\n');
  assert.equal(records.length, 2);
  assert.equal(records[0]!.title, "Sleep, memory and age");
  assert.equal(records[0]!.abstract, 'We measured "recall".');
  assert.throws(() => recordsFromCsv("name,text\na,b\n"), /"title"/);
  assert.equal(skipped, 0);
});

// ---------- simulation ----------

test("the simulation reports work saved at 95% recall and where the stop test fires", () => {
  // 300 records: every sixth is relevant (50), written from one vocabulary; the others from another.
  const records = Array.from({ length: 300 }, (_, i) => {
    const rel = i % 6 === 0;
    return rel
      ? { title: `Sleep and memory consolidation study ${i}`, abstract: `Adults slept and recall of word lists was scored after a night of sleep, group ${i % 5}.`, label: true }
      : { title: `Tax policy and firm revenue study ${i}`, abstract: `Firms reported revenue and tax compliance in a panel survey, wave ${i % 7}.`, label: false };
  });
  const sim = simulateScreening(records, { seed: 7 });
  assert.equal(sim.relevant, 50);
  assert.equal(sim.records, 300);
  // 95% of 50 is 48 relevant records; the formula is (N - n) / N - 0.05.
  assert.ok(sim.screenedAtTarget! >= 48);
  assert.ok(Math.abs(sim.wss! - ((300 - sim.screenedAtTarget!) / 300 - 0.05)) < 1e-12);
  assert.ok(sim.wss! > 0.6, `WSS@95 was ${sim.wss}`);
  assert.equal(sim.curve.at(-1)![1], 1);
  assert.ok(sim.curve.every((pt, i, a) => i === 0 || pt[1] >= a[i - 1]![1]));
  assert.ok(sim.stop.fired, JSON.stringify(sim.stop.checks.map((c) => [c.screened, c.sample, c.relevantInSample, c.test.p])));
  assert.ok(sim.stop.screened! >= sim.screenedAtTarget!);
  assert.ok(sim.stop.screened! < 300);
  assert.ok(sim.stop.recall! >= 0.95);
  // The same seed gives the same result.
  assert.deepEqual(simulateScreening(records, { seed: 7 }).stop, sim.stop);
});

test("the model reviewer never changes the stored human history", () => {
  const { dir, p } = setup(8);
  decide(p, { recordId: 1, reviewer: "reviewer", decision: "include" });
  saveProject(dir, p);
  updateProject(dir, p.id, (q) => {
    q.model.votes.push({ recordId: 1, stage: "title-abstract", vote: "exclude", quote: "x".repeat(20), reason: "", claimed: "", at: "2026-01-01T00:00:00Z" });
  });
  assert.equal(readProject(dir, p.id).decisions.length, 1);
});

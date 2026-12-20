import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openLibrary } from "../../src/library/index.ts";
import { readRuns } from "../../src/grounding/index.ts";
import { tempDir, writeText } from "../library/fixtures.ts";
import {
  addEvidenceToLibrary, askEvidence, benchEvidence, evidenceDir, formatBench, listEvidence, parseBench, proposeQueries, readEvidence, summarizeRun,
} from "../../src/evidence/index.ts";
import { PAPERS, QUESTION, REPLIES, fakeFetcher, fakeModel, type FakePaper } from "./helpers.ts";

const opts = (model: ReturnType<typeof fakeModel>, papers: FakePaper[], more: Record<string, unknown> = {}) => ({ question: QUESTION, model, sources: ["openalex" as const], fetcher: fakeFetcher(papers), pause: 0, ...more });
const byTitle = (run: Awaited<ReturnType<typeof askEvidence>>, title: string) => run.papers.find((p) => p.work.title === title)!;

test("a question is searched, every paper read, and the answer comes with counts, quotes and the papers dropped", async () => {
  const ws = tempDir("evidence");
  const model = fakeModel(REPLIES);
  const run = await askEvidence(ws, opts(model, PAPERS, { crossref: true }));
  const sum = summarizeRun(run);
  assert.equal(sum.answer, "yes");
  assert.deepEqual([sum.counts.supports, sum.counts.opposes, sum.counts.mixed], [5, 1, 0], "p1 p2 p3 p4 p10 support; p5 opposes");
  assert.equal(sum.counts.retracted, 2);
  assert.equal(sum.counts.dropped, 2);
  // Every verdict shown has a quote that is really in the paper.
  for (const p of run.papers.filter((x) => x.status === "kept")) {
    assert.ok(p.quote.length >= 20, p.work.title);
    assert.ok(p.work.abstract.toLowerCase().includes(p.quote.toLowerCase().replace(/^"|"$/g, "")), `quote of ${p.work.title} is in its abstract`);
  }
  const first = byTitle(run, "Spacing in primary school lessons: a trial");
  assert.deepEqual([first.verdict, first.design, first.n], ["supports", "RCT", 120]);
  assert.match(first.designQuote, /randomised controlled trial with 120 students/);
  assert.equal(first.basis, "abstract");
  assert.match(run.coverage, new RegExp(`Searched on ${run.date}: OpenAlex 10`));
  assert.match(run.coverage, /from title and abstract/);
  assert.match(run.coverage, /not in the databases searched on/);
  // Saved, listed, and read back with the same answer.
  assert.equal(readEvidence(ws, run.id).papers.length, 10);
  assert.equal(listEvidence(ws)[0]!.summary.answer, "yes");
  assert.ok(existsSync(join(evidenceDir(ws), "search-log.jsonl")));
  // One run-log record per paper read, at temperature 0, with the prompt and what was dropped.
  const runs = readRuns(ws).filter((r) => r.tool === "evidence");
  assert.equal(runs.length, model.calls.length);
  assert.equal(runs[0]!.temperature, 0);
});

test("a verdict whose quote is not in the paper is dropped with the reason, and what the model said is kept", async () => {
  const ws = tempDir("evidence");
  const run = await askEvidence(ws, opts(fakeModel(REPLIES), PAPERS));
  const p = byTitle(run, "Interleaving and spacing in maths classes");
  assert.equal(p.status, "dropped");
  assert.equal(p.verdict, null);
  assert.match(p.note, /^No verdict: The quote is not in the text or abstract of/);
  assert.equal(p.rejected!.verdict, "supports");
  assert.match(p.rejected!.quote, /greatly boosted recall/);
});

test("a finding with a number its passage does not have is dropped", async () => {
  const ws = tempDir("evidence");
  const run = await askEvidence(ws, opts(fakeModel(REPLIES), PAPERS));
  const p = byTitle(run, "Numbers that are not in the text");
  assert.equal(p.status, "dropped");
  assert.match(p.note, /number that the passage does not have: 75/);
});

test("a design or sample size whose quote is not found is shown as not stated, and the verdict stands", async () => {
  const ws = tempDir("evidence");
  const run = await askEvidence(ws, opts(fakeModel(REPLIES), PAPERS));
  const p = byTitle(run, "Spacing without a design statement");
  assert.equal(p.status, "kept");
  assert.equal(p.verdict, "supports");
  assert.equal(p.design, null);
  assert.equal(p.designQuote, "");
  assert.equal(p.n, 50);
  assert.match(p.note, /design not shown by a quote/);
});

test("retracted papers are flagged, never read, and left out of the summary; Crossref notices count only when asked", async () => {
  const ws = tempDir("evidence");
  const withoutCrossref = fakeModel(REPLIES);
  const a = await askEvidence(ws, opts(withoutCrossref, PAPERS));
  const flagged = byTitle(a, "Retracted claims about spacing");
  assert.equal(flagged.status, "retracted");
  assert.deepEqual(flagged.retractedBy, ["search record"]);
  assert.equal(flagged.verdict, null);
  assert.ok(!withoutCrossref.titles.includes("Retracted claims about spacing"), "a retracted paper is not sent to the model");
  assert.equal(byTitle(a, "Spacing and recall at a rural school").status, "kept", "Crossref was not asked");

  const withCrossref = fakeModel(REPLIES);
  const requests: string[] = [];
  const b = await askEvidence(ws, { ...opts(withCrossref, PAPERS, { crossref: true }), fetcher: fakeFetcher(PAPERS, requests) });
  const notice = byTitle(b, "Spacing and recall at a rural school");
  assert.equal(notice.status, "retracted");
  assert.deepEqual(notice.retractedBy, ["crossref"]);
  assert.ok(requests.some((u) => u.includes("api.crossref.org/works/10.1000%2Fp8")));
  assert.ok(!withCrossref.titles.includes("Spacing and recall at a rural school"));
  assert.equal(summarizeRun(b).counts.retracted, 2);
  // Counting them would have changed nothing here, so check the exclusion directly: no retracted paper has a verdict.
  assert.ok(b.papers.filter((p) => p.status === "retracted").every((p) => p.verdict === null));
});

test("too few studies when fewer than five papers have a direction", async () => {
  const ws = tempDir("evidence");
  const run = await askEvidence(ws, opts(fakeModel(REPLIES), PAPERS.slice(0, 3)));
  const s = summarizeRun(run);
  assert.equal(s.answer, "too few studies");
  assert.equal(s.counts.supports, 3);
  assert.match(s.sentence, /^Too few studies: 3 papers with a direction/);
});

test("papers past the limit and papers with no abstract are listed as not read, with the reason", async () => {
  const ws = tempDir("evidence");
  const model = fakeModel(REPLIES);
  const run = await askEvidence(ws, opts(model, [...PAPERS.slice(0, 3), { title: "A record without an abstract", doi: "10.1000/x1", abstract: "" }], { maxPapers: 2 }));
  assert.equal(model.calls.length, 2);
  assert.match(byTitle(run, "Small classroom study of spaced review").note, /^Not read: only the first 2 papers are read/);
  assert.match(byTitle(run, "A record without an abstract").note, /has no abstract/);
  assert.match(run.coverage, /2 from title and abstract.*2 not read/);
});

test("a paper that is in your library with licensed full text is read from it; one without a licence is not", async () => {
  const ws = tempDir("evidence");
  const lib = openLibrary(ws);
  const licensed = lib.addWork({ title: PAPERS[0]!.title, doi: PAPERS[0]!.doi, abstract: PAPERS[0]!.abstract }).id;
  await lib.attachFile(licensed, writeText(ws, "p1.md", "# Spacing\n\n## Results\n\nIn the second term the spaced classes kept 81 percent of the lesson content on the delayed test.\n"), { source: "test", license: "CC-BY-4.0" });
  const unlicensed = lib.addWork({ title: PAPERS[1]!.title, doi: PAPERS[1]!.doi, abstract: PAPERS[1]!.abstract }).id;
  await lib.attachFile(unlicensed, writeText(ws, "p2.md", "# Cohort\n\n## Results\n\nThe whole text is here but no licence is recorded for it, so it may not be quoted.\n"), { source: "test" });
  lib.close();
  const model = fakeModel({
    ...REPLIES,
    [PAPERS[0]!.title]: { verdict: "supports", finding: "Spaced classes kept 81 percent of the content.", quote: "the spaced classes kept 81 percent of the lesson content on the delayed test", passage: "P3" },
    [PAPERS[1]!.title]: { verdict: "supports", finding: "x", quote: "The whole text is here but no licence is recorded for it" },
  });
  const run = await askEvidence(ws, opts(model, PAPERS.slice(0, 2)));
  const a = byTitle(run, PAPERS[0]!.title);
  assert.equal(a.status, "kept");
  assert.equal(a.basis, "full text");
  assert.match(a.quote, /81 percent/);
  const b = byTitle(run, PAPERS[1]!.title);
  assert.equal(b.status, "dropped", "an unlicensed file is never quoted");
  assert.equal(b.basis, "abstract");
  assert.match(run.coverage, /1 from title and abstract, 1 from licensed full text in your library/);
});

test("the searches can be edited, and are what runs", async () => {
  const ws = tempDir("evidence");
  const log: string[] = [];
  const run = await askEvidence(ws, { ...opts(fakeModel(REPLIES), PAPERS.slice(0, 2)), queries: ["spacing recall school", "distributed practice pupils"], fetcher: fakeFetcher(PAPERS.slice(0, 2), log) });
  assert.deepEqual(run.queries, ["spacing recall school", "distributed practice pupils"]);
  assert.equal(log.filter((u) => u.includes("openalex")).length, 2);
  assert.ok(log.some((u) => u.includes("search=spacing%20recall%20school")));
  assert.equal(run.papers.length, 2, "the same papers from both searches are merged");
  assert.match(readFileSync(join(evidenceDir(ws), "search-log.jsonl"), "utf8"), /distributed practice pupils/);
});

test("proposeQueries gives the question's words, and a model's extra searches when one is given", async () => {
  assert.deepEqual(await proposeQueries(QUESTION), ["spaced practice improve recall school students"]);
  const more = await proposeQueries(QUESTION, fakeModel({}, ["distributed practice learning", "spacing effect children"]));
  assert.deepEqual(more, ["spaced practice improve recall school students", "distributed practice learning", "spacing effect children"]);
});

test("papers of a run go into the library without the retracted ones", async () => {
  const ws = tempDir("evidence");
  const run = await askEvidence(ws, opts(fakeModel(REPLIES), PAPERS));
  const r = addEvidenceToLibrary(ws, run.id);
  assert.equal(r.added, 7, "the papers with a verdict (Crossref was not asked, so the rural school paper has one)");
  const lib = openLibrary(ws);
  assert.equal(lib.findWork({ doi: "10.1000/p7" }), undefined);
  assert.ok(lib.findWork({ doi: "10.1000/p1" }));
  lib.close();
});

test("bench compares the summary with the given verdict, counted by outcome, and says too few studies apart", async () => {
  const ws = tempDir("evidence");
  const text = [
    JSON.stringify({ question: QUESTION, verdict: "yes" }),
    JSON.stringify({ question: "Does spacing harm recall in school students?", verdict: "no" }),
    JSON.stringify({ question: "Does spacing help in a tiny topic?", verdict: "supports", queries: ["tiny"] }),
  ].join("\n");
  const questions = parseBench(text);
  assert.equal(questions[2]!.verdict, "yes");
  // The fake search returns the same ten papers for the first two questions and three for the last.
  const fetcher: import("../../src/scholar.ts").Fetcher = async (url, init) => (url.includes("search=tiny") ? fakeFetcher(PAPERS.slice(0, 3))(url, init) : fakeFetcher(PAPERS)(url, init));
  const report = await benchEvidence(ws, questions, { model: fakeModel(REPLIES), sources: ["openalex"], fetcher, pause: 0 });
  assert.deepEqual(report.rows.map((r) => r.outcome), ["agree", "disagree", "too few studies"]);
  assert.deepEqual([report.agree, report.disagree, report.tooFew], [1, 1, 1]);
  assert.equal(report.confusion.no.yes, 1);
  assert.match(formatBench(report), /1 of 2 answered \(1 of 3 questions had too few studies/);
  assert.throws(() => parseBench('{"question":"x","verdict":"maybe"}'), /needs a "verdict"/);
  assert.throws(() => parseBench("not json"), /Line 1 is not JSON/);
});

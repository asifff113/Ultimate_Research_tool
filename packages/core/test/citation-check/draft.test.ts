import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyDraftCorrections, checkCitationDraft, citationFlags, citationLabelsFile, citationPaperOf, readCitationCorrections, recordCitationCorrection,
  type CitationJudgement,
} from "../../src/citation-check/index.ts";
import { readRuns } from "../../src/grounding/index.ts";
import type { ChatModel, ChatRequest } from "../../src/llm.ts";
import { writeText } from "../library/fixtures.ts";
import { corpus } from "../grounding/corpus.ts";

const SPACED_QUOTE = "Recall after one week was 72% in the spaced group and 55% in the massed group.";
const SLEEP_QUOTE = "Participants who slept recalled 9 more word pairs than participants who stayed awake.";
const RETRIEVAL_QUOTE = "Pupils who answered questions at the start of lessons scored 12 points higher at the end of term than pupils who only re-read their notes.";

const INTERLEAVING_ABSTRACT = "Interleaving practice mixes problems of different kinds within one session instead of grouping them by kind.";
const INTERLEAVING_FILE = `# Interleaving notes

## Results

Interleaved sessions raised test scores by a third compared with blocked sessions in the same classes.
`;

/** A model that answers by the sentence it is asked about, and keeps what it was sent. */
function scripted(replies: Record<string, CitationJudgement>): ChatModel & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    provider: "fake",
    model: "scripted",
    remote: false,
    requests,
    async complete(req) {
      requests.push(req);
      const asked = /Sentence from the draft:\n"([^\n]*)"/.exec(req.user)?.[1] ?? "";
      const key = Object.keys(replies).find((k) => asked.includes(k));
      if (!key) throw new Error(`the test model has no reply for: ${asked}`);
      return JSON.stringify(replies[key]);
    },
  };
}

async function library() {
  const c = await corpus();
  c.lib.updateWork(c.spaced, { citekey: "spaced2020" });
  c.lib.updateWork(c.sleep, { citekey: "sleep2021" });
  c.lib.updateWork(c.retrieval, { citekey: "retrieval2022" });
  // A work whose only full text was fetched and has no recorded licence: it may not be quoted, only its abstract.
  const inter = c.lib.addWork({ title: "Interleaving notes", abstract: INTERLEAVING_ABSTRACT, year: "2019", citekey: "interleave2019", doi: "10.1000/interleave" }).id;
  await c.lib.attachFile(inter, writeText(c.dir, "interleave.md", INTERLEAVING_FILE), { source: "europepmc" });
  // A work with nothing to read.
  c.lib.addWork({ title: "Habit formation", year: "2018", citekey: "notext2018", doi: "10.1000/habit" });
  return c;
}

const DRAFT = `# A test paper

## Introduction

After one week the spaced group recalled 72% and the massed group 55% [@spaced2020]. Sleep did not help recall of word pairs [@sleep2021]. Retrieval practice raised end of term scores by 20 points [@retrieval2022]. Rare words gained most from spacing [@spaced2020]. Sleepers recalled 9 more word pairs [@spaced2020].

## Methods

Interleaving mixes problems of different kinds within a session [@interleave2019]. Interleaving raised test scores by a third [@interleave2019]. Mood improves after exercise [@nowhere2000]. Habits form within a few weeks [@notext2018]. Spacing helps older adults most [@spaced2020]. Both effects are reported [@spaced2020; @sleep2021].
`;

const REPLIES: Record<string, CitationJudgement> = {
  "After one week the spaced group": { label: "supported", passage: "P3", quote: SPACED_QUOTE, why: "It gives the same recall figures." },
  "Sleep did not help recall": { label: "not supported", passage: "P2", quote: SLEEP_QUOTE, why: "The sleepers recalled more." },
  "Retrieval practice raised": { label: "supported", passage: "P2", quote: RETRIEVAL_QUOTE, why: "Scores were higher." },
  "Rare words gained most": { label: "supported", passage: "P3", quote: "Rare words gained far more from spacing than common words did.", why: "Rare words gained more." },
  "Sleepers recalled 9 more": { label: "supported", passage: "P2", quote: SLEEP_QUOTE, why: "Sleepers recalled 9 more." },
  "Interleaving mixes problems": { label: "supported", passage: "P2", quote: INTERLEAVING_ABSTRACT, why: "The abstract defines it." },
  "Interleaving raised test scores": { label: "supported", passage: "P1", quote: "Interleaved sessions raised test scores by a third compared with blocked sessions in the same classes.", why: "Scores rose." },
  "Spacing helps older adults": { label: "silent", passage: "", quote: "", why: "Nothing about age." },
  "Both effects are reported": { label: "partly", passage: "P3", quote: SPACED_QUOTE, why: "Only one of the two effects." },
};

test("every label carries a quote that is in the cited work, or says why it cannot check", async () => {
  const c = await library();
  const model = scripted(REPLIES);
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model });
  const by = (start: string, key?: string) => report.findings.find((f) => f.sentence.startsWith(start) && (!key || f.citekey === key))!;

  const supported = by("After one week");
  assert.equal(supported.label, "supported");
  assert.equal(supported.quote, SPACED_QUOTE);
  assert.equal(supported.basis, "full text");
  assert.equal(supported.workTitle, "Spacing study notes");
  assert.ok(supported.passageText.startsWith("Recall after one week"), "the whole paragraph comes with the quote");
  assert.equal(supported.license, "CC-BY-4.0");

  const notSupported = by("Sleep did not help");
  assert.equal(notSupported.label, "not supported");
  assert.equal(notSupported.quote, SLEEP_QUOTE);

  // Supported with a number the passage does not have (20): lowered to partly, with the number named.
  const lowered = by("Retrieval practice raised");
  assert.equal(lowered.label, "partly");
  assert.deepEqual(lowered.missingNumbers, ["20"]);
  assert.equal(lowered.quote, RETRIEVAL_QUOTE);

  // The abstract is quoted without a licence on the file; the unlicensed file is not.
  const abstract = by("Interleaving mixes");
  assert.equal(abstract.label, "supported");
  assert.equal(abstract.basis, "abstract");

  const partly = by("Both effects", "spaced2020");
  assert.equal(partly.label, "partly");
  c.lib.close();
});

test("a quote that is not in the work is dropped, whoever the quote really belongs to", async () => {
  const c = await library();
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model: scripted(REPLIES) });
  const by = (start: string) => report.findings.find((f) => f.sentence.startsWith(start) && f.citekey !== "")!;

  const invented = by("Rare words gained most");
  assert.equal(invented.label, "cannot check");
  assert.match(invented.reason, /^dropped: /);
  assert.deepEqual(invented.tried, { label: "supported", quote: "Rare words gained far more from spacing than common words did." });
  assert.equal(invented.quote, "");

  // A true sentence from the sleep paper, cited to the spacing paper: attribution drift.
  const drift = by("Sleepers recalled 9 more");
  assert.equal(drift.label, "cannot check");
  assert.match(drift.reason, /wrong work|not in/i);

  // The words are in a file that has no recorded licence: not quoted.
  const unlicensed = report.findings.find((f) => f.sentence.startsWith("Interleaving raised test scores"))!;
  assert.equal(unlicensed.label, "cannot check");
  assert.match(unlicensed.reason, /dropped/);
  assert.equal(unlicensed.quote, "");
  c.lib.close();
});

test("cannot check says why: not in the library, no text, or the passages are silent", async () => {
  const c = await library();
  const model = scripted(REPLIES);
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model });
  const by = (start: string) => report.findings.find((f) => f.sentence.startsWith(start))!;

  const missing = by("Mood improves");
  assert.equal(missing.label, "cannot check");
  assert.equal(missing.workId, null);
  assert.match(missing.reason, /not in your library/);

  const noText = by("Habits form");
  assert.equal(noText.label, "cannot check");
  assert.match(noText.reason, /no text for this work/);

  const silent = by("Spacing helps older adults");
  assert.equal(silent.label, "cannot check");
  assert.match(silent.reason, /say nothing/);

  // No model is asked about a work that has nothing to read or is not in the library.
  assert.ok(model.requests.every((r) => !/Mood improves|Habits form/.test(r.user)));
  c.lib.close();
});

test("the model sees the cited work as 'this paper' and other citations of the sentence as others", async () => {
  const c = await library();
  const model = scripted(REPLIES);
  await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model });
  const both = model.requests.filter((r) => r.user.includes("Both effects are reported"));
  assert.equal(both.length, 2, "one request per cited work");
  assert.ok(both.every((r) => r.user.includes("[cite: this paper and others]")));
  assert.ok(model.requests.some((r) => r.user.includes("[cite: this paper].")));
  assert.ok(model.requests.every((r) => !r.user.includes("@")), "citekeys are not sent");
  c.lib.close();
});

test("the report says what it rests on, and the run is logged", async () => {
  const c = await library();
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model: scripted(REPLIES), now: new Date("2026-12-20T10:00:00Z") });
  assert.equal(report.coverage.date, "2026-12-20");
  assert.equal(report.coverage.databases, "your library");
  assert.equal(report.coverage.notInLibrary, 1);
  assert.equal(report.coverage.noText, 1);
  assert.equal(report.coverage.abstractOnly, 4);
  assert.ok(report.notes.some((n) => /2 pairs rest on the work's abstract only: no full text with a recorded licence/.test(n)));
  assert.ok(report.notes.some((n) => /2 pairs rest on the abstract only, because no passage of the stored full text shares a word/.test(n)));
  assert.ok(report.notes.some((n) => /nowhere2000/.test(n)));
  assert.ok(report.notes.some((n) => /no recorded licence/.test(n)));
  assert.equal(report.model, "fake:scripted");
  assert.equal(report.temperature, 0);
  const runs = readRuns(c.lib).filter((r) => r.tool === "citation-check");
  assert.equal(runs.length, 1);
  assert.equal(runs[0]!.id, report.runId);
  assert.equal(runs[0]!.temperature, 0);
  assert.ok(runs[0]!.dropped.length >= 2);
  c.lib.close();
});

test("a model that fails on one pair leaves the others checked", async () => {
  const c = await library();
  const model = scripted({ "After one week the spaced group": REPLIES["After one week the spaced group"]! });
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model });
  assert.equal(report.findings.find((f) => f.sentence.startsWith("After one week"))!.label, "supported");
  const other = report.findings.find((f) => f.sentence.startsWith("Sleep did not help"))!;
  assert.equal(other.label, "cannot check");
  assert.match(other.reason, /no usable answer/);
  c.lib.close();
});

test("a draft with no citations says so", async () => {
  const c = await library();
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: "# T\n\n## Introduction\n\nNothing is cited in this short paper." }), { model: scripted({}) });
  assert.equal(report.findings.length, 0);
  assert.match(report.notes[0]!, /No sentence of this draft cites/);
  c.lib.close();
});

test("corrections survive a re-run and are never overwritten; taking one back restores the check's label", async () => {
  const c = await library();
  const paper = citationPaperOf({ text: DRAFT });
  const first = await checkCitationDraft(c.lib, paper, { model: scripted(REPLIES) });
  const target = first.findings.find((f) => f.sentence.startsWith("Retrieval practice raised"))!;
  assert.equal(target.label, "partly");

  recordCitationCorrection(c.lib.workspace, { kind: "draft", id: target.id, label: "supported", was: target.auto, note: "The 20 is my own figure" });
  const file = citationLabelsFile(c.lib.workspace);
  const before = readFileSync(file, "utf8");

  const again = await checkCitationDraft(c.lib, paper, { model: scripted(REPLIES) });
  const shown = again.findings.find((f) => f.id === target.id)!;
  assert.equal(shown.label, "supported", "your label is shown");
  assert.equal(shown.auto, "partly", "the check's label is kept beside it");
  assert.equal(shown.correction?.note, "The 20 is my own figure");
  assert.equal(readFileSync(file, "utf8"), before, "a run does not touch the corrections file");
  assert.equal(again.coverage.byLabel["supported"], first.coverage.byLabel["supported"]! + 1);

  // A different edit elsewhere in the draft does not lose it: the id is made from the sentence and the key.
  const edited = citationPaperOf({ text: DRAFT.replace("A test paper", "Another title") });
  const third = await checkCitationDraft(c.lib, edited, { model: scripted(REPLIES) });
  assert.equal(third.findings.find((f) => f.id === target.id)!.label, "supported");

  recordCitationCorrection(c.lib.workspace, { kind: "draft", id: target.id, label: "" });
  const back = applyDraftCorrections(first, readCitationCorrections(c.lib.workspace));
  assert.equal(back.findings.find((f) => f.id === target.id)!.label, "partly");
  assert.equal(readFileSync(file, "utf8").trim().split("\n").length, 2, "history is kept: two lines");
  c.lib.close();
});

test("a correction must name a real label and a real finding", async () => {
  const c = await library();
  assert.throws(() => recordCitationCorrection(c.lib.workspace, { kind: "draft", id: "0123456789ab", label: "supports" }), /not a label of the draft check/);
  assert.throws(() => recordCitationCorrection(c.lib.workspace, { kind: "citing", id: "0123456789ab", label: "supported" }), /not a label of the citing check/);
  assert.throws(() => recordCitationCorrection(c.lib.workspace, { kind: "draft", id: "../x", label: "supported" }), /not the id of a finding/);
  c.lib.close();
});

test("flags have the fields of the existing checks and name the quote", async () => {
  const c = await library();
  const report = await checkCitationDraft(c.lib, citationPaperOf({ text: DRAFT }), { model: scripted(REPLIES) });
  const flags = citationFlags(report);
  const rules = new Set(flags.map((f) => f.rule));
  assert.deepEqual([...rules].sort(), ["CC001", "CC002", "CC003"]);
  const bad = flags.find((f) => f.rule === "CC001")!;
  assert.equal(bad.section, "Introduction");
  assert.ok(bad.message.includes(SLEEP_QUOTE));
  assert.ok(bad.excerpt.startsWith("Sleep did not help"));
  assert.ok(!flags.some((f) => f.excerpt.startsWith("After one week")), "a supported pair raises no flag");
  c.lib.close();
});

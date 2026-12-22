import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { askInThread, askLibrary, answerMarkdown, answerReport, listThreads, loadThread, NO_ANSWER } from "../../src/ask-library/index.ts";
import { OVERCLAIM_FLAG, readRuns } from "../../src/grounding/index.ts";
import type { ChatModel, ChatRequest } from "../../src/llm.ts";
import { tempDir, writeText } from "../library/fixtures.ts";
import { openLibrary } from "../../src/library/index.ts";
import { corpus } from "../grounding/corpus.ts";

const SPACED_QUOTE = "Recall after one week was 72% in the spaced group and 55% in the massed group.";
const SLEEP_QUOTE = "Participants who slept recalled 9 more word pairs than participants who stayed awake.";
const RETRIEVAL_QUOTE = "Pupils who answered questions at the start of lessons scored 12 points higher at the end of term than pupils who only re-read their notes.";
const QUESTION = "Does spaced practice improve recall after one week?";

type Sentence = { sentence: string; workId: number; passage: string; quote: string };

/** A model that returns the next fixed reply and keeps every request it was sent. */
function fake(...replies: { answered: boolean; sentences: Sentence[] }[]): ChatModel & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return {
    provider: "fake",
    model: "fixed",
    remote: false,
    requests,
    async complete(req) {
      requests.push(req);
      return JSON.stringify(replies[Math.min(requests.length - 1, replies.length - 1)]);
    },
  };
}

test("a correct answer is kept, with the paper, page, section and quote of each sentence", async () => {
  const c = await corpus();
  const model = fake({ answered: true, sentences: [{ sentence: "After a week, the spaced group recalled 72% and the massed group 55%.", workId: c.spaced, passage: "P3", quote: SPACED_QUOTE }] });
  const a = await askLibrary(c.lib, QUESTION, { model });
  assert.equal(a.found, true);
  assert.equal(a.sentences.length, 1);
  assert.equal(a.dropped.length, 0);
  assert.equal(a.answer, "After a week, the spaced group recalled 72% and the massed group 55%. [1]");
  const cite = a.citations[0]!;
  assert.deepEqual({ n: cite.n, workId: cite.workId, title: cite.title, passage: cite.passage, section: cite.section, basis: cite.basis, license: cite.license, source: cite.source }, { n: 1, workId: c.spaced, title: "Spacing study notes", passage: "P3", section: "Results", basis: "full text", license: "CC-BY-4.0", source: "test" });
  assert.equal(cite.quote, SPACED_QUOTE);
  assert.ok(cite.text.startsWith("Recall after one week"), "the whole paragraph is given, so the page can show the quote in it");
  assert.equal(a.coverage.basis, "full text");
  assert.equal(a.model, "fake:fixed");
  c.lib.close();
});

test("a quote from the wrong work is dropped as attribution drift, and the true sentence next to it is kept", async () => {
  const c = await corpus();
  const model = fake({
    answered: true,
    sentences: [
      { sentence: "The spaced group recalled 72% after a week.", workId: c.spaced, passage: "P3", quote: SPACED_QUOTE },
      // A true sentence from the sleep paper, cited to the spacing paper.
      { sentence: "Sleepers recalled 9 more word pairs.", workId: c.spaced, passage: "P3", quote: SLEEP_QUOTE },
    ],
  });
  const a = await askLibrary(c.lib, QUESTION, { model });
  assert.equal(a.found, true);
  assert.deepEqual(a.sentences.map((s) => s.text), ["The spaced group recalled 72% after a week."]);
  assert.equal(a.dropped.length, 1);
  const d = a.dropped[0]!;
  assert.equal(d.reason, "wrong-work");
  assert.equal(d.foundIn?.workId, c.sleep);
  assert.match(d.detail, /wrong work/);
  assert.ok(a.notes.some((n) => /could not be traced/.test(n)));
  c.lib.close();
});

test("a sentence with an invented number is dropped, whatever its quote", async () => {
  const c = await corpus();
  const model = fake({
    answered: true,
    sentences: [
      { sentence: "The spaced group recalled 82% after a week.", workId: c.spaced, passage: "P3", quote: SPACED_QUOTE },
      { sentence: "Rare words gained more from spacing.", workId: c.spaced, passage: "P3", quote: "The difference was larger for rare words than for common words." },
    ],
  });
  const a = await askLibrary(c.lib, QUESTION, { model });
  assert.equal(a.dropped.length, 1);
  assert.equal(a.dropped[0]!.reason, "number-not-in-passage");
  assert.match(a.dropped[0]!.detail, /82/);
  assert.deepEqual(a.sentences.map((s) => s.text), ["Rare words gained more from spacing."]);
  c.lib.close();
});

test("when nothing survives, the answer says the library does not answer, and shows the closest passages", async () => {
  const c = await corpus();
  const model = fake({ answered: true, sentences: [{ sentence: "Spacing tripled recall.", workId: c.spaced, passage: "P3", quote: "Spacing tripled recall for every learner in the sample." }] });
  const a = await askLibrary(c.lib, QUESTION, { model });
  assert.equal(a.found, false);
  assert.equal(a.answer, NO_ANSWER);
  assert.equal(a.sentences.length, 0);
  assert.equal(a.dropped[0]!.reason, "quote-not-found");
  assert.ok(a.closest.length > 0);
  assert.ok(a.closest[0]!.text.length > 0);
  assert.ok(a.runId.startsWith("run-"), "the run is logged even when the answer is empty");
  assert.equal(answerMarkdown(a), `${NO_ANSWER}\n`);

  // The model itself says the passages do not answer.
  const none = await askLibrary(c.lib, QUESTION, { model: fake({ answered: false, sentences: [] }) });
  assert.equal(none.found, false);
  assert.equal(none.answer, NO_ANSWER);
  assert.ok(none.closest.length > 0);
  c.lib.close();
});

test("a question about words that are nowhere in the library does not call the model", async () => {
  const c = await corpus();
  const model = fake({ answered: true, sentences: [] });
  const a = await askLibrary(c.lib, "Quantum chromodynamics?", { model });
  assert.equal(a.found, false);
  assert.equal(a.runId, "");
  assert.equal(model.requests.length, 0);
  c.lib.close();
});

test("licence rule: a fetched file is quoted only with a recorded licence; the user's own files and abstracts always are", async () => {
  const c = await corpus();
  // A file fetched from the network with no recorded licence, and a file the user attached themselves (also no licence).
  const fetched = c.lib.addWork({ title: "Quizzes in class", abstract: "Teachers asked pupils to answer short questions at the start of each lesson." }).id;
  const fetchedFile = await c.lib.attachFile(fetched, writeText(c.dir, "fetched.md", "# Quizzes\n\n## Abstract\n\nTeachers asked pupils to answer short questions at the start of each lesson.\n\n## Results\n\n" + RETRIEVAL_QUOTE + "\n"), { source: "europepmc" });
  const own = c.lib.addWork({ title: "My lab notes on pupils", abstract: "Notes on pupils and their weekly quizzes." }).id;
  await c.lib.attachFile(own, writeText(c.dir, "mine.md", "# Lab notes\n\n## Results\n\nEvery pupil who took the weekly quiz improved their spelling score within a month.\n"), { source: "file" });
  const question = "Did answering questions at the start of lessons raise scores for pupils?";

  const model = fake({
    answered: true,
    sentences: [
      { sentence: "Pupils who answered questions at the start of lessons scored 12 points higher.", workId: fetched, passage: "P3", quote: RETRIEVAL_QUOTE },
      { sentence: "Teachers asked pupils short questions at the start of each lesson.", workId: fetched, passage: "P2", quote: "Teachers asked pupils to answer short questions at the start of each lesson." },
      { sentence: "Pupils who took the weekly quiz improved their spelling.", workId: own, passage: "P2", quote: "Every pupil who took the weekly quiz improved their spelling score within a month." },
    ],
  });
  const a = await askLibrary(c.lib, question, { model, scope: { works: [fetched, own] } });
  const shown = model.requests[0]!.user;
  assert.ok(!shown.includes("scored 12 points higher at the end of term"), "unlicensed fetched full text never reaches the model");
  assert.ok(shown.includes("Teachers asked pupils to answer short questions"), "its abstract does");
  assert.ok(shown.includes("weekly quiz improved"), "the user's own file does");

  const lic = a.dropped.find((d) => d.reason === "not-licensed");
  assert.ok(lic, "dropped as not licensed");
  assert.equal(lic.workId, fetched);
  const abstract = a.citations.find((x) => x.workId === fetched)!;
  assert.equal(abstract.basis, "abstract");
  const mine = a.citations.find((x) => x.workId === own)!;
  assert.equal(mine.basis, "full text");
  assert.ok(a.coverage.chunksLeftOut > 0);
  assert.ok(a.coverage.worksAbstractOnly >= 1);
  assert.ok(a.notes.some((n) => /no recorded licence/.test(n)));
  const run = readRuns(c.lib).find((r) => r.id === a.runId)!;
  assert.equal(run.dropped.length, 1);
  assert.match(run.dropped[0]!.detail, /not licensed/i);

  // Once a licence is recorded, any kind lets the text be quoted; "open" mode needs a Creative Commons one.
  c.lib.setFileLicense(fetchedFile.fileId, "© Example Publisher 2021");
  const rights = fake({ answered: true, sentences: [{ sentence: "Pupils who answered questions scored 12 points higher.", workId: fetched, passage: "P3", quote: RETRIEVAL_QUOTE }] });
  const recorded = await askLibrary(c.lib, question, { model: rights, scope: { works: [fetched] } });
  assert.equal(recorded.found, true);
  const strict = await askLibrary(c.lib, question, { model: rights, scope: { works: [fetched] }, licensed: "open" });
  assert.equal(strict.found, false);
  assert.equal(strict.dropped[0]!.reason, "not-licensed");
  c.lib.close();
});

test("a work with an abstract and no file can be answered from its abstract, and the answer says so", async () => {
  const c = await corpus();
  const w = c.lib.addWork({ title: "A sleep review", abstract: "Across eleven trials, a night of sleep reduced forgetting of word lists compared with a night awake." }).id;
  const model = fake({ answered: true, sentences: [{ sentence: "Across eleven trials, sleep reduced forgetting.", workId: w, passage: "P2", quote: "Across eleven trials, a night of sleep reduced forgetting of word lists" }] });
  const a = await askLibrary(c.lib, "Does a night of sleep reduce forgetting of word lists?", { model, scope: { works: [w] } });
  assert.equal(a.found, true);
  assert.equal(a.citations[0]!.basis, "abstract");
  assert.equal(a.coverage.basis, "abstract");
  assert.ok(a.notes.some((n) => /abstracts only/.test(n)));
  c.lib.close();
});

test("the scope limits what the model is shown", async () => {
  const c = await corpus();
  c.lib.addToCollection(c.sleep, c.lib.ensureCollection("Sleep"));
  c.lib.addTag(c.spaced, "teaching");
  const word = "72% in the spaced group";

  const inCollection = fake({ answered: false, sentences: [] });
  await askLibrary(c.lib, "How well did the spaced group and the sleep group recall word pairs?", { model: inCollection, scope: { collection: "Sleep" } });
  assert.ok(!inCollection.requests[0]!.user.includes(word));
  assert.ok(inCollection.requests[0]!.user.includes("slept recalled 9"));

  const tagged = fake({ answered: false, sentences: [] });
  const a = await askLibrary(c.lib, "How well did the spaced group and the sleep group recall word pairs?", { model: tagged, scope: { tag: "teaching" } });
  assert.ok(tagged.requests[0]!.user.includes(word));
  assert.ok(!tagged.requests[0]!.user.includes("slept recalled 9"));
  assert.equal(a.coverage.worksInScope, 1);

  const empty = await askLibrary(c.lib, QUESTION, { model: tagged, scope: { tag: "nothing-has-this" } });
  assert.equal(empty.found, false);
  assert.equal(empty.coverage.worksInScope, 0);
  c.lib.close();
});

test("a follow-up in a thread sends the earlier turns to the model, grounds every new sentence again, and is saved", async () => {
  const c = await corpus();
  const model = fake(
    { answered: true, sentences: [{ sentence: "After a week the spaced group recalled 72% and the massed group 55%.", workId: c.spaced, passage: "P3", quote: SPACED_QUOTE }] },
    {
      answered: true,
      sentences: [
        { sentence: "Spacing helped most when the interval matched the delay before the test.", workId: c.spaced, passage: "P4", quote: "Spacing helped most when the interval between sessions matched the delay before the test" },
        // The model leans on the earlier answer and gets the work wrong.
        { sentence: "Sleep helped as well.", workId: c.spaced, passage: "P4", quote: SLEEP_QUOTE },
      ],
    },
  );
  const first = await askInThread(c.lib, QUESTION, { model });
  assert.ok(first.thread.id.startsWith("t-"));
  assert.equal(first.thread.turns.length, 1);

  const second = await askInThread(c.lib, "When did spacing help most?", { model, threadId: first.thread.id });
  assert.equal(second.thread.id, first.thread.id);
  const sent = model.requests[1]!.user;
  assert.ok(sent.includes(QUESTION), "the earlier question goes to the model");
  assert.ok(sent.includes("the spaced group recalled 72%"), "so does the earlier answer");
  assert.equal(second.turn.sentences.length, 1);
  assert.equal(second.turn.dropped[0]!.reason, "wrong-work", "a new sentence is checked again, whatever the earlier turns said");

  const saved = loadThread(c.lib, first.thread.id)!;
  assert.equal(saved.turns.length, 2);
  assert.equal(saved.title, QUESTION);
  assert.equal(saved.turns[1]!.runId, second.turn.runId);
  assert.deepEqual(listThreads(c.lib).map((t) => [t.id, t.turns]), [[first.thread.id, 2]]);
  assert.ok(existsSync(join(c.lib.dir, "threads", `${first.thread.id}.json`)));
  assert.deepEqual(readdirSync(join(c.lib.dir, "threads")), [`${first.thread.id}.json`]);

  // The run log says which conversation each run belonged to.
  const runs = readRuns(c.lib).filter((r) => r.tool === "ask-library");
  assert.deepEqual(runs.map((r) => (r.extra as { thread: string }).thread), [first.thread.id, first.thread.id]);

  await assert.rejects(askInThread(c.lib, "More?", { model, threadId: "t-20200101000000-abcdef" }), /Unknown conversation/);
  await assert.rejects(askInThread(c.lib, "More?", { model, threadId: "../../etc/passwd" }), /Unknown conversation/);
  assert.equal(loadThread(c.lib, "t-20200101000000-abcdef"), undefined);
  c.lib.close();
});

test("the run log gets one line per question, with the full prompt, the chunks shown and the sentences kept and dropped", async () => {
  const c = await corpus();
  const model = fake({
    answered: true,
    sentences: [
      { sentence: "The spaced group recalled 72% after a week.", workId: c.spaced, passage: "P3", quote: SPACED_QUOTE },
      { sentence: "Sleepers recalled 9 more word pairs.", workId: c.spaced, passage: "P3", quote: SLEEP_QUOTE },
    ],
  });
  const a = await askLibrary(c.lib, QUESTION, { model });
  const runs = readRuns(c.lib);
  assert.equal(runs.length, 1);
  const run = runs[0]!;
  assert.equal(run.id, a.runId);
  assert.equal(run.tool, "ask-library");
  assert.equal(run.provider, "fake");
  assert.equal(run.temperature, 0);
  assert.equal(run.query, QUESTION);
  assert.ok(run.chunks.length > 0);
  assert.ok(run.prompt!.includes(QUESTION) && run.prompt!.includes("Recall after one week"), "the prompt is kept in full");
  assert.equal(run.kept.length, 1);
  assert.equal(run.dropped.length, 1);
  assert.equal(run.dropped[0]!.reason, "wrong-work");
  c.lib.close();
});

test("the answer as Markdown has a citekey after each sentence, and the report spells out the sources", async () => {
  const c = await corpus();
  const model = fake({ answered: true, sentences: [{ sentence: "The spaced group recalled 72% after a week.", workId: c.spaced, passage: "P3", quote: SPACED_QUOTE }] });
  const a = await askLibrary(c.lib, QUESTION, { model });
  const key = c.lib.getWork(c.spaced)!.citekey;
  assert.ok(key);
  assert.equal(answerMarkdown(a), `The spaced group recalled 72% after a week. [@${key}]\n`);
  const report = answerReport(a);
  assert.match(report, /Spacing study notes/);
  assert.match(report, /> "Recall after one week/);
  c.lib.close();
});

test("an empty question is refused", async () => {
  const c = await corpus();
  await assert.rejects(askLibrary(c.lib, "   ", { model: fake({ answered: false, sentences: [] }) }), /Type a question/);
  c.lib.close();
});

const TRIAL_QUESTIONS = JSON.parse(readFileSync(new URL("../fixtures/corpus/gold-questions.json", import.meta.url), "utf8")) as {
  id: string;
  question: string;
  quotes: { paper: string; quote: string }[];
}[];

async function trialPapers() {
  const dir = tempDir("ask-wave2");
  const lib = openLibrary(dir);
  const ids = new Map<string, number>();
  for (const paper of ["paper-01", "paper-02", "paper-04", "paper-06"]) {
    const text = readFileSync(new URL(`../fixtures/corpus/${paper}.md`, import.meta.url), "utf8");
    const title = /^title: "(.*)"$/m.exec(text)![1]!;
    const id = lib.addWork({ title }).id;
    await lib.attachFile(id, writeText(dir, `${paper}.md`, text));
    ids.set(paper, id);
  }
  return { lib, ids };
}

const shownWorks = (req: ChatRequest) => [...new Set([...req.user.matchAll(/^\[work (\d+)\]/gm)].map((m) => Number(m[1])))];

test("wave-2 q22 sums the separate trial counts and cites both quotes", async () => {
  const { lib, ids } = await trialPapers();
  try {
    const q = TRIAL_QUESTIONS.find((entry) => entry.id === "q22")!;
    const sizes = ["240", "312"];
    const shown: number[] = [];
    const model: ChatModel = {
      provider: "fake", model: "wave2", remote: false,
      async complete(req) {
        const works = shownWorks(req);
        if (!works.length) {
          const total = shown.filter((id) => q.quotes.some((quote) => ids.get(quote.paper) === id)).map((id, i) => ({
            source: i + 1,
            count: Number(sizes[q.quotes.findIndex((quote) => ids.get(quote.paper) === id)]),
          }));
          assert.equal(total.length, 2);
          return JSON.stringify({ sentences: [{ text: "The combined total was 999.", sources: [1, 2] }], total });
        }
        assert.equal(works.length, 1, "a model request contains passages of one paper");
        const id = works[0]!;
        shown.push(id);
        const i = q.quotes.findIndex((quote) => ids.get(quote.paper) === id);
        if (i < 0) return JSON.stringify({ answered: false, sentences: [] });
        const quote = q.quotes[i]!.quote;
        assert.ok(req.user.includes(quote));
        return JSON.stringify({ answered: true, sentences: [{ sentence: `${sizes[i]} students were randomised.`, workId: id, passage: "", quote }] });
      },
    };
    const result = await askLibrary(lib, q.question, { model });
    assert.equal(result.found, true);
    assert.match(result.answer, /combined total is 552/);
    assert.doesNotMatch(result.answer, /999/);
    assert.deepEqual(result.sentences[0]!.cites, [1, 2]);
    assert.deepEqual(new Set(result.citations.map((c) => c.quote)), new Set(q.quotes.map((quote) => quote.quote)));
    assert.match(answerMarkdown(result).split(").")[1] ?? "", /\[@[^\]]+\] \[@[^\]]+\]/);
    assert.equal(readRuns(lib).filter((r) => r.tool === "ask-library").length, 1);
  } finally {
    lib.close();
  }
});

test("wave-2 q24 keeps both papers even though their funding quotes are identical", async () => {
  const { lib, ids } = await trialPapers();
  try {
    const q = TRIAL_QUESTIONS.find((entry) => entry.id === "q24")!;
    const model: ChatModel = {
      provider: "fake", model: "wave2", remote: false,
      async complete(req) {
        const works = shownWorks(req);
        if (!works.length) return JSON.stringify({
          sentences: [{ text: "The Halvorn Fund for Test Research funded Paper 01 and Paper 06.", sources: [1, 2] }],
        });
        assert.equal(works.length, 1);
        const workId = works[0]!;
        const evidence = q.quotes.find((quote) => ids.get(quote.paper) === workId);
        if (!evidence) return JSON.stringify({ answered: false, sentences: [] });
        assert.ok(req.user.includes(evidence.quote));
        return JSON.stringify({ answered: true, sentences: [{ workId, quote: evidence.quote, sentence: evidence.quote, passage: "" }] });
      },
    };
    const result = await askLibrary(lib, q.question, { model });
    assert.equal(result.found, true);
    assert.equal(result.sentences.length, 1);
    assert.match(result.answer, /Paper 01 and Paper 06/);
    assert.deepEqual(result.sentences[0]!.cites, [1, 2]);
    assert.deepEqual(new Set(result.citations.map((c) => c.workId)), new Set(q.quotes.map((quote) => ids.get(quote.paper))));
    assert.equal(result.sentences[0]!.flag, undefined);

    const one = await askLibrary(lib, q.question, { model, scope: { works: [ids.get("paper-01")!, ids.get("paper-04")!] } });
    assert.equal(one.found, true);
    assert.deepEqual(one.citations.map((c) => c.workId), [ids.get("paper-01")]);
    assert.match(one.answer, /Halvorn Fund/);
  } finally {
    lib.close();
  }
});

test("ask keeps an overclaim with a warning in the answer and export", async () => {
  const c = await corpus();
  try {
    const sentence = "Sustained improvement transferred to unrelated clinical tasks across different populations.";
    const model = fake({ answered: true, sentences: [{ sentence, workId: c.spaced, quote: SPACED_QUOTE, passage: "P3" }] });
    const result = await askLibrary(c.lib, QUESTION, { model });
    assert.equal(result.found, true);
    assert.equal(result.sentences[0]!.text, sentence);
    assert.equal(result.sentences[0]!.flag, OVERCLAIM_FLAG);
    assert.ok(result.answer.includes(OVERCLAIM_FLAG));
    assert.ok(answerMarkdown(result).includes(OVERCLAIM_FLAG));
  } finally {
    c.lib.close();
  }
});

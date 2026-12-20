import { test } from "node:test";
import assert from "node:assert/strict";
import { openLibrary } from "../../src/library/index.ts";
import type { ChatModel } from "../../src/llm.ts";
import { tempDir, writeText } from "../library/fixtures.ts";
import {
  buildGrid, findContradictions, gapsMarkdown, groupByTheme, makeNormaliser, parseCi, parseEffect, quoteStated, readGapSettings, saveGapSettings, statedFromMatrix, suggestGroups, themeOf,
  gridCsv, statedCsv, contradictionsCsv, type Matrix,
} from "../../src/index.ts";
import { CORPUS, corpusMatrix, limitationsOf, paperText } from "./corpus.ts";

const { matrix, works } = corpusMatrix();
const flat = (s: string) => s.replace(/\s+/g, " ");

// ---------- the grid ----------

test("grid counts per cell match the hand count on the corpus (design by years in fives)", () => {
  const g = buildGrid(matrix, works, [{ column: "design" }, { column: "year", bin: 5 }]);
  const count = (design: string, years: string) => g.cells.find((c) => c.labels[0] === design && c.labels[1] === years)!.count;
  // Years: 01 2024, 02 2025, 03 2023, 04 2022, 05 2024, 06 2025, 07 2021, 08 2025, 09 2026, 10 2023, 11 2025, 12 2026.
  assert.equal(count("cohort study", "2020–2024"), 3);
  assert.equal(count("cohort study", "2025–2029"), 1);
  assert.equal(count("randomised trial", "2020–2024"), 2);
  assert.equal(count("randomised trial", "2025–2029"), 1);
  assert.equal(count("cross-sectional study", "2020–2024"), 0);
  assert.equal(count("cross-sectional study", "2025–2029"), 2);
  assert.equal(count("qualitative study", "2020–2024"), 1);
  assert.equal(count("qualitative study", "2025–2029"), 0);
  assert.equal(count("simulation", "2020–2024"), 0);
  assert.equal(count("simulation", "2025–2029"), 1);
  assert.equal(count("systematic review", "2020–2024"), 0);
  assert.equal(count("systematic review", "2025–2029"), 1);
  assert.equal(g.cells.reduce((n, c) => n + c.count, 0), 12);
  assert.equal(g.counted, 12);
  assert.equal(g.unknown.length, 0);
});

test("cells with zero or one study are the candidate gaps, each with the works on its row and column", () => {
  const g = buildGrid(matrix, works, [{ column: "design" }, { column: "year", bin: 5 }]);
  assert.equal(g.gaps.length, 9);
  assert.deepEqual(g.gaps.filter((x) => x.count === 0).map((x) => x.labels.join(" × ")).sort(), ["cross-sectional study × 2020–2024", "qualitative study × 2025–2029", "simulation × 2020–2024", "systematic review × 2020–2024"]);
  const crossEarly = g.gaps.find((x) => x.labels.join() === "cross-sectional study,2020–2024")!;
  assert.deepEqual(crossEarly.along.find((a) => a.axis === "design")!.works.sort((a, b) => a - b), [8, 9]);
  assert.deepEqual(crossEarly.along.find((a) => a.axis === "Year")!.works.sort((a, b) => a - b), [1, 3, 4, 5, 7, 10]);
  const one = g.gaps.find((x) => x.labels.join() === "randomised trial,2025–2029")!;
  assert.equal(one.count, 1);
  assert.deepEqual(one.works, [2]);
});

test("the wording speaks about the matrix, never about the literature", () => {
  const g = buildGrid(matrix, works, [{ column: "design" }, { column: "year", bin: 5 }]);
  assert.equal(g.gaps.find((x) => x.count === 0)!.text.startsWith("No study in your matrix of 12 papers has: "), true);
  assert.equal(g.gaps.find((x) => x.count === 1)!.text.startsWith("Only one study in your matrix of 12 papers has: "), true);
  const all = JSON.stringify(g) + gapsMarkdown(matrix, works, { grid: g, stated: statedFromMatrix(matrix), contradictions: findContradictions(matrix, works) });
  assert.doesNotMatch(all, /in the literature/i);
});

test("unknown cells are counted apart: not found, dropped and not extracted are not placed in the grid", () => {
  // Comparator is "not found" for papers 08 and 10 in the gold matrix.
  const g = buildGrid(matrix, works, [{ column: "design" }, { column: "comparator" }]);
  assert.deepEqual(g.unknown.map((u) => u.workId).sort((a, b) => a - b), [8, 10]);
  assert.equal(g.counted, 10);
  assert.equal(g.cells.reduce((n, c) => n + c.count, 0), 10);
  assert.equal(g.unknown[0]!.missing[0]!.reason, "not found");
  assert.match(g.coverage, /10 of 12 papers/);

  const m2: Matrix = structuredClone(matrix);
  m2.rows["1"]!["comparator"] = { ...m2.rows["1"]!["comparator"]!, status: "dropped", value: "" };
  delete m2.rows["2"]!["comparator"];
  const g2 = buildGrid(m2, works, [{ column: "design" }, { column: "comparator" }]);
  const reasons = Object.fromEntries(g2.unknown.map((u) => [u.workId, u.missing[0]!.reason]));
  assert.equal(reasons[1], "dropped");
  assert.equal(reasons[2], "not extracted yet");
  assert.equal(g2.counted, 8);
});

test("cells you checked or edited count; a value you typed counts too", () => {
  const m2: Matrix = structuredClone(matrix);
  m2.rows["8"]!["comparator"] = { ...m2.rows["8"]!["comparator"]!, status: "edited by you", value: "usual schedule", quote: "" };
  const g = buildGrid(m2, works, [{ column: "design" }, { column: "comparator" }]);
  assert.deepEqual(g.unknown.map((u) => u.workId), [10]);
});

test("a gap lists the works that might fill it when a value is unknown", () => {
  const g = buildGrid(matrix, works, [{ column: "design" }, { column: "comparator" }]);
  // Paper 10 (qualitative) has no comparator: it might fill any qualitative cell.
  assert.ok(g.gaps.filter((x) => x.keys[0] === "qualitative study").every((x) => x.mightFill.includes(10)));
});

test("values are folded and a synonym list merges wordings", () => {
  const n = makeNormaliser([{ canonical: "students", aliases: ["undergraduates", "pupils"] }]);
  assert.equal(n("First-Year Undergraduates at Brackenmoor").label, "students");
  assert.equal(n("Year 10 pupils in the regional sample").key, n("students").key);
  const plain = makeNormaliser();
  assert.equal(plain("Randomised Trials").key, plain("randomised trial").key);
  assert.equal(plain("Cohort studies").key, plain("cohort study").key);
  assert.equal(plain("sleep hygiene").key !== plain("sleep extension").key, true);
});

test("three axes make a three-way grid; one axis or four are refused", () => {
  const g = buildGrid(matrix, works, [{ column: "design" }, { column: "year", bin: 5 }, { column: "follow-up" }]);
  assert.equal(g.axes.length, 3);
  assert.equal(g.cells.reduce((n, c) => n + c.count, 0), g.counted);
  assert.throws(() => buildGrid(matrix, works, [{ column: "design" }]), /two or three/);
  assert.throws(() => buildGrid(matrix, works, [{ column: "nope" }, { column: "design" }]), /no column/);
});

test("a grid too large to read is refused with a plain message", () => {
  const big: Matrix = { ...structuredClone(matrix), works: [], rows: {} };
  for (let w = 1; w <= 20; w++) {
    big.works.push(w);
    big.rows[String(w)] = Object.fromEntries(["design", "population", "outcome"].map((c) => [c, { ...matrix.rows["1"]!["design"]!, value: `${c} ${w}` }]));
  }
  assert.throws(() => buildGrid(big, works, [{ column: "design" }, { column: "population" }, { column: "outcome" }]), /8000 cells.*fewer different values/);
});

// ---------- stated by the authors ----------

test("stated items keep their quote, paper and place, and are cut from the checked quote", () => {
  const items = statedFromMatrix(matrix);
  assert.ok(items.length >= 12);
  for (const i of items) {
    assert.ok(i.quote, "every item has its quote");
    assert.equal(i.origin, "column");
    assert.ok(flat(paperText(i.workId)).includes(flat(i.quote)), `quote of paper ${i.workId} is in the paper`);
    assert.equal(i.text, i.quote);
  }
  const p1 = items.filter((i) => i.workId === 1);
  assert.equal(p1.length, 3);
  assert.deepEqual(p1.map((i) => i.theme), ["One place or group (may not generalise)", "Short follow-up", "Self-reported measures"]);
});

test("stated items are grouped by theme and the groups are labelled as the authors' words", () => {
  const groups = groupByTheme(statedFromMatrix(matrix));
  assert.ok(groups.length >= 3);
  assert.equal(groups.at(-1)!.theme === "Other" || groups.every((g) => g.theme !== "Other"), true);
  assert.equal(themeOf("Bedtimes were self-reported, and we had no device data to check them."), "Self-reported measures");
  assert.equal(themeOf("Nothing here fits a rule."), "Other");
});

test("a cell you typed is shown as your value with no quote; a dropped cell gives no item", () => {
  const m2: Matrix = structuredClone(matrix);
  const col = "limitations-stated-by-the-authors";
  m2.rows["3"]![col] = { ...m2.rows["3"]![col]!, status: "edited by you", value: "My own note about the small sample size.", quote: "" };
  m2.rows["4"]![col] = { ...m2.rows["4"]![col]!, status: "dropped", value: "" };
  const items = statedFromMatrix(m2);
  const mine = items.filter((i) => i.workId === 3);
  assert.equal(mine.length, 1);
  assert.equal(mine[0]!.quote, "");
  assert.equal(mine[0]!.status, "edited by you");
  assert.equal(items.some((i) => i.workId === 4), false);
});

test("future work is told apart from limitations", () => {
  const m2: Matrix = structuredClone(matrix);
  const col = "limitations-stated-by-the-authors";
  const text = "Future trials could measure sleep directly with wrist devices. The sample came from one college.";
  m2.rows["2"]![col] = { ...m2.rows["2"]![col]!, value: text, quote: text };
  const items = statedFromMatrix(m2).filter((i) => i.workId === 2);
  assert.deepEqual(items.map((i) => i.kind), ["future work", "limitation"]);
});

test("with no limitations column nothing is read from the matrix (the caller may quote them with a model)", () => {
  const m2: Matrix = { ...structuredClone(matrix), columns: matrix.columns.filter((c) => !/limitation/.test(c.id)) };
  assert.deepEqual(statedFromMatrix(m2), []);
});

test("a model's quoted limitations are kept only when the quote is in the paper", async () => {
  const dir = tempDir("gaps");
  const lib = openLibrary(dir);
  const p1 = lib.addWork({ title: /^title: "(.*)"$/m.exec(paperText(1))![1]!, doi: "10.0000/fictional.01", year: "2024", authors: ["A"] }).id;
  const p8 = lib.addWork({ title: /^title: "(.*)"$/m.exec(paperText(8))![1]!, doi: "10.0000/fictional.08", year: "2025", authors: ["B"] }).id;
  await lib.attachFile(p1, writeText(dir, "p1.md", paperText(1)), { source: "test" });
  await lib.attachFile(p8, writeText(dir, "p8.md", paperText(8)), { source: "test" });
  const m: Matrix = { ...structuredClone(matrix), id: "small", works: [p1, p8], rows: {}, columns: [] };
  const real = "The trial ran for one term only.";
  const fake: ChatModel = {
    provider: "fake", model: "fake-1", remote: false,
    async complete(req) {
      const title = /Paper: (.*)/.exec(req.user)![1]!;
      const items = title === lib.getWork(p1)!.title
        ? [{ kind: "limitation", text: "The trial ran for one term only.", quote: real, passage: "" }, { kind: "limitation", text: "The authors admit fraud in the data.", quote: "We admit that the data were made up by the team.", passage: "" }]
        : [{ kind: "future work", text: "A future survey could ask about bedtime on several days.", quote: "A future survey could ask about bedtime on several days", passage: "" }];
      return JSON.stringify({ items });
    },
  };
  const r = await quoteStated(lib, m, { model: fake });
  assert.equal(r.calls, 2);
  assert.equal(r.dropped, 1);
  assert.equal(r.items.length, 2);
  assert.equal(r.items.every((i) => i.origin === "quoted" && i.quote.length >= 20), true);
  assert.equal(r.items.some((i) => /fraud/.test(i.text)), false);
  assert.deepEqual(r.items.map((i) => i.kind), ["limitation", "future work"]);
  lib.close();
});

// ---------- stated and inferred gaps never share a list ----------

test("the report puts stated items and grid gaps under separate headings, and no stated sentence is in the grid part", () => {
  const grid = buildGrid(matrix, works, [{ column: "design" }, { column: "year", bin: 5 }]);
  const stated = statedFromMatrix(matrix);
  const md = gapsMarkdown(matrix, works, { grid, stated });
  const [before, after] = md.split("## Stated by the authors");
  assert.ok(after, "has a stated section");
  assert.match(before!, /## Gaps shown by the grid \(inferred from your matrix\)/);
  for (const i of stated) assert.equal(before!.includes(i.text), false);
  for (const g of grid.gaps) assert.equal(after!.includes(g.text), false);
  assert.equal("stated" in grid, false);
  assert.equal(grid.gaps.every((g) => !("quote" in g)), true);
  assert.match(statedCsv(stated, works), /^list,theme,kind/);
  assert.match(statedCsv(stated, works).split("\r\n")[1]!, /^Stated by the authors,/);
  assert.doesNotMatch(gridCsv(grid, works), /Stated by the authors/);
});

// ---------- contradictions ----------

test("effects are read as written: sign, words, ratios and intervals", () => {
  assert.deepEqual(parseEffect("4.2 points out of 100", "1.9 to 6.5"), { direction: "positive", estimate: 4.2, ci: [1.9, 6.5], ratio: false, clear: true });
  assert.equal(parseEffect("0.3 points", "-1.8 to 2.4").clear, false);
  assert.equal(parseEffect("2.6 grade points lower", "-3.9 to -1.3").direction, "negative");
  assert.equal(parseEffect("r = -0.22", "-0.27 to -0.17").direction, "negative");
  const rr = parseEffect("relative risk 1.6", "1.2 to 2.1");
  assert.equal(rr.ratio, true);
  assert.equal(rr.clear, true);
  assert.equal(parseEffect("odds ratio 0.8", "0.6 to 1.1").clear, false);
  assert.equal(parseEffect("mean difference 0.34 (95% CI -0.1 to 0.5)").ci?.[0], -0.1);
  assert.equal(parseEffect("not reported").direction, "unknown");
  assert.deepEqual(parseCi("95% CI 1.2–2.1"), [1.2, 2.1]);
  assert.equal(parseCi("no interval here"), null);
});

test("the corpus contradiction is found: paper 01 shows an effect, paper 02 shows none, same population and outcome", () => {
  const synonyms = [
    { canonical: "students of one course or college", aliases: ["first-year undergraduates at Brackenmoor Polytechnic", "students at Tamsin Valley College"] },
    { canonical: "exam score", aliases: ["score on the end-of-term exam, out of 100", "mean exam score across four subjects"] },
  ];
  const r = findContradictions(matrix, works, { synonyms });
  assert.deepEqual(r.needs, []);
  const g = r.groups.find((x) => x.pairs.length)!;
  assert.deepEqual(g.sides.map((s) => s.workId), [1, 2]);
  assert.equal(r.groups.filter((x) => x.pairs.length).length, 1);
  const [pair] = g.pairs;
  assert.equal(pair!.kind, "effect and none");
  assert.equal(pair!.a.quote, "4.2 points out of 100");
  assert.equal(pair!.b.quote, "The adjusted difference was 0.3 points");
  assert.ok(paperText(2).includes(pair!.b.quote));
  assert.match(pair!.text, /in your matrix of 12 papers/);
  assert.ok(pair!.a.context.some((c) => c.column === "intervention"), "the intervention is shown beside each side");
  assert.match(contradictionsCsv(r, works), /effect and none/);
});

test("opposite signs are found with a looser synonym list; unrelated outcomes are not mixed", () => {
  const synonyms = [{ canonical: "students", aliases: ["undergraduates", "students", "pupils"] }, { canonical: "exam result", aliases: ["exam"] }];
  const r = findContradictions(matrix, works, { synonyms });
  const kinds = r.groups.flatMap((g) => g.pairs.map((p) => [p.a.workId, p.b.workId, p.kind] as const));
  assert.ok(kinds.some(([a, b, k]) => a === 1 && b === 4 && k === "opposite"), "paper 01 (up) against paper 04 (down)");
  // Paper 03 measures recall, not exams, so it is not in the exam group.
  assert.equal(r.groups.every((g) => !g.sides.some((s) => s.workId === 3)), true);
});

test("without synonyms free-text values do not match, and the result says what is missing", () => {
  const r = findContradictions(matrix, works);
  assert.equal(r.groups.filter((g) => g.pairs.length).length, 0);
  const m2: Matrix = { ...structuredClone(matrix), columns: matrix.columns.filter((c) => c.id !== "population") };
  const r2 = findContradictions(m2, works);
  assert.deepEqual(r2.needs, ["population"]);
  assert.match(r2.coverage, /Choose a column for: population/);
});

test("papers whose effect is not known are left out, with the reason", () => {
  const r = findContradictions(matrix, works, { synonyms: [{ canonical: "x", aliases: ["students", "undergraduates"] }] });
  assert.ok(r.skipped.some((s) => s.workId === 10 && /effect is not known/.test(s.reason)));
});

// ---------- a model may only suggest ----------

test("suggested groups drop invented ids, repeats and one-item groups", async () => {
  const fake: ChatModel = {
    provider: "fake", model: "f", remote: false,
    async complete() {
      return JSON.stringify({ groups: [{ label: "Sample", ids: [0, 1, 99] }, { label: "Alone", ids: [2] }, { label: "Again", ids: [1, 2] }] });
    },
  };
  const out = await suggestGroups(fake, [{ id: 0, text: "small sample" }, { id: 1, text: "few participants" }, { id: 2, text: "one school" }], "limitations");
  assert.deepEqual(out, [{ label: "Sample", ids: [0, 1] }]);
});

// ---------- settings ----------

test("choices are kept per matrix in the workspace, and a broken file gives the defaults", () => {
  const dir = tempDir("gaps-settings");
  assert.deepEqual(readGapSettings(dir, "corpus").axes, []);
  saveGapSettings(dir, "corpus", { axes: [{ column: "design" }, { column: "year", bin: 5 }], synonyms: [{ canonical: "students", aliases: ["pupils"] }] });
  const s = readGapSettings(dir, "corpus");
  assert.equal(s.axes.length, 2);
  assert.equal(s.synonyms[0]!.canonical, "students");
  assert.throws(() => readGapSettings(dir, "../x"), /not a matrix id/);
});

test("the corpus folder is the one T17 wrote", () => {
  assert.ok(CORPUS.endsWith("corpus"));
  assert.ok(limitationsOf(8).startsWith("The survey covered one university"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { tableFromCsv, cellsOf, parseNumber, parseCsv } from "../src/tables.ts";
import { renderRefs, findStrayNumbers, sanitizeCitations, numbersIn } from "../src/refs.ts";
import { parseBib, shortCite } from "../src/bib.ts";

const csv = `Method,Accuracy (%),F1,Latency (ms)
Ours,84.3,0.812 ± 0.004,"1,204"
Baseline (BM25),79.1,0.770 ± 0.006,980
`;
const table = tableFromCsv("main", "results/main.csv", csv);
const cells = new Map(cellsOf(table).map((c) => [c.ref, c]));

test("csv parsing handles quotes and CRLF", () => {
  assert.deepEqual(parseCsv('a,"b, c"\r\n1,"say ""hi"""\r\n'), [["a", "b, c"], ["1", 'say "hi"']]);
});

test("cells get stable slug references", () => {
  assert.deepEqual([...cells.keys()], [
    "main.ours.accuracy", "main.ours.f1", "main.ours.latency_ms",
    "main.baseline_bm25.accuracy", "main.baseline_bm25.f1", "main.baseline_bm25.latency_ms",
  ]);
  assert.equal(cells.get("main.ours.latency_ms")!.value, 1204);
});

test("parseNumber keeps decimals and leading value", () => {
  assert.deepEqual(parseNumber("0.812 ± 0.004"), { value: 0.812, decimals: 3 });
  assert.deepEqual(parseNumber("84.3%"), { value: 84.3, decimals: 1 });
  assert.equal(parseNumber("<0.001").value, null);
  assert.equal(parseNumber("n/a").value, null);
});

test("refs render values and expressions deterministically", () => {
  const r = renderRefs(
    "Accuracy rose from {{main.baseline_bm25.accuracy}}% to {{main.ours.accuracy}}% (+{{main.ours.accuracy - main.baseline_bm25.accuracy}} points, {{pct(main.ours.accuracy, main.baseline_bm25.accuracy)}}% relative); F1 {{main.ours.f1}}.",
    cells,
  );
  assert.equal(r.errors.length, 0);
  assert.equal(r.text, "Accuracy rose from 79.1% to 84.3% (+5.2 points, 6.6% relative); F1 0.812 ± 0.004.");
});

test("unknown refs are reported, not guessed", () => {
  const r = renderRefs("See {{main.ours.recall}}.", cells);
  assert.equal(r.errors.length, 1);
  assert.match(r.text, /\[\?main\.ours\.recall\]/);
});

test("stray numbers are found; years, table refs and placeholders are ignored", () => {
  const notes = numbersIn("We recruited 42 participants.");
  const stray = findStrayNumbers("In 2024 we ran 42 trials (Table 2). Accuracy was 91.2% vs {{main.ours.accuracy}} [@smith2020].", notes);
  assert.deepEqual(stray.map((s) => [s.number, s.inNotes]), [["42", true], ["91.2%", false]]);
  assert.deepEqual(findStrayNumbers("The effect was significant (p < .001).", new Set()).map((s) => s.number), [".001"]);
});

test("unknown citation keys are dropped or become [citation needed]", () => {
  const r = sanitizeCitations("A [@smith2020; @ghost99]. B [@ghost99].", new Set(["smith2020"]));
  assert.equal(r.text, "A [@smith2020]. B [citation needed].");
  assert.deepEqual(r.unknown, ["ghost99", "ghost99"]);
});

test("bib parsing and short citations", () => {
  const bib = parseBib(`@article{smith2020, title={A {Study} of Things}, author={Smith, Jane and Lee, Kim and Park, Ann}, year=2020, journal="J. Things"}
  @inproceedings{lee2021,
    author = {Kim Lee and Jane Smith},
    title = {Other},
    booktitle = {Proc. X},
    year = {2021}
  }`);
  assert.equal(bib.length, 2);
  assert.equal(bib[0]!.title, "A Study of Things");
  assert.equal(shortCite(bib[0]!), "Smith et al., 2020");
  assert.equal(shortCite(bib[1]!), "Lee & Smith, 2021");
});

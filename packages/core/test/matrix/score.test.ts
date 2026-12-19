import { test } from "node:test";
import assert from "node:assert/strict";
import { compareValues, formatScore, parseCsvRows, parseGold, scoreMatrix } from "../../src/matrix/score.ts";
import { normalizeColumns, type ExtractedCell, type Matrix } from "../../src/matrix/index.ts";

test("values are compared by error type", () => {
  assert.equal(compareValues("Randomised controlled trial", "randomised controlled trial."), "equal");
  assert.equal(compareValues("72%", "72"), "equal");
  assert.equal(compareValues("1,200", "1200"), "equal");
  assert.equal(compareValues("yes", "Yes"), "equal");
  assert.equal(compareValues("randomised controlled trial, double blind", "randomised controlled trial"), "more");
  assert.equal(compareValues("0.34 (95% CI 0.12 to 0.56)", "0.34"), "more");
  assert.equal(compareValues("randomised trial", "randomised controlled trial"), "partial");
  assert.equal(compareValues("0.34", "0.34 (95% CI 0.12-0.56)"), "partial");
  assert.equal(compareValues("cohort study", "randomised controlled trial"), "deviating");
  assert.equal(compareValues("55", "72"), "deviating");
  assert.equal(compareValues("no", "yes"), "deviating");
});

const cell = (value: string, status: ExtractedCell["status"] = "extracted"): ExtractedCell => ({ value, quote: value ? "a quote of some length" : "", passage: "P1", section: "", page: 0, fileId: null, fileName: "", fromAbstract: false, source: "", license: "", status, reason: "", detail: "", flags: [], rejected: null, runId: "", time: "", history: [] });

test("every scoring category is counted per column, and there is no single accuracy number", () => {
  const columns = normalizeColumns([{ name: "Design" }, { name: "N", type: "number" }, { name: "Other" }]);
  const m: Matrix = {
    version: 1, id: "t", title: "t", created: "", updated: "", model: "", columns, works: [1, 2, 3, 4, 5, 6, 7],
    rows: {
      "1": { design: cell("randomised controlled trial"), n: cell("48") },
      "2": { design: cell("randomised controlled trial, double blind"), n: cell("55") },
      "3": { design: cell("randomised trial"), n: cell("", "not found") },
      "4": { design: cell("cohort"), n: cell("12") },
      "5": { design: cell("", "dropped"), n: cell("", "not found") },
      "6": { design: cell("case series"), n: cell("7") },
      "7": {},
    },
  };
  const gold = parseGold(`id,Design,N\r\n1,randomised controlled trial,48\r\n2,randomised controlled trial,54\r\n3,randomised controlled trial,60\r\n4,randomised controlled trial,not found\r\n5,"case, with comma",\r\n6,,\r\n7,cohort,12\r\n99,cohort,1\r\n`);
  const r = scoreMatrix(m, gold, (id) => [String(id)]);
  const by = Object.fromEntries(r.columns.map((c) => [c.name, c.counts]));
  assert.deepEqual({ ...by.Design }, { equal: 1, more: 1, partial: 1, deviating: 1, missed: 1, invented: 1, notFoundBoth: 0, notRun: 1 });
  assert.deepEqual({ ...by.N }, { equal: 1, more: 0, partial: 0, deviating: 1, missed: 1, invented: 2, notFoundBoth: 1, notRun: 1 });
  assert.equal(r.columnsWithoutGold.join(), "Other");
  assert.equal(r.unmatchedGoldRows, 1);
  assert.equal(r.totals.equal, 2);
  const text = formatScore(r);
  assert.match(text, /Design/);
  assert.ok(!/accuracy|%/i.test(text));
});

test("an exported matrix that was corrected by hand can be the gold file, and a work is matched by DOI or title", () => {
  const gold = parseGold(`work_id,title,doi,Design,Design (quote),Design (check)\r\n,Spacing trial,10.1000/trial,RCT,"some, quote",extracted\r\n`);
  assert.deepEqual(gold[0]!.keys, ["spacing trial", "10.1000/trial"]);
  assert.deepEqual(gold[0]!.values, { design: "RCT" });
  assert.deepEqual(parseCsvRows('a,"b ""c""",d\r\n"x\ny",,z\r\n'), [["a", 'b "c"', "d"], ["x\ny", "", "z"]]);
  assert.throws(() => parseGold("a,b\r\n1,2\r\n"), /names the work/);
});

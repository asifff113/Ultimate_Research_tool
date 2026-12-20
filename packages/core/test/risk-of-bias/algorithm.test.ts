import { test } from "node:test";
import assert from "node:assert/strict";
import { evalVariant, loadTool, listTools, variantOf, type AnswerValue, type DomainEval } from "../../src/risk-of-bias/index.ts";

// The published decision tables of RoB 2 (guidance of 22 August 2019, tables 4, 6, 8, 10, 12 and 14) written
// out by hand as rows, as an independent check of the decision trees in skills/risk-of-bias/rob2.json.
// "*" is any answer; sets are written "Y/PY/NI".

const rob2 = loadTool("rob2");
const robins = loadTool("robins-i");

type Row = [cells: string[], result: string];
const set = (s: string) => (s === "*" ? null : s.split("/"));
const matches = (row: Row, vals: string[]) => row[0].every((c, i) => set(c) === null || set(c)!.includes(vals[i]!));

function run(tool: typeof rob2, domain: string, variant: string, answers: Record<string, string>): DomainEval {
  const v = variantOf(tool, domain, { [domain]: variant });
  return evalVariant(tool, v, (q) => answers[q] as AnswerValue | undefined);
}

/** Every combination of the answers (the sets given per question) against a table: each row's combinations must give its result. */
function checkTable(tool: typeof rob2, domain: string, variant: string, qs: string[], sets: string[][], rows: Row[], requireCover = true, base: Record<string, string> = {}) {
  let covered = 0;
  const walk = (i: number, vals: string[]) => {
    if (i === qs.length) {
      const hits = rows.filter((r) => matches(r, vals));
      assert.ok(hits.length <= 1 || new Set(hits.map((h) => h[1])).size === 1, `rows overlap for ${vals.join(",")}`);
      if (!hits.length) return;
      covered++;
      const got = run(tool, domain, variant, { ...base, ...Object.fromEntries(qs.map((q, k) => [q, vals[k]!])) });
      assert.equal(got.status, "done", `${domain}/${variant} ${qs.join(",")} = ${vals.join(",")}: ${got.status}`);
      assert.equal(got.level, hits[0]![1], `${domain}/${variant} ${qs.join(",")} = ${vals.join(",")}`);
      return;
    }
    for (const x of sets[i]!) walk(i + 1, [...vals, x]);
  };
  walk(0, []);
  if (requireCover) assert.ok(covered > 0);
  return covered;
}

const YN = ["Y", "PY", "PN", "N", "NI"];
const YNA = ["NA", ...YN];

test("RoB 2 domain 1: every row of the randomization table, and the gap the flowchart fills", () => {
  const rows: Row[] = [
    [["Y/PY/NI", "Y/PY", "NI/N/PN"], "low"],
    [["Y/PY", "Y/PY", "Y/PY"], "some-concerns"],
    [["N/PN/NI", "Y/PY", "Y/PY"], "some-concerns"],
    [["*", "NI", "N/PN/NI"], "some-concerns"],
    [["*", "NI", "Y/PY"], "high"],
    [["*", "N/PN", "*"], "high"],
    // Not a row of the table, but the flowchart of the same guidance (figure 1): concealed, sequence not random -> some concerns.
    [["N/PN", "Y/PY", "N/PN/NI"], "some-concerns"],
  ];
  assert.equal(checkTable(rob2, "d1", "main", ["1.1", "1.2", "1.3"], [YN, YN, YN], rows), 125);
});

test("RoB 2 domain 2 (assignment): part 1, part 2 and how they combine", () => {
  // Part 1 rows: 2.1/2.2 aware? | 2.3 | 2.4 | 2.5
  const part1 = (a: string, b: string, c: string, d: string, e: string): string => {
    const aware = ![a, b].every((x) => x === "N" || x === "PN");
    if (!aware) return "low";
    if (c === "N" || c === "PN") return "low";
    if (c === "NI") return "some-concerns";
    if (d === "N" || d === "PN") return "some-concerns";
    return e === "Y" || e === "PY" ? "some-concerns" : "high";
  };
  // Written out as the table's rows instead (checks the helper above against the printed rows):
  const rows: Row[] = [
    [["N/PN", "N/PN", "NA", "NA", "NA"], "low"],
    [["Y/PY/NI", "*", "N/PN", "NA", "NA"], "low"],
    [["*", "Y/PY/NI", "N/PN", "NA", "NA"], "low"],
    [["Y/PY/NI", "*", "NI", "NA", "NA"], "some-concerns"],
    [["*", "Y/PY/NI", "NI", "NA", "NA"], "some-concerns"],
    [["Y/PY/NI", "*", "Y/PY", "N/PN", "NA"], "some-concerns"],
    [["*", "Y/PY/NI", "Y/PY", "N/PN", "NA"], "some-concerns"],
    [["Y/PY/NI", "*", "Y/PY", "Y/PY/NI", "Y/PY"], "some-concerns"],
    [["*", "Y/PY/NI", "Y/PY", "Y/PY/NI", "Y/PY"], "some-concerns"],
    [["Y/PY/NI", "*", "Y/PY", "Y/PY/NI", "N/PN/NI"], "high"],
    [["*", "Y/PY/NI", "Y/PY", "Y/PY/NI", "N/PN/NI"], "high"],
  ];
  // Part 2 is answered Y/PY (appropriate analysis) here, so the domain is the result of part 1.
  const qs = ["2.1", "2.2", "2.3", "2.4", "2.5"];
  let n = 0;
  const walk = (i: number, vals: string[]) => {
    if (i === 5) {
      const hits = rows.filter((r) => matches(r, vals));
      if (!hits.length) return;
      n++;
      assert.equal(hits[0]![1], part1(vals[0]!, vals[1]!, vals[2]!, vals[3]!, vals[4]!), vals.join(","));
      const got = run(rob2, "d2", "assignment", { ...Object.fromEntries(qs.map((q, k) => [q, vals[k]!])), "2.6": "Y" });
      assert.equal(got.level, hits[0]![1], vals.join(","));
      return;
    }
    for (const x of i < 2 ? YN : YNA) walk(i + 1, [...vals, x]);
  };
  walk(0, []);
  assert.ok(n > 100);
  // Part 2 rows: 2.6 | 2.7, with part 1 low
  const low = { "2.1": "N", "2.2": "N" };
  checkTable(rob2, "d2", "assignment", ["2.6", "2.7"], [YN, YNA], [
    [["Y/PY", "NA"], "low"],
    [["N/PN/NI", "N/PN"], "some-concerns"],
    [["N/PN/NI", "Y/PY/NI"], "high"],
  ].map(([c, r]) => [c, r] as Row), true, { "2.1": "N", "2.2": "N" });
  assert.equal(run(rob2, "d2", "assignment", { ...low, "2.6": "Y" }).level, "low");
  // Combining: some concerns in either part and not high in either -> some concerns; high in either -> high.
  assert.equal(run(rob2, "d2", "assignment", { ...low, "2.6": "N", "2.7": "N" }).level, "some-concerns");
  assert.equal(run(rob2, "d2", "assignment", { "2.1": "Y", "2.2": "N", "2.3": "NI", "2.6": "Y" }).level, "some-concerns");
  assert.equal(run(rob2, "d2", "assignment", { "2.1": "Y", "2.2": "N", "2.3": "NI", "2.6": "N", "2.7": "Y" }).level, "high");
  assert.equal(run(rob2, "d2", "assignment", { ...low, "2.6": "N", "2.7": "NI" }).level, "high");
});

test("RoB 2 domain 2 (adhering): every row of table 8", () => {
  const A = "N/PN/NA";
  const rows: Row[] = [
    [["N/PN", "N/PN", "NA", A, A, "NA"], "low"],
    [["Y/PY/NI", "*", "Y/PY/NA", A, A, "NA"], "low"],
    [["*", "Y/PY/NI", "Y/PY/NA", A, A, "NA"], "low"],
    [["N/PN", "N/PN", "NA", "Y/PY/NI", A, "Y/PY"], "some-concerns"],
    [["N/PN", "N/PN", "NA", A, "Y/PY/NI", "Y/PY"], "some-concerns"],
    [["Y/PY/NI", "*", "Y/PY/NA", "Y/PY/NI", A, "Y/PY"], "some-concerns"],
    [["*", "Y/PY/NI", "Y/PY/NA", "Y/PY/NI", A, "Y/PY"], "some-concerns"],
    [["Y/PY/NI", "*", "Y/PY/NA", A, "Y/PY/NI", "Y/PY"], "some-concerns"],
    [["*", "Y/PY/NI", "Y/PY/NA", A, "Y/PY/NI", "Y/PY"], "some-concerns"],
    [["Y/PY/NI", "*", "N/PN/NI", "*", "*", "Y/PY"], "some-concerns"],
    [["*", "Y/PY/NI", "N/PN/NI", "*", "*", "Y/PY"], "some-concerns"],
    [["N/PN", "N/PN", "NA", "Y/PY/NI", A, "N/PN/NI"], "high"],
    [["N/PN", "N/PN", "NA", A, "Y/PY/NI", "N/PN/NI"], "high"],
    [["Y/PY/NI", "*", "Y/PY/NA", "Y/PY/NI", A, "N/PN/NI"], "high"],
    [["*", "Y/PY/NI", "Y/PY/NA", "Y/PY/NI", A, "N/PN/NI"], "high"],
    [["Y/PY/NI", "*", "Y/PY/NA", A, "Y/PY/NI", "N/PN/NI"], "high"],
    [["*", "Y/PY/NI", "Y/PY/NA", A, "Y/PY/NI", "N/PN/NI"], "high"],
    [["Y/PY/NI", "*", "N/PN/NI", "*", "*", "N/PN/NI"], "high"],
    [["*", "Y/PY/NI", "N/PN/NI", "*", "*", "N/PN/NI"], "high"],
  ];
  const n = checkTable(rob2, "d2", "adhering", ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6"], [YN, YN, YNA, YNA, YNA, YNA], rows);
  assert.ok(n > 1000);
});

test("RoB 2 domain 3: every row of table 10", () => {
  const rows: Row[] = [
    [["Y/PY", "NA", "NA", "NA"], "low"],
    [["N/PN/NI", "Y/PY", "NA", "NA"], "low"],
    [["N/PN/NI", "N/PN", "N/PN", "NA"], "low"],
    [["N/PN/NI", "N/PN", "Y/PY/NI", "N/PN"], "some-concerns"],
    [["N/PN/NI", "N/PN", "Y/PY/NI", "Y/PY/NI"], "high"],
  ];
  assert.ok(checkTable(rob2, "d3", "main", ["3.1", "3.2", "3.3", "3.4"], [YN, YNA.filter((x) => x !== "NI"), YNA, YNA], rows) > 20);
});

test("RoB 2 domain 4: every row of table 12", () => {
  const rows: Row[] = [
    [["N/PN/NI", "N/PN", "N/PN", "NA", "NA"], "low"],
    [["N/PN/NI", "N/PN", "Y/PY/NI", "N/PN", "NA"], "low"],
    [["N/PN/NI", "N/PN", "Y/PY/NI", "Y/PY/NI", "N/PN"], "some-concerns"],
    [["N/PN/NI", "N/PN", "Y/PY/NI", "Y/PY/NI", "Y/PY/NI"], "high"],
    [["N/PN/NI", "NI", "N/PN", "NA", "NA"], "some-concerns"],
    [["N/PN/NI", "NI", "Y/PY/NI", "N/PN", "NA"], "some-concerns"],
    [["N/PN/NI", "NI", "Y/PY/NI", "Y/PY/NI", "N/PN"], "some-concerns"],
    [["N/PN/NI", "NI", "Y/PY/NI", "Y/PY/NI", "Y/PY/NI"], "high"],
    [["Y/PY", "*", "*", "*", "*"], "high"],
    [["*", "Y/PY", "*", "*", "*"], "high"],
  ];
  assert.ok(checkTable(rob2, "d4", "main", ["4.1", "4.2", "4.3", "4.4", "4.5"], [YN, YN, YNA, YNA, YNA], rows) > 200);
});

test("RoB 2 domain 5: every row of table 14", () => {
  const rows: Row[] = [
    [["Y/PY", "N/PN", "N/PN"], "low"],
    [["N/PN/NI", "N/PN", "N/PN"], "some-concerns"],
    [["*", "N/PN", "NI"], "some-concerns"],
    [["*", "NI", "N/PN"], "some-concerns"],
    [["*", "NI", "NI"], "some-concerns"],
    [["*", "Y/PY", "*"], "high"],
    [["*", "*", "Y/PY"], "high"],
  ];
  assert.equal(checkTable(rob2, "d5", "main", ["5.1", "5.2", "5.3"], [YN, YN, YN], rows), 125);
});

test("RoB 2 overall: worst domain; some concerns in several domains is a hint, not a result", async () => {
  const { evaluateAssessment, createAssessment, updateAssessment, confirmAnswer } = await import("../../src/risk-of-bias/index.ts");
  const { tempDir } = await import("../library/fixtures.ts");
  const dir = tempDir("rob");
  const a0 = createAssessment(dir, { workId: 1, tool: "rob2", outcome: "x" });
  const answers: Record<string, string> = {
    "d1:main:1.1": "Y", "d1:main:1.2": "Y", "d1:main:1.3": "N",
    "d2:assignment:2.1": "N", "d2:assignment:2.2": "N", "d2:assignment:2.6": "Y",
    "d3:main:3.1": "Y",
    "d4:main:4.1": "N", "d4:main:4.2": "NI", "d4:main:4.3": "N",
    "d5:main:5.2": "N", "d5:main:5.3": "N", "d5:main:5.1": "N",
  };
  const a = updateAssessment(dir, a0.id, (x) => {
    for (const [k, v] of Object.entries(answers)) confirmAnswer(rob2, x, k, { value: v as AnswerValue });
  });
  const e = evaluateAssessment(rob2, a);
  assert.deepEqual(e.domains.map((d) => d.level), ["low", "low", "low", "some-concerns", "some-concerns"]);
  assert.equal(e.overall.level, "some-concerns");
  assert.equal(e.overall.hints.length, 1);
  const b = updateAssessment(dir, a0.id, (x) => confirmAnswer(rob2, x, "d3:main:3.1", { value: "N" }));
  assert.equal(evaluateAssessment(rob2, b).overall.level, null, "an unanswered path leaves the overall judgement open");
});

// ---------- ROBINS-I V2 ----------

/** "1.1=Y 1.3=N -> low": rows written from the algorithm figures of the V2 tool for follow-up studies. */
const R = (s: string): [Record<string, string>, string] => {
  const [lhs, out] = s.split("->").map((x) => x.trim());
  return [Object.fromEntries(lhs!.split(/\s+/).map((p) => p.split("="))) as Record<string, string>, out!];
};

function rows(domain: string, variant: string, list: string[]) {
  for (const s of list) {
    const [answers, want] = R(s);
    const got = run(robins, domain, variant, answers);
    assert.equal(got.status, "done", `${domain}/${variant}: ${s} -> ${got.status} ${got.waiting.join(",")}`);
    assert.equal(got.level, want, `${domain}/${variant}: ${s}`);
  }
}

test("ROBINS-I V2 domain 1, variant A: every route of the algorithm figure", () => {
  rows("d1", "baseline", [
    "1.1=Y 1.3=N 1.2=Y 1.4=N -> low-except-confounding",
    "1.1=PY 1.3=NI 1.2=Y 1.4=PN -> low-except-confounding",
    "1.1=Y 1.3=N 1.2=Y 1.4=Y -> serious",
    "1.1=Y 1.3=N 1.2=WN 1.4=N -> moderate",
    "1.1=Y 1.3=N 1.2=WN 1.4=PY -> serious",
    "1.1=Y 1.3=N 1.2=SN -> serious",
    "1.1=Y 1.3=N 1.2=NI -> serious",
    "1.1=WN 1.3=N 1.2=Y 1.4=N -> moderate",
    "1.1=WN 1.3=PN 1.2=WN 1.4=Y -> serious",
    "1.1=WN 1.3=NI 1.2=SN -> serious",
    "1.1=SN 1.4=N -> serious",
    "1.1=NI 1.4=PN -> serious",
    "1.1=SN 1.4=Y -> critical",
    "1.1=Y 1.3=Y 1.4=Y -> critical",
    "1.1=WN 1.3=PY 1.4=Y -> critical",
    "1.1=Y 1.3=Y 1.4=N 1.2=Y -> serious",
    "1.1=Y 1.3=PY 1.4=PN 1.2=WN -> critical",
    "1.1=WN 1.3=Y 1.4=N 1.2=NI -> critical",
  ]);
});

test("ROBINS-I V2 domain 1, variant B (time-varying confounding)", () => {
  rows("d1", "time-varying", [
    "1.1=Y 1.2=Y 1.3=Y 1.5=N -> low-except-confounding",
    "1.1=Y 1.2=Y 1.3=Y 1.5=Y -> serious",
    "1.1=PY 1.2=Y 1.3=WN 1.5=N -> moderate",
    "1.1=Y 1.2=Y 1.3=SN -> serious",
    "1.1=Y 1.2=WN 1.3=Y 1.5=PN -> moderate",
    "1.1=Y 1.2=WN 1.3=WN 1.5=Y -> serious",
    "1.1=Y 1.2=WN 1.3=NI -> serious",
    "1.1=Y 1.2=SN 1.5=N -> serious",
    "1.1=Y 1.2=NI 1.5=Y -> critical",
    "1.1=N 1.4=Y -> critical",
    "1.1=NI 1.4=N 1.5=N -> serious",
    "1.1=PN 1.4=NI 1.5=Y -> critical",
  ]);
});

test("ROBINS-I V2 domain 2", () => {
  rows("d2", "main", [
    "2.1=N 2.3=Y 2.4=N 2.5=Y -> low",
    "2.1=PN 2.3=PY 2.4=PN 2.5=WN -> moderate",
    "2.1=N 2.3=Y 2.4=N 2.5=NI -> moderate",
    "2.1=N 2.3=Y 2.4=N 2.5=SN -> serious",
    "2.1=N 2.3=Y 2.4=WY 2.5=Y -> moderate",
    "2.1=N 2.3=Y 2.4=NI 2.5=WN -> serious",
    "2.1=N 2.3=Y 2.4=SY -> serious",
    "2.1=N 2.3=N 2.4=N 2.5=Y -> moderate",
    "2.1=N 2.3=NI 2.4=PN 2.5=SN -> serious",
    "2.1=N 2.3=N 2.4=WY 2.5=Y -> moderate",
    "2.1=N 2.3=N 2.4=NI 2.5=WN -> serious",
    "2.1=N 2.3=N 2.4=SY -> critical",
    "2.1=Y 2.2=SY -> critical",
    "2.1=PY 2.2=WY 2.4=SY -> critical",
    "2.1=NI 2.2=N 2.4=WY -> serious",
    "2.1=Y 2.2=NI 2.4=N -> serious",
  ]);
});

test("ROBINS-I V2 domain 3: three parts, then the severity questions", () => {
  const base = "3.1=N 3.3=Y 3.5=N";
  rows("d3", "main", [
    `${base} -> low`,
    "3.1=N 3.3=NA 3.5=N -> low",
    "3.1=NI 3.3=Y 3.5=N -> moderate",
    "3.1=Y 3.2=N 3.3=Y 3.5=N -> low",
    "3.1=Y 3.2=NI 3.3=Y 3.5=N -> moderate",
    "3.1=N 3.3=NI 3.5=N -> moderate",
    "3.1=N 3.3=N 3.4=Y 3.5=N -> moderate",
    "3.1=N 3.3=N 3.4=NI 3.5=N -> moderate",
    "3.1=N 3.3=Y 3.5=NI -> moderate",
    "3.1=N 3.3=Y 3.5=Y 3.6=N -> low",
    "3.1=N 3.3=Y 3.5=Y 3.6=NI -> moderate",
    "3.1=N 3.3=Y 3.5=Y 3.6=Y 3.7=N -> moderate",
    "3.1=N 3.3=Y 3.5=Y 3.6=Y 3.7=NI -> moderate",
    // at least one part serious -> 3.8 to 3.10 decide
    "3.1=Y 3.2=Y 3.3=Y 3.5=N 3.8=Y -> moderate",
    "3.1=Y 3.2=Y 3.3=Y 3.5=N 3.8=N 3.9=Y -> moderate",
    "3.1=Y 3.2=Y 3.3=Y 3.5=N 3.8=NI 3.9=N 3.10=N -> serious",
    "3.1=N 3.3=N 3.4=N 3.5=N 3.8=N 3.9=NI 3.10=NI -> serious",
    "3.1=N 3.3=Y 3.5=Y 3.6=Y 3.7=Y 3.8=N 3.9=N 3.10=Y -> critical",
  ]);
});

test("ROBINS-I V2 domain 4: both variants and how the two parts combine", () => {
  rows("d4", "assignment", [
    "4.1=N 4.5=Y -> low",
    "4.1=N 4.5=WN -> moderate",
    "4.1=N 4.5=SN -> serious",
    "4.1=NI 4.5=Y -> moderate",
    "4.1=Y 4.2=N 4.3=NI 4.5=Y -> low",
    "4.1=Y 4.2=Y 4.3=N 4.4=N 4.5=Y -> moderate",
    "4.1=Y 4.2=NA 4.3=PY 4.4=Y 4.5=Y -> serious",
    "4.1=Y 4.2=Y 4.3=Y 4.4=NI 4.5=WN -> serious",
    "4.1=PY 4.2=Y 4.3=N 4.4=Y 4.5=SN -> critical",
    "4.1=NI 4.5=SN -> serious",
    "4.1=N 4.5=NI -> moderate",
  ]);
  rows("d4", "adhering", [
    "4.1=Y -> low",
    "4.1=N 4.2=N -> low",
    "4.1=NI 4.2=Y 4.3=Y -> moderate",
    "4.1=PN 4.2=NI 4.3=NI -> serious",
    "4.1=N 4.2=PY 4.3=N -> serious",
  ]);
});

test("ROBINS-I V2 domain 5 has no shipped algorithm: the judgement is yours", async () => {
  const e = run(robins, "d5", "main", { "5.1": "Y" });
  assert.equal(e.status, "manual");
  const { evaluateAssessment, createAssessment, updateAssessment, setOverride } = await import("../../src/risk-of-bias/index.ts");
  const { tempDir } = await import("../library/fixtures.ts");
  const dir = tempDir("rob");
  const a0 = createAssessment(dir, { workId: 1, tool: "robins-i" });
  const a = updateAssessment(dir, a0.id, (x) => setOverride(robins, x, "d5", "moderate", "Judged from the report of missing data."));
  const ev = evaluateAssessment(robins, a);
  assert.equal(ev.domains.find((d) => d.domain === "d5")!.level, "moderate");
  assert.throws(() => setOverride(robins, a, "d5", "moderate", " "), /reason/);
});

test("ROBINS-I V2 domain 6", () => {
  rows("d6", "main", [
    "6.1=Y -> serious",
    "6.1=N 6.2=N -> low",
    "6.1=PN 6.2=Y 6.3=N -> low",
    "6.1=N 6.2=NI 6.3=WY -> moderate",
    "6.1=N 6.2=Y 6.3=NI -> moderate",
    "6.1=N 6.2=Y 6.3=SY -> serious",
    "6.1=NI 6.2=N -> moderate",
    "6.1=NI 6.2=Y 6.3=N -> moderate",
    "6.1=NI 6.2=Y 6.3=WY -> moderate",
    "6.1=NI 6.2=NI 6.3=NI -> moderate",
    "6.1=NI 6.2=Y 6.3=SY -> serious",
  ]);
});

test("ROBINS-I V2 domain 7", () => {
  rows("d7", "main", [
    "7.1=Y -> low",
    "7.1=N 7.2=N 7.3=N 7.4=N -> low",
    "7.1=NI 7.2=N 7.3=PN 7.4=NA -> low",
    "7.1=N 7.2=NI 7.3=N 7.4=N -> moderate",
    "7.1=N 7.2=NI 7.3=NI 7.4=N -> moderate",
    "7.1=N 7.2=Y 7.3=N 7.4=N -> serious",
    "7.1=N 7.2=NI 7.3=PY 7.4=NI -> serious",
    "7.1=N 7.2=NI 7.3=NI 7.4=NI -> serious",
    "7.1=N 7.2=Y 7.3=PY 7.4=N -> critical",
    "7.1=PN 7.2=Y 7.3=Y 7.4=Y -> critical",
  ]);
});

test("ROBINS-I V2 overall: worst domain; several moderate or serious domains are a hint", async () => {
  const { evaluateAssessment, createAssessment, updateAssessment, confirmAnswer, setOverride } = await import("../../src/risk-of-bias/index.ts");
  const { tempDir } = await import("../library/fixtures.ts");
  const dir = tempDir("rob");
  const a0 = createAssessment(dir, { workId: 2, tool: "robins-i", variants: { d1: "baseline", d4: "adhering" } });
  const a = updateAssessment(dir, a0.id, (x) => {
    const put = (k: string, v: string) => confirmAnswer(robins, x, k, { value: v as AnswerValue });
    for (const [k, v] of Object.entries({ "1.1": "Y", "1.3": "N", "1.2": "Y", "1.4": "N" })) put(`d1:baseline:${k}`, v);
    for (const [k, v] of Object.entries({ "2.1": "N", "2.3": "Y", "2.4": "N", "2.5": "WN" })) put(`d2:main:${k}`, v);
    for (const [k, v] of Object.entries({ "3.1": "N", "3.3": "Y", "3.5": "N" })) put(`d3:main:${k}`, v);
    put("d4:adhering:4.1", "N"); put("d4:adhering:4.2", "Y"); put("d4:adhering:4.3", "Y");
    for (const [k, v] of Object.entries({ "6.1": "N", "6.2": "NI", "6.3": "WY" })) put(`d6:main:${k}`, v);
    put("d7:main:7.1", "Y");
    setOverride(robins, x, "d5", "low", "Complete follow-up reported.");
  });
  const e = evaluateAssessment(robins, a);
  assert.deepEqual(e.domains.map((d) => d.level), ["low-except-confounding", "moderate", "low", "moderate", "low", "moderate", "low"]);
  assert.equal(e.overall.level, "moderate");
  assert.equal(e.overall.hints.length, 1, "three moderate domains: the guidance says this can add up to serious");
  assert.equal(e.overall.override, null);
});

// ---------- the data itself ----------

test("every decision path of every tool is walked: each branch is taken, and only 'not applicable' has no rule", () => {
  for (const tool of listTools()) {
    for (const d of tool.domains) {
      for (const v of d.variants) {
        if (v.manual) continue;
        const taken = new Set<string>();
        let leaves = 0;
        const levels = new Set<string>();
        const answersOf = (q: string) => v.questions.find((x) => x.id === q)!.answers;
        const go = (given: Record<string, AnswerValue>, depth: number) => {
          assert.ok(depth < 40);
          const ev = evalVariant(tool, v, (q) => given[q]);
          for (const p of ev.parts) for (const t of p.trail) taken.add(`${p.part}/${t}`);
          if (ev.status === "done") {
            leaves++;
            levels.add(ev.level!);
            return;
          }
          if (ev.status === "invalid") {
            assert.equal(ev.invalid!.answer, "NA", `${tool.id} ${d.id}/${v.id}: ${ev.invalid!.question}=${ev.invalid!.answer} has no rule`);
            return;
          }
          const q = ev.waiting[0]!;
          for (const a of answersOf(q)) go({ ...given, [q]: a }, depth + 1);
        };
        go({}, 0);
        const all = v.parts.flatMap((p) => Object.entries(p.nodes).flatMap(([nid, node]) => node.branches.map((_, i) => `${p.id}/${nid}#${i}`)));
        const missing = all.filter((b) => !taken.has(b));
        assert.deepEqual(missing, [], `${tool.id} ${d.id}/${v.id}: branches never taken`);
        assert.ok(leaves >= 2);
        for (const l of levels) assert.ok(tool.levels.some((x) => x.id === l));
      }
    }
  }
});

test("the shipped definitions hold no question text: only ids, answer codes, names and our own notes", () => {
  for (const tool of listTools()) {
    for (const d of tool.domains) for (const v of d.variants) for (const q of v.questions) assert.deepEqual(Object.keys(q).sort(), ["answers", "id"]);
  }
});

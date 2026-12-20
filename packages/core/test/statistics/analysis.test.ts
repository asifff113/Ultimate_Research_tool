import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initProject } from "../../src/scaffold.ts";
import { loadProject } from "../../src/project.ts";
import { readDataset, runDescribe, runMeta, runTest } from "../../src/statistics/analysis.ts";
import { saveAnalysis } from "../../src/statistics/save.ts";
import { BCG_CSV, NORMAND_CSV } from "./data.ts";

const BCG_MAP = { a: "tpos", b: "tneg", c: "cpos", d: "cneg" };

function paper() {
  const dir = mkdtempSync(join(tmpdir(), "urt-stats-"));
  initProject(dir, { title: "Stats paper", provider: "ollama", model: "x" });
  return dir;
}

const GROUPS = "arm,score,age\nA,5.1,30\nA,4.9,31\nA,6.2,29\nA,5.8,40\nA,6.0,35\nA,,33\nB,4.2,28\nB,4.8,35\nB,5.0,37\nB,4.4,33\nB,5.2,31\nB,4.6,30\nC,7.0,44\nC,7.5,40\nC,6.8,39\nC,7.2,46\n";

test("describe: numeric columns get n, missing, mean, SD, median and quartiles; text columns get counts", () => {
  const a = runDescribe(readDataset(GROUPS));
  const score = a.result.variables.find((v) => v.name === "score");
  assert.ok(score && score.type === "numeric");
  assert.equal(score!.n, 15);
  assert.equal(score!.missing, 1);
  const arm = a.result.variables.find((v) => v.name === "arm");
  assert.ok(arm && arm.type === "categorical");
  assert.equal(arm!.levels[0]!.count, 6);
  assert.deepEqual(a.table.header.slice(0, 4), ["variable", "n", "missing", "mean"]);
  assert.equal(a.name, "descriptives");
  const by = runDescribe(readDataset(GROUPS), { columns: ["score"], by: "arm" });
  assert.equal(by.result.variables.length, 3);
  assert.deepEqual(by.table.rows.map((r) => r[0]), ["score A", "score B", "score C"]);
});

test("a test is never chosen silently: a missing or wrong test is an error that lists the options", () => {
  const ds = readDataset(GROUPS);
  assert.throws(() => runTest(ds, { test: undefined as never }), /Unknown test/);
  assert.throws(() => runTest(ds, { test: "welch", value: "score", group: "arm" }), /exactly 2 groups.*\(A, B, C\)/);
  assert.throws(() => runTest(ds, { test: "welch", value: "nope", group: "arm" }), /no column "nope".*The columns are: arm, score, age/);
});

test("Welch test on two groups: names the test, gives the checks, drops the empty cell and says so", () => {
  const ds = readDataset(GROUPS.split("\n").filter((l) => !l.startsWith("C,")).join("\n"));
  const a = runTest(ds, { test: "welch", value: "score", group: "arm" });
  assert.equal(a.result.test, "Welch's t test");
  assert.ok(a.result.assumptions.length >= 2);
  assert.ok(a.result.assumptions.every((c) => c.group === "A" || c.group === "B"));
  assert.ok(a.warnings.some((w) => w.includes("1 row(s) were left out")));
  assert.equal(a.table.rows[0]![0], "test");
  assert.equal(a.name, "welch_score_by_arm");
  assert.equal((a.record as { test: string }).test, "Welch's t test");
});

test("ANOVA, Kruskal-Wallis and Welch's ANOVA run on three groups", () => {
  const ds = readDataset(GROUPS);
  for (const t of ["anova", "welch-anova", "kruskal"] as const) {
    const a = runTest(ds, { test: t, value: "score", group: "arm" });
    assert.ok(a.result.p < 0.01, t);
    assert.ok(a.summary[0]!.includes(a.result.test));
  }
});

test("correlation and the chi-square / Fisher tests read pairs and categories from the columns", () => {
  const ds = readDataset(GROUPS);
  const p = runTest(ds, { test: "pearson", x: "score", y: "age" });
  assert.equal(p.result.test, "Pearson correlation");
  assert.equal(p.result.n[0], 15);
  const cat = readDataset("grp,out\nA,yes\nA,yes\nA,no\nB,no\nB,no\nB,yes\nB,no\nA,yes\n");
  assert.equal(runTest(cat, { test: "chi-square", x: "grp", y: "out" }).result.test, "Chi-square test of independence");
  const f = runTest(cat, { test: "fisher", x: "grp", y: "out" });
  assert.equal(f.result.test, "Fisher's exact test");
  assert.throws(() => runTest(readDataset(GROUPS), { test: "fisher", x: "arm", y: "arm" }), /exactly 2 levels/);
});

test("meta-analysis from a CSV reproduces the published BCG REML result and writes a citable table", () => {
  const a = runMeta(readDataset(BCG_CSV), { measure: "RR", columns: BCG_MAP, label: "trial", predictionDf: "z" });
  const pooled = a.result.pooled;
  assert.ok(Math.abs(pooled.estimate - -0.7145) < 1e-4);
  assert.equal(a.name, "metaanalysis");
  const rowNames = a.table.rows.map((r) => r[0]);
  for (const r of ["pooled", "prediction", "heterogeneity", "egger"]) assert.ok(rowNames.includes(r), r);
  const pooledRow = a.table.rows.find((r) => r[0] === "pooled")!;
  assert.equal(pooledRow[a.table.header.indexOf("estimate")], "-0.7145");
  assert.equal(pooledRow[a.table.header.indexOf("ratio")], "0.4894");
  assert.equal(a.figures.map((f) => f.name).join(), "forest,funnel");
  assert.ok((a.record.options as { tauMethod: string }).tauMethod === "REML");
  assert.ok(a.summary[0]!.startsWith("Random-effects pooled risk ratio: 0.489"));
});

test("meta-analysis of mean differences names the variance form, and ready-made effects work", () => {
  const map = { m1: "m1i", sd1: "sd1i", n1: "n1i", m2: "m2i", sd2: "sd2i", n2: "n2i" };
  const md = runMeta(readDataset(NORMAND_CSV), { measure: "MD", columns: map, label: "source" });
  assert.ok(Math.abs(md.result.pooled.estimate - -15.106) < 1e-3);
  assert.equal((md.record.options as { variance: string }).variance, "unequal");
  assert.equal(md.figures.length, 1); // 9 studies: no funnel plot
  assert.ok(md.warnings.some((w) => w.includes("at least 10")));
  const pooledVar = runMeta(readDataset(NORMAND_CSV), { measure: "MD", columns: map, variance: "pooled" });
  assert.equal((pooledVar.record.options as { variance: string }).variance, "pooled");
  assert.notEqual(pooledVar.result.pooled.estimate, md.result.pooled.estimate);
  const gen = runMeta(readDataset("study,es,se\nA,0.2,0.1\nB,0.4,0.15\nC,0.1,0.2\n"), { measure: "GEN", columns: { yi: "es", sei: "se" }, label: "study", model: "fixed" });
  assert.equal(gen.result.pooled.k, 3);
  assert.equal(gen.result.pooled.tauMethod, null);
});

test("HKSJ on one row is refused, a missing column is explained, and rows with empty cells are listed", () => {
  const one = readDataset("study,es,se\nA,0.2,0.1\n");
  assert.throws(() => runMeta(one, { measure: "GEN", columns: { yi: "es", sei: "se" }, ci: "hksj" }), /at least 2 studies/);
  assert.throws(() => runMeta(readDataset(BCG_CSV), { measure: "RR", columns: { a: "tpos" } }), /Choose the column for c/);
  const gap = runMeta(readDataset("study,es,se\nA,0.2,0.1\nB,,0.15\nC,0.1,0.2\n"), { measure: "GEN", columns: { yi: "es", sei: "se" } });
  assert.equal(gap.result.pooled.k, 2);
  assert.ok(gap.warnings.some((w) => w.includes("row 3")));
});

test("subgroups and leave-one-out add their rows to the table", () => {
  const a = runMeta(readDataset(BCG_CSV), { measure: "OR", columns: BCG_MAP, label: "trial", subgroup: "alloc", leaveOneOut: true });
  const names = a.table.rows.map((r) => r[0]);
  assert.ok(names.includes("subgroup random") && names.includes("subgroup difference"));
  assert.equal(names.filter((n) => n!.startsWith("without ")).length, 13);
});

test("saving writes results/, the figures and a method record, and the writer's own loader can cite the cells", () => {
  const dir = paper();
  try {
    const a = runMeta(readDataset(BCG_CSV), { measure: "RR", columns: BCG_MAP, label: "trial" });
    const saved = saveAnalysis(dir, a);
    assert.deepEqual(saved.files, ["results/metaanalysis.csv", "out/figures/metaanalysis-forest.svg", "out/figures/metaanalysis-funnel.svg", "results/metaanalysis.json"]);
    assert.equal(saved.replaced, false);
    assert.ok(saved.refs.includes("{{metaanalysis.pooled.estimate}}"));
    assert.ok(existsSync(join(dir, "out/figures/metaanalysis-forest.svg")));
    const record = JSON.parse(readFileSync(join(dir, "results/metaanalysis.json"), "utf8"));
    assert.equal(record.options.tauMethod, "REML");
    assert.equal(record.options.measure, "RR");
    assert.ok(record.method.includes("REML"));
    const p = loadProject(dir);
    assert.equal(p.cells.get("metaanalysis.pooled.estimate")!.raw, "-0.7145");
    assert.equal(p.cells.get("metaanalysis.pooled.ratio_lower")!.raw, "0.3441");
    assert.equal(p.cells.get("metaanalysis.heterogeneity.i2")!.raw, "92.22");
    assert.ok(p.cells.has("metaanalysis.study_aronson_1948.weight"));
    assert.equal(saveAnalysis(dir, a).replaced, true);
    const t = saveAnalysis(dir, runTest(readDataset(GROUPS), { test: "kruskal", value: "score", group: "arm" }), { name: "Score by arm" });
    assert.equal(t.files[0], "results/score_by_arm.csv");
    assert.ok(loadProject(dir).cells.has("score_by_arm.test.p"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saving outside a paper folder is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-stats-"));
  try {
    assert.throws(() => saveAnalysis(dir, runDescribe(readDataset(GROUPS))), /not a paper folder/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

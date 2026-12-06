import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, type Project } from "../src/project.ts";
import { FigureSpec, loadFigureSpecs, rejectedRequests, CHART_TYPES, type FigureSpecInput } from "../src/figures.ts";
import { analyseTable, headerParts, inferSpecs, parseP, describeSample, tCritical95, resolveFigure } from "../src/figure-data.ts";
import { validateFigure, validateAll, hasErrors } from "../src/figure-rules.ts";
import { renderFigureSvg, starsFor } from "../src/figure-render.ts";
import { FIGURE_PROFILES, findProfile, profileWidth, profileFileName, describeProfile, CHECK_SITE } from "../src/figure-profiles.ts";
import { buildCaption, altDiffersFromCaption, sourceCsv } from "../src/figure-caption.ts";
import { chooseChart, proposeTitle } from "../src/figure-model.ts";
import { buildFigurePlan, citeFigures, figuresCited, writeFigureFiles, figureStatementLine, captionDisclosure } from "../src/figure-export.ts";
import { figureFlags } from "../src/figure-checks.ts";
import { toMarkdown, toLatex, toDocx, paperHtml, disclosure } from "../src/export.ts";
import { OKABE_ITO, SERIES_COLORS } from "../src/svg.ts";
import type { ChatModel } from "../src/llm.ts";
import type { Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const demoDir = join(here, "..", "..", "..", "examples", "figure-demo");
const goldenDir = join(here, "golden", "figures");
const demo = loadProject(demoDir);
const specs = loadFigureSpecs(demoDir).specs;
const spec = (id: string) => specs.find((s) => s.id === id)!;

/** A copy of the demo in a temporary folder, so a test can change its files. */
function copyDemo(change?: (dir: string) => void): { p: Project; dir: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "urt-fig-"));
  cpSync(demoDir, dir, { recursive: true });
  change?.(dir);
  return { p: loadProject(dir), dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const setVenue = (venue: string | null) => (dir: string) => {
  const file = join(dir, "urt.yaml");
  const yaml = readFileSync(file, "utf8").replace(/^venue:.*\n/m, venue ? `venue: ${venue}\n` : "");
  writeFileSync(file, yaml);
};

function golden(name: string, actual: string) {
  const file = join(goldenDir, name);
  if (process.env.UPDATE_GOLDEN || !existsSync(file)) {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(file, actual, "utf8");
    return;
  }
  assert.equal(actual, readFileSync(file, "utf8"), `${name} differs from its golden file (run with UPDATE_GOLDEN=1 to accept the change)`);
}

const fakeModel = (reply: string | (() => string)): ChatModel => ({ provider: "test", model: "fake-8b", remote: false, complete: async () => (typeof reply === "function" ? reply() : reply) });

// ---------- the specification ----------

test("the demo's figure specs all parse, and together use every chart type", () => {
  const file = loadFigureSpecs(demoDir);
  assert.deepEqual(file.issues, []);
  assert.deepEqual([...new Set(file.specs.map((s) => s.chart))].sort(), [...CHART_TYPES].sort());
});

test("the chart list is closed and unknown fields are refused", () => {
  assert.equal(FigureSpec.safeParse({ id: "a", table: "t", chart: "pie", series: [{ column: "x" }] }).success, false);
  assert.equal(FigureSpec.safeParse({ id: "a", table: "t", chart: "dot", series: [{ column: "x" }], secondary: true }).success, false);
  assert.equal(FigureSpec.safeParse({ id: "a", table: "t", chart: "dot", series: [] }).success, false, "no series and no replicates");
  assert.equal(FigureSpec.safeParse({ id: "A b", table: "t", chart: "dot", series: [{ column: "x" }] }).success, false, "ids are file-name safe");
});

test("pie, 3-D and second-axis requests are named and refused", () => {
  assert.match(rejectedRequests({ chart: "pie" })[0]!.message, /pie/);
  assert.match(rejectedRequests({ chart: "dot", dualAxis: true })[0]!.message, /second value axis/);
  assert.match(rejectedRequests({ chart: "dot", series: [{ column: "a", axis: "right" }] })[0]!.message, /second \(right-hand\)/);
  assert.match(rejectedRequests({ chart: "bar", dimensions: 3 })[0]!.message, /3-D/);
  assert.deepEqual(rejectedRequests({ chart: "bar", series: [{ column: "a" }] }), []);
});

test("a bad entry in figures.json is reported and the others still load", () => {
  const { dir, done } = copyDemo((d) => writeFileSync(join(d, "figures.json"), JSON.stringify({ figures: [{ id: "ok", table: "grid", chart: "heatmap", series: [{ column: "BM25" }] }, { id: "bad", table: "grid", chart: "pie", series: [{ column: "BM25" }] }, { id: "ok", table: "grid", chart: "dot", series: [{ column: "BM25" }] }] })));
  try {
    const f = loadFigureSpecs(dir);
    assert.deepEqual(f.specs.map((s) => s.id), ["ok"]);
    assert.equal(f.issues.length, 2);
    assert.ok(f.issues.some((i) => i.rule === "FIG002"));
    assert.ok(f.issues.some((i) => /called "ok"/.test(i.message)));
  } finally {
    done();
  }
});

// ---------- reading tables ----------

test("column roles are read from the headers", () => {
  const roles = (header: string) => analyseTable({ name: "t", file: "t.csv", rowHeader: "r", columns: [header], rows: [{ label: "a", cells: ["1"] }] }).cols[0]!.role;
  for (const [h, r] of [["Accuracy SD", "sd"], ["F1 (SEM)", "sem"], ["Std", "sd"], ["Standard error", "sem"], ["CI low", "ci_low"], ["CI high", "ci_high"], ["Lower", "ci_low"], ["Upper", "ci_high"], ["95% CI lower", "ci_low"], ["n", "n"], ["N per group", "n"], ["p", "p"], ["p-value", "p"], ["Test", "test"], ["Run 3", "replicate"], ["Seed 12", "replicate"], ["Accuracy", "measure"], ["Low-resource", "measure"]] as const) assert.equal(roles(h), r, h);
  assert.deepEqual(headerParts("Latency (ms)"), { label: "Latency", unit: "ms" });
  assert.deepEqual(headerParts("Accuracy (SD)"), { label: "Accuracy (SD)" });
  assert.deepEqual(parseP("< .001"), { value: 0.001, bound: true });
  assert.deepEqual(parseP(".07"), { value: 0.07, bound: false });
  assert.equal(parseP("n.s."), null);
});

test("replicate statistics are computed, not typed", () => {
  const s = describeSample([2, 4, 6], "sd");
  assert.equal(s.mean, 4);
  assert.equal(Math.round(s.low! * 1000) / 1000, 2);
  assert.equal(tCritical95(2), 4.303);
  const ci = describeSample([2, 4, 6], "ci");
  assert.ok(Math.abs(ci.high! - 4 - (4.303 * 2) / Math.sqrt(3)) < 1e-9);
  assert.equal(describeSample([5], "sd").low, undefined, "one value has no interval");
});

// ---------- the rule-based choice ----------

test("rules pick a chart per table, split columns by scale, and attach bars only with kind and n", () => {
  const byTable = (name: string) => inferSpecs(demo.tables.find((t) => t.name === name)!, demo.config.tables[name]?.caption);
  const bench = byTable("benchmark");
  assert.deepEqual(bench.specs.map((s) => s.series.map((x) => x.column)), [["Recall@20", "nDCG@10"], ["Latency (ms)"]], "no dual axes: a unit change starts a new figure");
  assert.equal(byTable("runs").specs[0]!.replicates!.length, 5);
  assert.equal(byTable("scaling").specs[0]!.chart, "line");
  assert.equal(byTable("grid").specs[0]!.chart, "heatmap");
  const effects = byTable("effects").specs[0]!;
  assert.equal(effects.chart, "forest");
  assert.equal(effects.errorKind, "ci");
  const grouped = byTable("grouped").specs[0]!;
  assert.equal(grouped.chart, "dot", "bars are never the default");
  assert.equal(grouped.errorKind, "sd");
  assert.deepEqual(grouped.significance, { p: "p", test: "Test" });
  // A table with a spread column but no n gets no error bars, and says why.
  const noN = { ...demo.tables.find((t) => t.name === "grouped")!, columns: ["Baseline", "Baseline SD", "Ours", "Ours SD"], rows: demo.tables.find((t) => t.name === "grouped")!.rows.map((r) => ({ label: r.label, cells: r.cells.slice(0, 4) })) };
  const r = inferSpecs(noN);
  assert.equal(r.specs[0]!.errorKind, undefined);
  assert.match(r.notes.join(" "), /no n/);
});

test("every default the rules produce passes the validator", () => {
  for (const dir of [demoDir, join(here, "..", "..", "..", "examples", "hybrid-retrieval")]) {
    const p = loadProject(dir);
    for (const t of p.tables) for (const s of inferSpecs(t, p.config.tables[t.name]?.caption).specs) {
      const v = validateFigure(p, FigureSpec.parse(s));
      assert.equal(hasErrors(v.issues), false, `${t.name}: ${v.issues.map((i) => i.message).join("; ")}`);
      assert.ok(v.data);
    }
  }
});

// ---------- the validator ----------

const bad = (change: Partial<FigureSpecInput>, base = "recall-by-dataset") => FigureSpec.parse({ ...spec(base), ...change });
const rulesOf = (s: ReturnType<typeof bad>, p: Project = demo, siblings: ReturnType<typeof bad>[] = []) => validateFigure(p, s, siblings).issues.map((i) => i.rule);

test("validator: bars include zero", () => {
  assert.ok(rulesOf(bad({ range: [50, 80] })).includes("FIG003"));
  assert.ok(!rulesOf(bad({ range: [0, 80] })).includes("FIG003"));
  assert.ok(!rulesOf(bad({ chart: "dot", range: [50, 80] })).includes("FIG003"), "a dot plot may start anywhere");
});

test("validator: error bars need a kind, the table saying it, and n", () => {
  assert.ok(rulesOf(bad({ errorKind: undefined })).includes("FIG004"));
  assert.ok(rulesOf(bad({ errorKind: "sem" })).includes("FIG006"), "the table says SD, not SEM");
  assert.ok(rulesOf(bad({ n: undefined })).includes("FIG005"));
  assert.ok(!rulesOf(bad({ n: { value: 10 } })).includes("FIG005"), "n the researcher states counts");
  assert.deepEqual(rulesOf(bad({})).filter((r) => /FIG00[456]/.test(r)), []);
});

test("validator: significance marks need the test and p-value from the table", () => {
  assert.ok(rulesOf(bad({ significance: { p: "Nope", test: "Test" } })).includes("FIG001"));
  const { p, done } = copyDemo((dir) => {
    const f = join(dir, "results", "grouped.csv");
    writeFileSync(f, readFileSync(f, "utf8").replace(/,Welch t-test/g, ","));
  });
  try {
    assert.ok(rulesOf(bad({}, "recall-by-dataset"), p).includes("FIG008"));
  } finally {
    done();
  }
});

test("validator: small samples behind bars are warned about", () => {
  const issues = validateFigure(demo, bad({ n: { column: "n" } })).issues;
  assert.ok(!issues.some((i) => i.rule === "FIG009"));
  const { p, done } = copyDemo((dir) => {
    const f = join(dir, "results", "grouped.csv");
    writeFileSync(f, readFileSync(f, "utf8").replace(/,10,/g, ",3,"));
  });
  try {
    const w = validateFigure(p, bad({})).issues.find((i) => i.rule === "FIG009");
    assert.equal(w?.severity, "warning");
    assert.match(w!.message, /n = 3/);
  } finally {
    done();
  }
});

test("validator: sibling panels must not disagree about the range", () => {
  const a = bad({ id: "a", panel: "x", range: [0, 80] });
  const b = bad({ id: "b", panel: "x", range: [0, 100] });
  assert.ok(rulesOf(a, demo, [a, b]).includes("FIG007"));
  assert.ok(!rulesOf(a, demo, [a, bad({ id: "b", panel: "x", range: [0, 80] })]).includes("FIG007"));
  assert.ok(!rulesOf(a, demo, [a, bad({ id: "b", panel: "y", range: [0, 100] })]).includes("FIG007"));
});

test("validator: forest needs an interval, heatmap warns about mixed scales, line needs three points", () => {
  assert.ok(rulesOf(bad({ series: [{ column: "Effect" }], errorKind: "ci" }, "effects")).includes("FIG010"));
  const mixed = FigureSpec.parse({ id: "m", table: "benchmark", chart: "heatmap", series: [{ column: "Recall@20" }, { column: "nDCG@10" }, { column: "Latency (ms)" }] });
  assert.ok(rulesOf(mixed).includes("FIG011"));
  assert.ok(!rulesOf({ ...mixed, normalize: "column" }).includes("FIG011"));
  assert.ok(rulesOf(FigureSpec.parse({ id: "l", table: "benchmark", chart: "line", series: [{ column: "Recall@20" }] })).includes("FIG001") === false);
});

test("validator: a title may not carry typed numbers or broken references", () => {
  assert.ok(rulesOf(bad({ title: "Recall rose by {{grouped.nobody.ours}} points." })).includes("FIG014"));
  assert.ok(rulesOf(bad({ title: "Recall reached 99.9% on every dataset." })).includes("FIG014"));
  assert.deepEqual(rulesOf(bad({ title: "Recall@20 reached {{grouped.swahili.ours}} on Swahili." })).filter((r) => r === "FIG014"), []);
  assert.ok(rulesOf(bad({ title: "Top 5 results by Dataset", titleBy: "model" })).includes("FIG014"), "a model's title may hold no bare number");
});

test("validator: a missing table or column stops the figure before drawing", () => {
  assert.ok(rulesOf(bad({ table: "nope" })).includes("FIG001"));
  assert.ok(rulesOf(bad({ series: [{ column: "Missing" }] })).includes("FIG001"));
  const plan = buildFigurePlan(demo, { specs: [bad({ series: [{ column: "Missing" }] })] });
  assert.equal(plan.items.length, 0);
  assert.equal(plan.skipped.length, 1);
});

test("validator: the title word limit comes from the profile", () => {
  const long = "A very long title that goes on and on about the recall of the baseline and our system on four datasets in total";
  assert.ok(rulesOf(bad({ title: long, profile: "plos" })).includes("FIG016"));
  assert.ok(!rulesOf(bad({ title: long, profile: "nature" })).includes("FIG016"));
});

// ---------- profiles ----------

test("profiles carry the sizes the report confirmed, and say which they could not", () => {
  const w = (id: string, name: string) => Math.round(profileWidth(findProfile(id), name) * 100) / 100;
  assert.equal(w("nature", "single"), 89);
  assert.equal(w("nature", "double"), 183);
  assert.deepEqual([w("elsevier", "single"), w("elsevier", "onehalf"), w("elsevier", "double")], [90, 140, 190]);
  assert.equal(w("ieee", "single"), 88.9);
  assert.equal(w("ieee", "double"), 181.86);
  assert.deepEqual([findProfile("nature").textPt.min, findProfile("nature").textPt.max], [5, 7]);
  assert.deepEqual(findProfile("plos").formats, ["tiff", "eps"]);
  assert.equal(profileFileName(findProfile("plos"), 3, "x", "tiff"), "Fig3.tiff");
  for (const id of ["science", "cell", "springer"]) {
    assert.ok(findProfile(id).unconfirmed.length > 0);
    assert.ok(describeProfile(findProfile(id)).some((l) => l.includes(CHECK_SITE)));
  }
  assert.ok(FIGURE_PROFILES.every((p) => p.unconfirmed.length === 0 || describeProfile(p).join("\n").includes(CHECK_SITE)));
  assert.throws(() => findProfile("nope"), /Unknown figure profile/);
});

// ---------- drawing ----------

const render = (id: string, o: { widthMm?: number; textPt?: number } = {}) => {
  const { data, issues } = validateFigure(demo, spec(id), specs);
  assert.ok(data && !hasErrors(issues), issues.map((i) => i.message).join("; "));
  return renderFigureSvg(data!, { widthMm: o.widthMm ?? 89, textPt: o.textPt ?? 6 });
};

test("golden files: one SVG per chart type, byte for byte", () => {
  for (const id of ["benchmark-quality", "benchmark-latency", "recall-by-dataset", "ablation-runs", "scaling", "language-grid", "effects"]) golden(`${id}.svg`, render(id).svg + "\n");
});

test("figures are drawn at physical size: millimetres, with 6 pt text", () => {
  const { svg, widthMm } = render("scaling");
  assert.equal(widthMm, 89);
  assert.match(svg, /^<svg [^>]*width="89mm" height="[\d.]+mm" viewBox="0 0 89 [\d.]+"/);
  // 6 pt = 6 × 25.4 / 72 mm = 2.117 mm
  assert.match(svg, /font-size="2\.117"/);
  const wide = render("scaling", { widthMm: 183, textPt: 7 });
  assert.match(wide.svg, /width="183mm"/);
  assert.match(wide.svg, /font-size="2\.469"/);
});

test("figures survive greyscale: series differ by marker shape, dash and fill, not only colour", () => {
  const line = render("scaling").svg;
  assert.match(line, /<circle/);
  assert.match(line, /<rect[^>]*stroke="#000000"/, "a square marker for the second series");
  assert.match(line, /stroke-dasharray="1\.6 0\.8"/, "the second line is dashed");
  const bars = render("recall-by-dataset").svg;
  assert.match(bars, /<pattern id="recall-by-dataset-fill0"/);
  assert.match(bars, /<pattern id="recall-by-dataset-fill1"[^>]*patternTransform="rotate\(45\)"/);
  const shapes = new Set(["circle", "path", "rect"].filter((t) => line.includes(`<${t}`)));
  assert.ok(shapes.size >= 2);
});

test("the palette is one constant that still needs checking against Wong 2011", () => {
  assert.equal(Object.keys(OKABE_ITO).length, 8);
  assert.equal(SERIES_COLORS.length, 8);
  const source = readFileSync(join(here, "..", "src", "svg.ts"), "utf8");
  assert.match(source, /still need checking against the primary article \(Wong 2011/);
});

test("bars start at zero in the drawing; dot plots do not have to", () => {
  const bars = render("recall-by-dataset").svg;
  assert.match(bars, />0<\/text>/);
  const dots = render("ablation-runs").svg;
  assert.doesNotMatch(dots, />0<\/text>/);
});

test("sibling panels are drawn with one shared range", () => {
  const a = FigureSpec.parse({ id: "p1", table: "benchmark", chart: "dot", series: [{ column: "Recall@20" }], panel: "q" });
  const b = FigureSpec.parse({ id: "p2", table: "scaling", chart: "dot", series: [{ column: "nDCG@10" }], panel: "q" });
  const plan = buildFigurePlan(demo, { specs: [a, b] });
  const ticks = (svg: string) => [...svg.matchAll(/<text[^>]*text-anchor="middle"[^>]*>(\d+)<\/text>/g)].map((m) => m[1]);
  assert.equal(plan.items.length, 2);
  assert.deepEqual(ticks(plan.items[0]!.svg), ticks(plan.items[1]!.svg));
  assert.notDeepEqual(ticks(buildFigurePlan(demo, { specs: [{ ...a, panel: undefined }] }).items[0]!.svg), ticks(plan.items[0]!.svg));
});

test("stars follow the p-value; bars carry error bars only from the table", () => {
  assert.deepEqual([starsFor(0.0004), starsFor(0.004), starsFor(0.04), starsFor(0.07), starsFor(0.001, true), starsFor(null)], ["***", "**", "*", "", "***", ""]);
  const svg = render("recall-by-dataset").svg;
  assert.equal((svg.match(/>\*\*\*<\/text>/g) ?? []).length, 2, "Swahili and Bengali are p < .001; Yoruba and Telugu get no star");
});

// ---------- captions, alt text, source data ----------

test("captions state what is plotted, the unit, what the bars show, n, test and correction", () => {
  const { data } = validateFigure(demo, spec("recall-by-dataset"));
  const c = buildCaption(demo, data!, { sourceFile: "x_source_data.csv" });
  assert.match(c.title, /^Recall@20 per dataset for the baseline and for our system\.$/);
  assert.match(c.body, /Grouped bars show the value in the table/);
  assert.match(c.body, /Error bars show the standard deviation \(SD\), as given in the table/);
  assert.match(c.body, /n = 10 observations per group/);
  assert.match(c.body, /Welch t-test/);
  assert.match(c.body, /Holm correction across the four datasets/);
  assert.match(c.body, /Source data: x_source_data\.csv/);
  const strip = buildCaption(demo, validateFigure(demo, spec("ablation-runs")).data!);
  assert.match(strip.body, /each open circle is one replicate/);
  assert.match(strip.body, /Error bars show the standard deviation \(SD\), computed from the replicates/);
  assert.match(strip.body, /n = 5 replicates per group/);
  assert.match(strip.body, /Values are in %/);
  const plain = buildCaption(demo, validateFigure(demo, spec("benchmark-quality")).data!);
  assert.match(plain.body, /no error bars: each value is a single number/);
});

test("a title's numbers are filled from the table", () => {
  const { data } = validateFigure(demo, bad({ title: "Our system reached {{grouped.swahili.ours}} on Swahili." }));
  assert.match(buildCaption(demo, data!).title, /^Our system reached 72\.8 on Swahili\.$/);
});

test("alt text differs from the caption, for every chart type", () => {
  for (const s of specs) {
    const { data } = validateFigure(demo, s, specs);
    const c = buildCaption(demo, data!);
    assert.ok(altDiffersFromCaption(c), `${s.id}: ${c.alt}`);
    assert.ok(c.alt.length > 60);
  }
  const grid = buildCaption(demo, validateFigure(demo, spec("language-grid")).data!).alt;
  assert.match(grid, /highest cell is Swahili, Ours \(72\.8\)/);
  assert.match(grid, /lowest is Yoruba, Dense \(52\.4\)/);
  assert.match(buildCaption(demo, validateFigure(demo, spec("scaling")).data!).alt, /Recall@20 rises at every step/);
});

test("source data holds the values behind the figure, and the computed mean for replicates", () => {
  const bars = sourceCsv(validateFigure(demo, spec("recall-by-dataset")).data!);
  assert.match(bars, /^Dataset,Baseline,Baseline SD,Ours,Ours SD,n,p,Test\n/);
  assert.match(bars, /Swahili,63\.5,2\.1,72\.8,1\.9,10,<\.001,Welch t-test/);
  const runs = sourceCsv(validateFigure(demo, spec("ablation-runs")).data!);
  assert.match(runs.split("\n")[0]!, /Run 1,Run 2,Run 3,Run 4,Run 5,Mean,SD low,SD high,n$/);
  assert.match(runs.split("\n")[1]!, /^Full system,71\.2,71\.8,70\.9,71\.6,71\.5,71\.4,/);
});

// ---------- the model's part ----------

test("a model's chart choice is used only when it validates", async () => {
  const base = spec("benchmark-quality");
  const ok = await chooseChart(demo, base, fakeModel(JSON.stringify({ chart: "bar", x: "", y: ["Recall@20", "nDCG@10"] })));
  assert.equal(ok.used, true);
  assert.equal(ok.spec.chart, "bar");
  assert.equal(ok.spec.chartBy, "model");
  assert.match(ok.spec.aiModel!, /fake-8b, run locally/);
  const unknownColumn = await chooseChart(demo, base, fakeModel(JSON.stringify({ chart: "dot", x: "", y: ["Accuracy"] })));
  assert.equal(unknownColumn.used, false);
  assert.equal(unknownColumn.spec, base, "falls back to the rule-based spec");
  const notAChart = await chooseChart(demo, base, fakeModel(JSON.stringify({ chart: "pie", x: "", y: ["Recall@20"] })));
  assert.equal(notAChart.used, false);
  const noJson = await chooseChart(demo, base, fakeModel("Sure! I think a bar chart would be nice."));
  assert.equal(noJson.used, false);
  const forestWithoutInterval = await chooseChart(demo, base, fakeModel(JSON.stringify({ chart: "forest", x: "", y: ["Recall@20"] })));
  assert.equal(forestWithoutInterval.used, false, "the validator refuses a forest plot with no interval");
});

test("a model's title is used only when every number is a reference that resolves", async () => {
  const s = spec("benchmark-quality");
  const data = validateFigure(demo, s).data!;
  const good = await proposeTitle(demo, s, data, fakeModel(JSON.stringify({ title: "Recall@20 by Method, up to {{main.x}}" })));
  assert.equal(good.used, false, "a reference that does not exist");
  const typed = await proposeTitle(demo, s, data, fakeModel(JSON.stringify({ title: "Recall@20 and nDCG@10 by Method, best 71.4" })));
  assert.equal(typed.used, false, "a typed number");
  const claims = await proposeTitle(demo, s, data, fakeModel(JSON.stringify({ title: "Our method significantly outperforms the baselines" })));
  assert.equal(claims.used, false);
  const fine = await proposeTitle(demo, s, data, fakeModel(JSON.stringify({ title: "Recall@20 and nDCG@10 by Method." })));
  assert.equal(fine.used, true);
  assert.equal(fine.spec.titleBy, "model");
  const withRef = await proposeTitle(demo, spec("recall-by-dataset"), validateFigure(demo, spec("recall-by-dataset")).data!, fakeModel(JSON.stringify({ title: "Recall@20 per dataset, Swahili at {{grouped.swahili.ours}}." })));
  assert.equal(withRef.used, true);
});

// ---------- exports ----------

const draft: Draft = {
  title: "Figures from tables",
  abstract: "We compare retrieval variants [@robertson2009bm25].",
  sections: [
    { id: "results", heading: "Results", text: "Recall@20 is shown for the baseline and for our system in [fig:recall-by-dataset].\n\nThe ablations are drawn in Figure 4, and the scaling curve in [fig:scaling]." },
    { id: "discussion", heading: "Discussion", text: "Effects are in [fig:effects] and the language grid in [fig:language-grid]." },
  ],
  model: "test:none",
  generatedAt: "2026-12-05T00:00:00Z",
};

test("citations in the text become figure numbers; typed numbers count too", () => {
  const plan = buildFigurePlan(demo);
  assert.equal(citeFigures("See [fig:scaling] and [fig:nope].", plan), "See Figure 5 and [fig:nope].");
  assert.deepEqual([...figuresCited("As Figure 3 and Fig. 5 show; also [fig:effects], Figures 1-2.", specs)].sort(), ["benchmark-latency", "benchmark-quality", "effects", "recall-by-dataset", "scaling"].sort());
});

test("Markdown embeds each figure after the paragraph that cites it", () => {
  const md = toMarkdown(demo, draft);
  assert.match(md, /is shown for the baseline and for our system in Figure 3\./);
  assert.match(md, /!\[[^\]]*Grouped bar chart[^\]]*\]\(figures\/recall-by-dataset\.svg\)\n\n\*\*Figure 3\.\*\* Recall@20 per dataset/);
  assert.ok(md.indexOf("recall-by-dataset.svg") < md.indexOf("The ablations are drawn"), "placed after its paragraph");
  assert.match(md, /Figure 1\.\*\* /, "uncited figures are still included, after the text");
});

test("HTML embeds the SVG with its caption", () => {
  const html = paperHtml(demo, draft);
  assert.match(html, /<figure id="fig-recall-by-dataset"><svg [^>]*width="90mm"/);
  assert.match(html, /<figcaption><strong>Figure 3\.<\/strong> Recall@20 per dataset/);
  assert.match(html, /role="img"/);
  assert.equal((html.match(/<pattern id="recall-by-dataset-fill0"/g) ?? []).length, 1);
});

test("LaTeX gets pgfplots from the same specs, with a cross-reference and no Inkscape", () => {
  const tex = toLatex(demo, draft);
  assert.match(tex, /\\usepackage\{pgfplots\}/);
  assert.match(tex, /\\definecolor\{oi0\}\{HTML\}\{0072B2\}/);
  assert.match(tex, /Figure~\\ref\{fig:recall-by-dataset\}/);
  for (const marker of ["ybar", "matrix plot\\*", "error bars/.cd", "only marks", "\\\\addplot\\[color=oi0"]) assert.match(tex, new RegExp(marker), marker);
  assert.match(tex, /\\label\{fig:effects\}/);
  assert.match(tex, /\\caption\{Recall@20 per dataset for the baseline and for our system\./);
  assert.doesNotMatch(tex, /svg|inkscape/i);
  assert.equal((tex.match(/\\begin\{figure\}/g) ?? []).length, specs.length);
  assert.equal((tex.match(/\\begin\{axis\}/g) ?? []).length, (tex.match(/\\end\{axis\}/g) ?? []).length);
});

test("Word gets each figure as a picture (SVG with a PNG fallback) and then its caption", async () => {
  const buf = await toDocx(demo, draft);
  const text = buf.toString("latin1");
  const plan = buildFigurePlan(demo);
  // File names sit uncompressed in the zip directory: one SVG and one PNG per figure.
  assert.equal((text.match(/word\/media\/[^" ]*?\.svg/g) ?? []).length >= plan.items.length, true, "svg media");
  assert.equal((text.match(/word\/media\/[^" ]*?\.png/g) ?? []).length >= plan.items.length, true, "png fallback media");
  const { figureWordLines } = await import("../src/figure-export.ts");
  const lines = figureWordLines(plan.items[2]!);
  assert.match(lines.caption, /^Figure 3\. Recall@20 per dataset/);
  assert.match(lines.pointer, /figures\/recall-by-dataset\.svg/);
});

test("the PNG is rendered at 300 dpi at the figure's physical size, with the bundled font", async () => {
  const { svgToPng, PNG_DPI } = await import("../src/figure-png.ts");
  const item = buildFigurePlan(demo).items[2]!;
  const png = await svgToPng(item.svg, item.widthMm);
  assert.equal(PNG_DPI, 300);
  assert.deepEqual([...png.data.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.width, Math.round((item.widthMm / 25.4) * 300));
  assert.ok(Math.abs(png.height / png.width - item.heightMm / item.widthMm) < 0.01);
  assert.match(item.svg, /font-family="'LM Sans 10'/);
  for (const f of ["lmsans10-regular.otf", "lmsans10-bold.otf", "GUST-FONT-LICENSE.TXT"]) assert.ok(existsSync(join(here, "..", "fonts", f)), f);
});

test("the only dependencies added for figures and diagrams are the pinned PNG renderer and the pinned Graphviz layout engine", () => {
  const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { dependencies: Record<string, string> };
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ["@anthropic-ai/sdk", "@hpcc-js/wasm-graphviz", "@resvg/resvg-wasm", "docx", "undici", "unpdf", "yaml", "zod"]);
  assert.match(pkg.dependencies["@resvg/resvg-wasm"]!, /^\d+\.\d+\.\d+$/, "an exact version, no range");
  assert.match(pkg.dependencies["@hpcc-js/wasm-graphviz"]!, /^\d+\.\d+\.\d+$/, "an exact version, no range");
});

test("figure files are written: SVG, source data, pgfplots, caption, and pages", () => {
  const { p, done } = copyDemo();
  try {
    const out = join(p.dir, "out");
    const written = writeFigureFiles(p, buildFigurePlan(p), out);
    assert.ok(written.includes(join("out", "figures", "scaling.svg")));
    for (const name of ["scaling.svg", "scaling_source_data.csv", "scaling.tex", "scaling.caption.md"]) assert.ok(existsSync(join(out, "figures", name)), name);
    assert.ok(existsSync(join(out, "figures.html")) && existsSync(join(out, "figures.md")));
    assert.match(readFileSync(join(out, "figures", "scaling.caption.md"), "utf8"), /\*\*Alt text:\*\*/);
  } finally {
    done();
  }
});

test("PLOS names files Fig1, Fig2 and says it needs TIFF or EPS", () => {
  const { p, done } = copyDemo((dir) => writeFileSync(join(dir, "figures.json"), JSON.stringify({ figures: specs.map((s) => ({ ...s, profile: "plos" })) })));
  try {
    const plan = buildFigurePlan(p);
    assert.equal(plan.items[0]!.files.svg, "figures/Fig1.svg");
    assert.equal(plan.items[6]!.files.csv, "figures/Fig7_source_data.csv");
    assert.ok(plan.issues.some((i) => i.rule === "FIG017" && i.message.includes(CHECK_SITE)));
  } finally {
    done();
  }
});

// ---------- disclosure ----------

const aiSpecs = (): ReturnType<typeof bad>[] => specs.map((s, i) => (i === 2 ? { ...s, chartBy: "model" as const, aiModel: "gemma4, run locally" } : i === 4 ? { ...s, title: "Recall@20 and nDCG@10 against training size.", titleBy: "model" as const, aiModel: "gemma4, run locally" } : s));

function withAi(venue: string | null, fn: (p: Project) => void) {
  const { p, done } = copyDemo((dir) => {
    setVenue(venue)(dir);
    writeFileSync(join(dir, "figures.json"), JSON.stringify({ figures: aiSpecs() }));
  });
  try {
    fn(p);
  } finally {
    done();
  }
}

test("disclosure: Elsevier gets it in the caption, PLOS in the legend, IEEE in the acknowledgements, others in the statement", () => {
  withAi("elsevier", (p) => {
    const plan = buildFigurePlan(p);
    assert.match(plan.items[2]!.caption.text, /Chart type chosen with gemma4, run locally; the figure itself was drawn by code/);
    assert.match(plan.items[4]!.caption.text, /Title written with gemma4/);
    assert.doesNotMatch(plan.items[0]!.caption.text, /chosen with|written with/, "figures drawn purely by rules need no line");
    assert.doesNotMatch(disclosure(p, draft).text, /figure/i);
    assert.equal(figureStatementLine(p), undefined);
  });
  withAi("plos", (p) => {
    assert.match(buildFigurePlan(p).items[2]!.caption.text, /Chart type chosen with gemma4/);
    assert.doesNotMatch(disclosure(p, draft).text, /For 2 figures/);
  });
  withAi("ieee", (p) => {
    const d = disclosure(p, draft);
    assert.equal(d.placement, "acknowledgments");
    assert.match(d.text, /For 2 figures, the chart type or the title was chosen by the model with gemma4, run locally; every figure was drawn by code/);
    assert.doesNotMatch(buildFigurePlan(p).items[2]!.caption.text, /chosen with/);
  });
  withAi("wiley", (p) => assert.match(disclosure(p, draft).text, /For 2 figures/));
  withAi(null, (p) => assert.match(disclosure(p, draft).text, /For 2 figures/));
});

test("disclosure: figures drawn by rules alone add nothing, and the switch turns it all off", () => {
  const { p, done } = copyDemo(setVenue("ieee"));
  try {
    assert.equal(figureStatementLine(p), undefined);
    assert.equal(disclosure(p, draft).text.includes("figure"), false);
  } finally {
    done();
  }
  withAi("ieee", (p) => {
    p.config.disclosure = false;
    assert.equal(figureStatementLine(p), undefined);
    assert.equal(captionDisclosure(p, aiSpecs()[2]!), undefined);
  });
});

// ---------- checks ----------

test("checks: a figure the text never cites, and a table it never uses", () => {
  const flags = figureFlags(demo, draft);
  const rules = (rule: string) => flags.filter((f) => f.rule === rule);
  assert.deepEqual(rules("URT401").map((f) => f.excerpt).sort(), ["benchmark-latency", "benchmark-quality"].sort(), "Figure 4 is cited by number, the others by token");
  assert.match(rules("URT401")[0]!.fix!, /\[fig:/);
  assert.deepEqual(rules("URT402").map((f) => f.excerpt).sort(), ["results/benchmark.csv", "results/effects.csv", "results/grid.csv", "results/grouped.csv", "results/runs.csv", "results/scaling.csv"].sort());
  const cites = { ...draft, sections: [{ id: "r", heading: "Results", text: "All of [fig:benchmark-quality], [fig:benchmark-latency] and Figures 3-7 show it. {{benchmark.bm25.recall_20}} {{grouped.swahili.ours}} {{runs.full_system.run_1}} {{scaling.1.recall_20}} {{effects.swahili.effect}} {{grid.swahili.ours}}." }] };
  const after = figureFlags(demo, cites);
  assert.equal(after.filter((f) => f.rule === "URT401").length, 0);
  assert.equal(after.filter((f) => f.rule === "URT402").length, 0, "using a table's value cites it");
});

test("checks: a paragraph that lists what a figure already shows", () => {
  const listing = { ...draft, sections: [{ id: "r", heading: "Results", text: "In [fig:language-grid], BM25 scored {{grid.swahili.bm25}}, {{grid.bengali.bm25}}, {{grid.yoruba.bm25}} and {{grid.telugu.bm25}}.\n\nSwahili reached {{grid.swahili.ours}} against {{grid.swahili.bm25}}." }] };
  const hits = figureFlags(demo, listing).filter((f) => f.rule === "URT403");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.paragraph, 1);
  assert.match(hits[0]!.message, /4 values that Figure 6/);
});

test("checks: validator findings reach the check list, and the rules are registered", async () => {
  const { p, done } = copyDemo((dir) => writeFileSync(join(dir, "figures.json"), JSON.stringify({ figures: [{ ...spec("recall-by-dataset"), n: undefined }] })));
  try {
    const f = figureFlags(p, draft).find((x) => x.rule === "URT404");
    assert.equal(f?.severity, "error");
    assert.match(f!.message, /FIG005/);
  } finally {
    done();
  }
  const { RULES } = await import("../src/index.ts");
  for (const id of ["URT401", "URT402", "URT403", "URT404"]) assert.ok(RULES[id], id);
});

test("resolveFigure keeps replicates, n and the cells a figure shows", () => {
  const { data } = resolveFigure(demo, spec("ablation-runs"));
  assert.deepEqual(data!.n, [5, 5, 5, 5]);
  assert.equal(data!.series[0]!.points[0]!.reps!.length, 5);
  assert.equal(data!.shownRefs.length, 20);
  assert.ok(data!.shownRefs.includes("runs.full_system.run_1"));
  const all = validateAll(demo, specs);
  assert.equal(all.size, specs.length);
});

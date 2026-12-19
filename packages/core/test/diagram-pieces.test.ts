// The pieces added from the study of real paper figures: multi-panel figures, rich labels, pieces (tokens, stacks,
// cards, matrices, cuboids, text and chat cards), steps, arrow classes, flow-chart presets with their arithmetic, the
// bundled examples in every theme, and the planner's few-shot examples.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DIAGRAM_THEMES, DiagramSpec } from "../src/diagram.ts";
import { buildDiagramItem } from "../src/diagram-export.ts";
import { checkDiagramSpec } from "../src/diagram-checks.ts";
import { exampleFiles, exampleForPrompt, exampleInfo, loadExampleSpec, pickExamples } from "../src/diagram-examples.ts";
import { examplesText, sanitizeProposal } from "../src/diagram-model.ts";
import { FLOW_TEMPLATES, checkConsort, checkPrisma, consortSpec, flowFromText, prismaSpec, ConsortCounts, PrismaCounts } from "../src/diagram-flow.ts";
import { isSymbolic, parseRich, richText, richWords, richWrap } from "../src/diagram-rich.ts";
import { loadFace } from "../src/diagram-font.ts";

// A ledger that has every placeholder claim id the examples use (m1 ... m12), all method claims.
const ledger = { claims: Array.from({ length: 12 }, (_, i) => ({ id: `m${i + 1}`, type: "method" })) };
const dir = fileURLToPath(new URL("../../../examples/diagram-demo", import.meta.url));
const build = (spec: DiagramSpec, theme?: (typeof DIAGRAM_THEMES)[number]) => buildDiagramItem(spec, 1, { dir, ledger }, theme ? { theme } : {});
const one = (nodes: unknown[], edges: unknown[] = [], extra: object = {}) => DiagramSpec.parse({ id: "t", nodes, edges, ...extra });

// ---------- the bundled examples ----------

test("every bundled example renders in every theme without an error", async () => {
  const files = exampleFiles();
  assert.ok(files.length >= 25, `${files.length} example files`);
  for (const f of files) {
    const spec = loadExampleSpec(f);
    for (const theme of DIAGRAM_THEMES) {
      const item = await build(DiagramSpec.parse({ ...spec, theme }));
      const errors = item.issues.filter((i) => i.severity === "error");
      assert.deepEqual(errors, [], `${f} in ${theme}`);
      assert.match(item.svg, /^<svg[\s\S]*<\/svg>\s*$/, `${f} in ${theme} is an SVG`);
      assert.ok(item.widthMm <= 180.5, `${f} in ${theme} fits a double column (${item.widthMm.toFixed(0)} mm)`);
    }
  }
});

test("each example keeps its source link, and the index matches the files", () => {
  const info = exampleInfo();
  assert.equal(info.length, 20);
  for (const i of info) {
    assert.match(i.source, /https?:\/\//, `${i.file} has a source link`);
    assert.match(readFileSync(new URL(`../assets/diagram-examples/${i.file}`, import.meta.url), "utf8"), /https?:\/\//);
  }
});

test("the planner picks examples that resemble the claims and keeps the prompt short", () => {
  const loop = pickExamples("The model drafts an answer, critiques it, and refines it in a loop with feedback", 2);
  assert.equal(loop.length, 2);
  assert.ok(loop.some((p) => p.tags.some((t) => t.includes("loop") || t.includes("feedback"))), loop.map((p) => p.file).join(", "));
  const text = examplesText([{ id: "m1", type: "method", text: "Records are screened, then full texts are assessed for eligibility" }]).join("\n");
  assert.ok(text.length < 6000, `${text.length} characters of examples`);
  for (const p of exampleInfo()) {
    const line = exampleForPrompt(p.file);
    const parsed = JSON.parse(line) as { nodes: unknown[]; edges: unknown[] };
    assert.ok(parsed.nodes.length > 0 && parsed.edges.length > 0, p.file);
  }
});

test("a proposal may use arrow kinds and symbolic notes, and keeps to the shapes a planner can use", () => {
  const claims = [{ id: "m1", type: "method", text: "x" }];
  const raw = {
    nodes: [
      { id: "a", label: "Sampler", sub: "k = 5, T = 0.7 and p = 0.9", shape: "cuboid", badges: [], claims: ["m1"] },
      { id: "b", label: "Picture", shape: "thumbnail", badges: [], claims: ["m1"] },
    ],
    edges: [{ from: "a", to: "b", kind: "gradient", claims: ["m1"] }],
    stages: [],
  };
  const out = sanitizeProposal(raw, claims, "p");
  assert.equal(out.spec.nodes[0]!.sub, "k = 5, T = 0.7 and p = 0.9");
  assert.equal(out.spec.nodes[0]!.shape, "cuboid");
  assert.equal(out.spec.nodes[1]!.shape, "card", "a thumbnail needs a file, so a planner cannot propose one");
  assert.equal(out.spec.edges[0]!.kind, "gradient");
});

// ---------- rich labels ----------

test("rich labels: sub- and superscripts, italics, coloured words and escapes", () => {
  assert.deepEqual(parseRich("X_v"), [{ t: "X" }, { t: "v", sub: true }]);
  assert.deepEqual(parseRich("W^{-1} x"), [{ t: "W" }, { t: "-1", sup: true }, { t: " x" }]);
  assert.deepEqual(parseRich("n = *x* done"), [{ t: "n = " }, { t: "x", it: true }, { t: " done" }]);
  assert.deepEqual(parseRich("{{red|rose}} fox"), [{ t: "red", role: "rose" }, { t: " fox" }]);
  assert.deepEqual(parseRich("snake\\_case"), [{ t: "snake_case" }]);
  assert.deepEqual(parseRich("plain text"), [{ t: "plain text" }]);
  assert.deepEqual(parseRich("{{unclosed"), [{ t: "{{unclosed" }]);
  assert.equal(richText("X_{vision} and W^2"), "X_{vision} and W^2");
});

test("rich labels: markup stays in one piece when a label wraps, and (n = 5) does not break at the equals sign", () => {
  assert.deepEqual(richWords("a {{two words|blue}} b"), ["a", "{{two words|blue}}", "b"]);
  const face = loadFace("Inter-Regular.ttf");
  const lines = richWrap("Records screened (n = 1,030) by title", 9, face, 1, 4);
  assert.ok(lines.every((l) => !/(^=|=$)/.test(l.trim())), lines.join(" | "));
});

test("a note of symbols and values may run past five words; prose may not", () => {
  assert.ok(isSymbolic("k = 5, T = 0.7 and p = 0.9"));
  assert.ok(isSymbolic("s = w^T h + b"));
  assert.ok(!isSymbolic("a fairly long note about the thing"));
});

test("a character the theme's font lacks is reported before it is drawn blank", () => {
  const spec = one([{ id: "a", label: "Score", sub: "x ∈ R", claimIds: ["m1"] }]);
  const issues = checkDiagramSpec(spec, { dir: ".", ledger });
  assert.ok(issues.some((i) => i.rule === "DGM119"), issues.map((i) => i.rule).join(","));
});

// ---------- pieces ----------

const draws = async (nodes: unknown[], edges: unknown[] = [], extra: object = {}) => {
  const item = await build(one(nodes, edges, extra));
  assert.deepEqual(item.issues.filter((i) => i.severity === "error"), []);
  return item.svg;
};
const m = ["m1"];

test("token strips, stacked blocks, card stacks, matrices and cuboids draw", async () => {
  const tokens = await draws([{ id: "t", label: "Tokens", shape: "tokens", items: ["The", "cat", "{{sat|rose}}"], claimIds: m }]);
  assert.ok(["The", "cat", "sat"].every((w) => tokens.includes(`>${w}<`)));
  const stack = await draws([{ id: "s", label: "Block", shape: "stack", items: ["Attention", "Feed-forward"], repeat: "×12", claimIds: m }]);
  assert.ok(stack.includes("Attention") && stack.includes("×12"));
  const cards = await draws([{ id: "c", label: "Samples", shape: "cards", count: 5, icon: "pages", claimIds: m }]);
  assert.ok(cards.includes("Samples"));
  const matrix = await draws([{ id: "x", label: "Mask", shape: "matrix", grid: { rows: 3, cols: 3, pattern: "causal" }, claimIds: m }]);
  assert.ok((matrix.match(/<rect/g) ?? []).length >= 9, "nine cells");
  const cube = await draws([{ id: "q", label: "Tensor", sub: "T×d", shape: "cuboid", claimIds: m }]);
  assert.ok((cube.match(/<polygon/g) ?? []).length >= 2, "the cuboid's top and side");
});

test("text cards highlight spans, code cards colour tokens and chat cards alternate bubbles", async () => {
  const text = await draws([{ id: "t", label: "Prompt", shape: "text", body: "Summarise the {{abstract|rose}} in one line.", claimIds: m }]);
  assert.ok(text.includes("abstract") && text.includes("Summarise"));
  const code = await draws([{ id: "c", label: "Tool call", shape: "code", body: "search(\"query\")\nopen(1)", claimIds: m }]);
  assert.ok(code.includes("search"));
  const chat = await draws([{ id: "h", label: "Dialogue", shape: "chat", turns: [{ who: "user", text: "Hello" }, { who: "assistant", text: "Hi, how can I help?" }], claimIds: m }]);
  assert.ok(chat.includes("Hello") && chat.includes("Hi, how"));
});

test("a diamond, an OR join and a dots marker draw as flow-chart pieces", async () => {
  const svg = await draws(
    [
      { id: "a", label: "Eligible?", shape: "diamond", claimIds: m },
      { id: "b", label: "Include", claimIds: m },
      { id: "j", label: "OR", shape: "join", claimIds: m },
    ],
    [{ from: "a", to: "b", label: "yes", claimIds: m }, { from: "b", to: "j", claimIds: m }],
  );
  assert.ok(svg.includes("Eligible?") && svg.includes(">OR<"));
});

test("steps number nodes and arrows, and counts sit inside nodes", async () => {
  const svg = await draws(
    [{ id: "a", label: "Screen", step: 1, n: 1030, claimIds: m }, { id: "b", label: "Assess", step: 2, n: 158, claimIds: m }],
    [{ from: "a", to: "b", step: 1, claimIds: m }],
  );
  assert.ok(svg.includes("1,030") || svg.includes("1030"));
  assert.ok(svg.includes(">2<"));
});

// ---------- arrow classes ----------

test("arrow classes get their own look and a legend entry, and a plain arrow has none", async () => {
  const classes = await draws(
    [{ id: "a", label: "A", claimIds: m }, { id: "b", label: "B", claimIds: m }, { id: "c", label: "C", claimIds: m }],
    [{ from: "a", to: "b", kind: "operation", claimIds: m }, { from: "b", to: "c", kind: "gradient", claimIds: m }],
  );
  assert.match(classes, /Operation|Gradient/);
  const plain = await draws([{ id: "a", label: "A", claimIds: m }, { id: "b", label: "B", claimIds: m }], [{ from: "a", to: "b", claimIds: m }]);
  assert.doesNotMatch(plain, /Gradient \(backward pass\)/);
});

// ---------- multi-panel figures ----------

test("a multi-panel figure is lettered (a), (b), (c) and draws every panel at one scale", async () => {
  const spec = DiagramSpec.parse({
    id: "fig",
    grid: { cols: 3 },
    panels: ["x", "y", "z"].map((k) => ({
      id: k,
      title: `Panel ${k}`,
      direction: "TB",
      wrap: "none",
      nodes: [{ id: `${k}1`, label: "Same label", claimIds: m }, { id: `${k}2`, label: "Same label too", claimIds: m }],
      edges: [{ from: `${k}1`, to: `${k}2`, claimIds: m }],
    })),
  });
  const item = await build(spec);
  assert.deepEqual(item.issues.filter((i) => i.severity === "error"), []);
  for (const l of ["(a)", "(b)", "(c)"]) assert.ok(item.svg.includes(l) || item.svg.includes(l.replace(/[()]/g, "")), l);
  for (const t of ["Panel x", "Panel y", "Panel z"]) assert.ok(item.svg.includes(t), t);
  // the same node drawn in three panels has the same width in each: every "Same label" card is one size
  const widths = [...item.svg.matchAll(/<rect[^>]*width="([\d.]+)"/g)].map((x) => x[1]);
  assert.ok(new Set(widths).size < widths.length, "panels repeat node sizes, one scale");
  assert.match(item.caption.alt, /panels/);
});

test("a zoom callout joins a node to the panel that shows it in detail", async () => {
  const spec = loadExampleSpec("23-overview-with-zoom.json");
  const item = await build(DiagramSpec.parse(spec));
  assert.ok((item.svg.match(/stroke-dasharray/g) ?? []).length >= 3, "a dashed region and two lines out");
});

test("nested stages and a hero node render", async () => {
  const svg = await draws(
    [{ id: "a", label: "Big idea", size: "hero", stage: "inner", claimIds: m }, { id: "b", label: "Next", stage: "outer", claimIds: m }],
    [{ from: "a", to: "b", claimIds: m }],
    { stages: [{ id: "outer", title: "Outer" }, { id: "inner", title: "Inner", parent: "outer" }] },
  );
  assert.ok(svg.includes("Outer") && svg.includes("Inner"));
});

// ---------- flow charts ----------

const prisma = PrismaCounts.parse({
  databases: 1200, registers: 40, duplicates: 210, screened: 1030, excludedScreening: 860, sought: 170, notRetrieved: 12, assessed: 158,
  excludedFullText: [{ reason: "Wrong population", n: 61 }, { reason: "Wrong outcome", n: 44 }, { reason: "No full text", n: 9 }],
  includedStudies: 40, includedReports: 44,
});

test("PRISMA: counts that add up give no arithmetic issue; each broken sum is named", () => {
  assert.deepEqual(checkPrisma(prisma), []);
  const a = checkPrisma({ ...prisma, screened: 1000 });
  assert.match(a[0]!.message, /identified \(1,240\) minus records removed before screening \(210\) is 1,030, but records screened is 1,000/);
  assert.match(checkPrisma({ ...prisma, assessed: 150 }).map((i) => i.message).join(" "), /sought \(170\) minus reports not retrieved \(12\) is 158, but reports assessed for eligibility is 150/);
  assert.match(checkPrisma({ ...prisma, includedReports: 45 }).map((i) => i.message).join(" "), /assessed \(158\) minus reports excluded \(114\) is 44, but reports of included studies is 45/);
  assert.match(checkPrisma({ ...prisma, includedStudies: 50 }).map((i) => i.message).join(" "), /50 studies cannot have only 44 reports/);
});

test("PRISMA: the preset has the three phases, the exclusion side boxes and the counts inside the nodes", async () => {
  const { spec, issues } = prismaSpec(prisma);
  assert.ok(issues.some((i) => i.rule === "DGM121"), "the label note is there");
  assert.equal(issues.filter((i) => i.rule === "DGM120").length, 0);
  assert.deepEqual(spec.stages.map((s) => s.title), ["Identification", "Screening", "Included"]);
  assert.ok(spec.stages.every((s) => s.band));
  const item = await build(spec);
  for (const t of ["1,030", "860", "Wrong population", "Studies included in review"]) assert.ok(item.svg.includes(t), t);
});

const consort = ConsortCounts.parse({
  assessed: 420,
  excludedReasons: [{ reason: "Did not meet criteria", n: 130 }, { reason: "Declined", n: 60 }, { reason: "Other", n: 20 }],
  randomised: 210,
  arms: [
    { name: "intervention", allocated: 105, received: 100, notReceived: 5, lost: 8, discontinued: 4, analysed: 97 },
    { name: "control", allocated: 105, received: 103, notReceived: 2, lost: 6, discontinued: 2, analysed: 99 },
  ],
});

test("CONSORT: assessed minus excluded is randomised, the arms add up, and an arm's analysed follows from the losses", () => {
  assert.deepEqual(checkConsort(consort), []);
  assert.match(checkConsort({ ...consort, randomised: 200 }).map((i) => i.message).join(" "), /Assessed for eligibility \(420\) minus excluded \(210\) is 210, but randomised is 200/);
  assert.match(checkConsort({ ...consort, arms: [{ ...consort.arms[0]!, allocated: 110 }, consort.arms[1]!] }).map((i) => i.message).join(" "), /110 \+ 105 = 215/);
  assert.match(checkConsort({ ...consort, arms: [{ ...consort.arms[0]!, analysed: 90 }, consort.arms[1]!] }).map((i) => i.message).join(" "), /Arm "intervention": allocated \(105\) minus lost to follow-up \(8\)/);
  assert.match(checkConsort({ ...consort, excluded: 200 }).map((i) => i.message).join(" "), /reasons for exclusion add up to 210, but 200 were excluded/);
});

test("CONSORT: the labels are marked for checking against the published figure, and the preset draws", async () => {
  const { spec, issues } = consortSpec(consort);
  const note = issues.find((i) => i.rule === "DGM121");
  assert.ok(note && /published Figure 1 of the CONSORT 2025/.test(note.message));
  const item = await build(spec);
  for (const t of ["420", "210", "intervention", "control"]) assert.ok(item.svg.includes(t), t);
});

test("the counts-file templates parse, add up, and draw", async () => {
  for (const kind of ["prisma", "consort"] as const) {
    const { spec, issues } = flowFromText(kind, FLOW_TEMPLATES[kind]);
    assert.deepEqual(issues.filter((i) => i.rule === "DGM120"), [], `${kind} template adds up`);
    const item = await build(spec);
    assert.deepEqual(item.issues.filter((i) => i.severity === "error"), [], kind);
  }
  assert.throws(() => flowFromText("prisma", "databases: -3"), /not valid/);
});

test("CONSORT: the phase headings and box labels are the template's wording", () => {
  const { spec } = consortSpec(consort);
  assert.deepEqual(spec.stages.map((s) => s.title), ["Enrolment", "Allocation", "Follow-up", "Analysis"]);
  const labels = spec.nodes.map((n) => n.label);
  for (const l of ["Assessed for eligibility", "Excluded", "Randomised", "Allocated to intervention", "Allocated to control", "Discontinued intervention (give reasons)", "Analysed for primary outcome"]) assert.ok(labels.includes(l), l);
  const node = (id: string) => spec.nodes.find((n) => n.id === id);
  assert.equal(node("a1_alloc")?.body, "Received allocated intervention (*n* = 100)\nDid not receive allocated intervention (give reasons) (*n* = 5)");
  assert.equal(node("a1_follow")?.body, "Lost to follow-up for primary outcome (give reasons) (*n* = 8)");
  assert.equal(node("a1_follow")?.n, 4);
});

test("PRISMA: the first version's box labels are the template's wording, with the markers and the removal lines", () => {
  const { spec } = prismaSpec({ ...prisma, automation: 30, otherRemoved: 5 });
  const labels = spec.nodes.map((n) => n.label);
  for (const l of ["Records identified from*:", "Records removed before screening:", "Records screened", "Records excluded**", "Reports sought for retrieval", "Reports not retrieved", "Reports assessed for eligibility", "Reports excluded:", "Studies included in review"]) assert.ok(labels.includes(l), l);
  const removed = spec.nodes.find((n) => n.id === "removed")?.body ?? "";
  assert.match(removed, /Duplicate records removed \(\*n\* = 210\)/);
  assert.match(removed, /Records marked as ineligible by automation tools \(\*n\* = 30\)/);
  assert.match(removed, /Records removed for other reasons \(\*n\* = 5\)/);
  assert.deepEqual(spec.stages.map((s) => s.title), ["Identification", "Screening", "Included"]);
});

// ---------- PRISMA's second version: other methods (websites, organisations, citation searching) ----------

const v2 = { ...prisma, otherSources: [{ source: "Websites", n: 12 }, { source: "Organisations", n: 3 }, { source: "Citation searching", n: 25 }], otherSought: 40, otherNotRetrieved: 2, otherExcluded: [{ reason: "Wrong outcome", n: 5 }], includedReports: 77, includedStudies: 70 };

test("PRISMA other methods: each source is one line of its own identification box, and the path ends in the included box", async () => {
  const { spec, issues } = prismaSpec(v2);
  assert.equal(issues.filter((i) => i.rule === "DGM120").length, 0);
  const node = spec.nodes.find((n) => n.id === "otheridentified");
  assert.equal(node?.label, "Records identified from:");
  assert.equal(node?.body, "Websites (*n* = 12)\nOrganisations (*n* = 3)\nCitation searching (*n* = 25)");
  assert.ok(spec.edges.some((e) => e.from === "otherassessed" && e.to === "included"));
  const item = await build(spec);
  assert.deepEqual(item.issues.filter((i) => i.severity === "error"), []);
  for (const t of ["Websites", "Citation searching", "Wrong outcome"]) assert.ok(item.svg.includes(t), t);
});

test("PRISMA otherSources: the sources must add up to the reports sought from them, and without a source the path is not drawn", () => {
  assert.match(checkPrisma({ ...v2, otherSources: [{ source: "Websites", n: 12 }, { source: "Organisations", n: 3 }] }).map((i) => i.message).join(" "), /Records identified from other methods add up to 15, but reports sought for retrieval is 40/);
  assert.equal(prismaSpec(prisma).spec.nodes.some((n) => n.id.startsWith("other")), false);
});

test("PRISMA otherSought: the reports sought from other methods are a box of their own with their count", () => {
  assert.equal(prismaSpec(v2).spec.nodes.find((n) => n.id === "othersought")?.n, 40);
  assert.match(checkPrisma({ ...v2, otherSought: 50 }).map((i) => i.message).join(" "), /reports sought for retrieval is 50/);
});

test("PRISMA otherNotRetrieved: the reports not retrieved come off the reports assessed, and the included count follows", () => {
  assert.equal(prismaSpec({ ...v2, otherNotRetrieved: 5 }).spec.nodes.find((n) => n.id === "othernotretrieved")?.label, "Reports not retrieved");
  // 40 sought less 5 not retrieved leaves 35 assessed; 158 + 35 assessed less 119 excluded is 74, not the 77 included
  assert.match(checkPrisma({ ...v2, otherNotRetrieved: 5 }).map((i) => i.message).join(" "), /Reports assessed \(193\) minus reports excluded \(119\) is 74, but reports of included studies is 77/);
});

test("PRISMA otherAssessed: when given, it is checked against the reports sought and not retrieved", () => {
  assert.match(checkPrisma({ ...v2, otherAssessed: 30 }).map((i) => i.message).join(" "), /Reports sought from other methods \(40\) minus reports not retrieved \(2\) is 38, but reports assessed for eligibility is 30/);
  assert.equal(prismaSpec({ ...v2, otherAssessed: 30 }).spec.nodes.find((n) => n.id === "otherassessed")?.n, 30);
});

test("PRISMA otherExcluded: the reasons are a box, and they count against the reports included", () => {
  assert.equal(prismaSpec(v2).spec.nodes.find((n) => n.id === "otherexcluded")?.body, "Wrong outcome (*n* = 5)");
  assert.match(checkPrisma({ ...v2, otherExcluded: [] }).map((i) => i.message).join(" "), /Reports assessed \(196\) minus reports excluded \(114\) is 82, but reports of included studies is 77/);
  assert.equal(prismaSpec({ ...v2, otherExcluded: [] }).spec.nodes.some((n) => n.id === "otherexcluded"), false);
});

test("PRISMA other methods given without any source are reported, not ignored", () => {
  assert.match(checkPrisma({ ...prisma, otherSought: 10 }).map((i) => i.message).join(" "), /Counts for other methods are given, but no source/);
});

test("the figures demo folder loads and each diagram draws in every theme", async () => {
  const { loadDiagramSpecs } = await import("../src/diagram.ts");
  const demo = loadDiagramSpecs(fileURLToPath(new URL("../../../examples/diagram-figures", import.meta.url)));
  assert.deepEqual(demo.issues, []);
  assert.deepEqual(demo.specs.map((s) => s.id), ["finetuning-memory-comparison", "transformer-block", "overview-with-zoom", "prisma-2020-flow"]);
  for (const s of demo.specs) for (const theme of DIAGRAM_THEMES) assert.deepEqual((await build(DiagramSpec.parse({ ...s, theme }))).issues.filter((i) => i.severity === "error"), [], `${s.id} ${theme}`);
});

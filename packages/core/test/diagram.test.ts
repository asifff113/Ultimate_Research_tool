import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../src/project.ts";
import { DIAGRAM_THEMES, DiagramSpec, loadDiagramSpecs, nodeOrder, solidCycle, upsertDiagram } from "../src/diagram.ts";
import { has3d, hasIcon, iconIds, iconKeywords, iconVocabulary, matchIcon } from "../src/diagram-icons.ts";
import { foldLayout, rawLayout } from "../src/diagram-layout.ts";
import { THEMES, paletteReport } from "../src/diagram-themes.ts";
import { loadFace } from "../src/diagram-font.ts";
import { checkDiagramSpec } from "../src/diagram-checks.ts";
import { autoIcons, parseDiagramSource, parseDiagramText, parseMermaid } from "../src/diagram-parse.ts";
import { edgeListText, sanitizeProposal, proposeDiagram, type Proposal } from "../src/diagram-model.ts";
import { buildDiagramItem, describeDiagram, diagramPng, fitDiagram, galleryHtml } from "../src/diagram-export.ts";
import { diagramDisclosure, diagramStatementLine, prepareDiagrams } from "../src/diagram-plan.ts";
import { buildFigurePlan, citeFigures, figureHtml } from "../src/figure-export.ts";
import { toMarkdown, toLatex } from "../src/export.ts";
import { figureFlags } from "../src/figure-checks.ts";
import type { ChatModel } from "../src/llm.ts";
import type { Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const demoDir = join(here, "..", "..", "..", "examples", "diagram-demo");
const demo = loadDiagramSpecs(demoDir);
const spec = (id: string) => demo.specs.find((s) => s.id === id)!;

const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "urt-diagram-"));
  cpSync(demoDir, dir, { recursive: true, filter: (src) => !/[\\/]out([\\/]|$)/.test(src) });
  return dir;
};

const draft = (text: string): Draft => ({ title: "T", abstract: "See [fig:rag-pipeline].", sections: [{ id: "methods", heading: "Methods", text }], model: "test", generatedAt: "2026-01-01T00:00:00Z" });

// ---------- the spec ----------

test("the demo diagrams load and validate", () => {
  assert.deepEqual(demo.issues, []);
  assert.deepEqual(demo.specs.map((s) => s.id), ["survey-pipeline", "rag-pipeline", "training-loop"]);
});

test("a spec needs a node, limits sub-labels to five words and fills in defaults", () => {
  assert.throws(() => DiagramSpec.parse({ id: "x", nodes: [] }));
  assert.throws(() => DiagramSpec.parse({ id: "x", nodes: [{ id: "a", label: "A", sub: "one two three four five six" }] }));
  assert.throws(() => DiagramSpec.parse({ id: "x", nodes: [{ id: "1a", label: "A" }] }), "ids start with a letter");
  const s = DiagramSpec.parse({ id: "x", nodes: [{ id: "a", label: "A" }] });
  assert.equal(s.theme, "clean");
  assert.equal(s.direction, "auto");
  assert.equal(s.nodes[0]!.shape, "card");
  assert.equal(s.structureBy, "researcher");
});

test("node order follows the arrows and ignores feedback; a loop of solid arrows is found", () => {
  const s = spec("training-loop");
  const order = nodeOrder(s);
  assert.ok(order.indexOf("encoder") < order.indexOf("adapter") && order.indexOf("adapter") < order.indexOf("head"));
  assert.deepEqual(solidCycle(s), []);
  const loop = DiagramSpec.parse({ id: "l", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }] });
  assert.deepEqual(solidCycle(loop).sort(), ["a", "b"]);
});

test("diagrams.json is written and read back", () => {
  const dir = tmp();
  try {
    const s = spec("survey-pipeline");
    upsertDiagram(dir, { ...s, theme: "sketch" });
    assert.equal(loadDiagramSpecs(dir).specs.find((x) => x.id === s.id)!.theme, "sketch");
    assert.equal(loadDiagramSpecs(dir).specs.length, 3, "same id replaces, it does not add");
    writeFileSync(join(dir, "diagrams.json"), '{"diagrams":[{"id":"bad","nodes":[]}]}');
    const bad = loadDiagramSpecs(dir);
    assert.equal(bad.specs.length, 0);
    assert.equal(bad.issues[0]!.rule, "DGM100");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- icons and fonts ----------

test("the icon vocabulary has 150-200 icons, each with keywords, and unknown words map to the nearest", () => {
  const ids = iconIds();
  assert.ok(ids.length >= 150 && ids.length <= 200, `${ids.length} icons`);
  for (const id of ids) assert.ok(iconKeywords(id).length >= 2, id);
  assert.equal(iconVocabulary().split("\n").length, ids.length);
  assert.ok(hasIcon("database") && !hasIcon("flux-capacitor"));
  assert.equal(matchIcon("retriever")?.id, "retrieval");
  assert.equal(matchIcon("database")?.id, "database");
  assert.equal(matchIcon("zzzz qqqq"), undefined);
});

test("fonts are measured from the bundled files", async () => {
  const inter = loadFace("Inter-Regular.ttf");
  const bold = loadFace("Inter-Bold.ttf");
  assert.equal(inter.unitsPerEm, 2048);
  assert.ok(inter.width("Mixed-effects model", 1) > inter.width("Mixed", 1));
  assert.ok(bold.width("Mixed-effects model", 1) > inter.width("Mixed-effects model", 1), "bold is wider");
  assert.ok(inter.capHeight > 0.6 && inter.capHeight < 0.8);
});

// ---------- hand-written forms ----------

test("the text form is read: settings, stages, nodes with options, arrows of three kinds", () => {
  const r = parseDiagramText(
    `title: Test pipeline
theme: sketch
direction: LR
stage a: Preparation [blue]   # a comment
x: Raw data | 3 files | shape=pages stage=a claim=m1
y: Clean | | badges=frozen stage=a icon=preprocess
z: Model
x -> y : cleaned [claim=m2]
y -.-> z : optional
z ~> x : again`,
    "t",
  );
  assert.deepEqual(r.problems, []);
  const s = r.specs[0]!;
  assert.equal(s.theme, "sketch");
  assert.equal(s.direction, "LR");
  assert.deepEqual(s.stages, [{ id: "a", title: "Preparation", color: "blue" }]);
  assert.equal(s.nodes[0]!.shape, "pages");
  assert.deepEqual(s.nodes[0]!.claimIds, ["m1"]);
  assert.deepEqual(s.nodes[1]!.badges, ["frozen"]);
  assert.deepEqual(s.edges.map((e) => [e.from, e.to, e.style, e.label ?? "", e.claimIds.join()]), [["x", "y", "solid", "cleaned", "m2"], ["y", "z", "dashed", "optional", ""], ["z", "x", "feedback", "again", ""]]);
});

test("the text form reports lines it cannot read instead of guessing", () => {
  const r = parseDiagramText("a: Fine\nthis is not a line\nb: B | | shape=hexagon\ntheme: neon", "t");
  assert.equal(r.problems.length, 3);
  assert.ok(r.problems.some((p) => p.includes("line 2")));
  assert.ok(r.problems.some((p) => p.includes("hexagon")));
  assert.ok(r.problems.some((p) => p.includes("theme")));
});

test("basic Mermaid is read: shapes, labels on arrows, dashed arrows, chains, groups, subgraphs", () => {
  const r = parseMermaid(
    `flowchart LR
  %% a comment
  subgraph prep [Data preparation]
    A[Paper corpus] --> B(Chunk and embed)
  end
  B --> C[(Index)]
  C -->|top 50| D{Fuse}
  D -- reads --> E((LLM)) -.-> F[Answer]
  X & Y --> D
  style A fill:#fff`,
    "rag",
  );
  assert.deepEqual(r.problems, []);
  const s = r.specs[0]!;
  assert.equal(s.direction, "LR");
  assert.deepEqual(s.stages.map((x) => x.title), ["Data preparation"]);
  const node = (id: string) => s.nodes.find((n) => n.id === id)!;
  assert.equal(node("A").stage, "prep");
  assert.equal(node("B").label, "Chunk and embed");
  assert.equal(node("C").shape, "database");
  assert.equal(node("D").shape, "circle");
  assert.equal(node("E").label, "LLM");
  assert.equal(node("C").stage, undefined);
  const edge = (a: string, b: string) => s.edges.find((e) => e.from === a && e.to === b);
  assert.equal(edge("C", "D")?.label, "top 50");
  assert.equal(edge("D", "E")?.label, "reads");
  assert.equal(edge("E", "F")?.style, "dashed");
  assert.ok(edge("X", "D") && edge("Y", "D"), "A & B --> C makes both arrows");
  assert.equal(s.edges.length, 7);
});

test("Mermaid with no nodes says what to write", () => {
  const r = parseMermaid("flowchart LR\n", "x");
  assert.equal(r.specs.length, 0);
  assert.match(r.problems[0]!, /flowchart LR/);
});

test("the format is found from the file name or the first line; YAML and JSON are the spec itself", () => {
  assert.equal(parseDiagramSource("graph TD\nA-->B", "x.txt").specs[0]!.direction, "TB");
  const y = parseDiagramSource("nodes:\n  - {id: a, label: Start}\n  - {id: b, label: End}\nedges:\n  - {from: a, to: b, label: go}\ntheme: classic\n", "My Flow.yaml");
  assert.equal(y.specs[0]!.id, "my-flow");
  assert.equal(y.specs[0]!.theme, "classic");
  const j = parseDiagramSource('{"diagrams":[{"id":"one","nodes":[{"id":"a","label":"A"}]},{"id":"two","nodes":[{"id":"a","label":"A"}]}]}', "f.json");
  assert.deepEqual(j.specs.map((s) => s.id), ["one", "two"]);
  const bad = parseDiagramSource('{"nodes":[{"id":"a"}]}', "f.json");
  assert.equal(bad.specs.length, 0);
  assert.equal(bad.problems.length, 1);
});

test("icons are matched from the labels when the writer gives none", () => {
  const s = autoIcons({ id: "x", nodes: [{ id: "a", label: "Language model" }, { id: "b", label: "Paper corpus" }, { id: "c", label: "Qwxz", icon: "star" }, { id: "t", label: "Training image", shape: "thumbnail" }] });
  const icon = (id: string) => s.nodes.find((n) => n.id === id)!.icon;
  assert.ok(hasIcon(icon("a")) && hasIcon(icon("b")));
  assert.equal(icon("c"), "star", "an icon the writer chose is kept");
  assert.equal(icon("t"), undefined);
});

test("ML labels get a sensible icon: fuse, classifier head, encoder, loss, embedding, update", () => {
  const pick = (label: string) => matchIcon(label)?.id;
  for (const l of ["Fuse and rerank", "Fuse", "Merge", "Combine", "Concatenate features"]) assert.equal(pick(l), "fuse", l);
  for (const l of ["Classifier head", "Prediction head", "Classification"]) assert.equal(pick(l), "classifier", l);
  for (const l of ["Pretrained encoder", "Backbone", "Feature extractor"]) assert.equal(pick(l), "encoder", l);
  for (const l of ["Cross-entropy loss", "Training loss", "Distillation loss"]) assert.equal(pick(l), "loss", l);
  assert.equal(pick("Chunk and embed"), "embedding");
  assert.equal(pick("Weight update"), "optimizer");
  // The pictures behind them are not the lock, the folder or the plus that the first version used.
  const art = (id: string) => iconKeywords(id).join(" ");
  assert.doesNotMatch(art("fuse"), /plus|add/);
  for (const id of ["fuse", "classifier", "encoder"]) assert.ok(has3d(id), `${id} has a 3D picture`);
});

// ---------- the model proposes, the ledger decides ----------

const claims = [
  { id: "m1", type: "method", text: "A corpus of 400 papers is converted to plain text." },
  { id: "m2", type: "method", text: "The text is split into 512-token chunks and embedded." },
  { id: "o1", type: "observation", text: "Recall improves by 6 points." },
];

const proposal: Proposal = {
  title: "Retrieval pipeline.",
  stages: [{ id: "prep", title: "Preparation" }, { id: "empty", title: "Nothing here" }],
  nodes: [
    { id: "corpus", label: "Corpus", sub: "400 papers converted to plain text", icon: "corpus", shape: "pages", stage: "prep", badges: [], claims: ["m1"] },
    { id: "chunk", label: "Chunk and embed", icon: "quantum-flux", stage: "prep", badges: ["frozen", "shiny"], claims: ["m2", "zz9"] },
    { id: "invented", label: "Reranker", icon: "search", badges: [], claims: [] },
    { id: "result", label: "Recall gain", badges: [], claims: ["o1"] },
  ],
  edges: [
    { from: "corpus", to: "chunk", claims: ["m2"] },
    { from: "chunk", to: "invented", claims: ["m2"] },
    { from: "chunk", to: "result", claims: ["o1"] },
    { from: "corpus", to: "chunk", label: "again", claims: ["m1"] },
    { from: "chunk", to: "corpus", label: "refresh", style: "feedback", claims: ["m1"] },
  ],
};

test("a proposal keeps only what the ledger's method claims state", () => {
  const out = sanitizeProposal(proposal, claims, "rag", "gemma4, run locally");
  const s = out.spec;
  assert.deepEqual(s.nodes.map((n) => n.id), ["corpus", "chunk"], "a node with no claim, and one that cites only an observation, are dropped");
  assert.deepEqual(s.nodes[1]!.claimIds, ["m2"], "unknown claim ids are removed");
  assert.deepEqual(s.nodes[1]!.badges, ["frozen"], "unknown badges are removed");
  assert.ok(hasIcon(s.nodes[1]!.icon) || s.nodes[1]!.icon === undefined, "an unknown icon is mapped or dropped");
  assert.equal(s.nodes[0]!.sub, "400 papers converted to plain");
  assert.deepEqual(s.edges.map((e) => `${e.from}>${e.to}:${e.style}`), ["corpus>chunk:solid", "chunk>corpus:feedback"], "edges to dropped nodes, edges with only an observation, and repeats are dropped");
  assert.deepEqual(s.stages.map((x) => x.id), ["prep"], "a stage with no node is dropped");
  assert.equal(s.structureBy, "model");
  assert.equal(s.aiModel, "gemma4, run locally");
  assert.ok(out.notes.some((n) => n.includes("Reranker")));
  assert.ok(out.notes.some((n) => n.includes("quantum-flux")));
  assert.match(out.edgeList, /1\. Corpus → Chunk and embed {3}\[m2\]/);
  assert.match(out.edgeList, /\[feedback\]/);
});

test("proposeDiagram needs method claims and calls the model once through structured()", async () => {
  await assert.rejects(proposeDiagram([{ id: "o1", type: "observation", text: "x" }], {} as ChatModel, "d"), /no method claims/);
  let seen = "";
  const model: ChatModel = {
    provider: "test",
    model: "stub",
    remote: false,
    async complete(req) {
      seen = `${req.system}\n${req.user}`;
      return JSON.stringify(proposal);
    },
  };
  const out = await proposeDiagram(claims, model, "rag");
  assert.match(seen, /m1: A corpus of 400 papers/);
  assert.doesNotMatch(seen, /o1:/, "only method claims are sent");
  assert.match(seen, /database: /, "the icon vocabulary is in the prompt");
  assert.equal(out.spec.nodes.length, 2);
  assert.match(out.spec.aiModel ?? "", /stub/);
});

// ---------- checks ----------

test("checks find edges to unknown nodes, missing and wrong claims, unlabelled feedback and loops", () => {
  const s = DiagramSpec.parse({
    id: "c",
    nodes: [{ id: "a", label: "A", claimIds: ["m1"] }, { id: "b", label: "B", claimIds: ["o1"] }, { id: "c", label: "C", icon: "no-such-icon-xyz" }, { id: "lonely", label: "Lonely", claimIds: ["m1"] }],
    edges: [{ from: "a", to: "b", claimIds: ["m1"] }, { from: "b", to: "a", style: "feedback", claimIds: ["m1"] }, { from: "a", to: "ghost", claimIds: ["m1"] }, { from: "b", to: "c" }, { from: "c", to: "b", claimIds: ["m1"] }],
  });
  const rules = (ledger?: { claims: { id: string; type: string }[] }) => checkDiagramSpec(s, { ledger }).map((i) => i.rule);
  const withLedger = rules({ claims: [{ id: "m1", type: "method" }, { id: "o1", type: "observation" }] });
  for (const rule of ["DGM101", "DGM104", "DGM105", "DGM106", "DGM109", "DGM113", "DGM116", "DGM117"]) assert.ok(withLedger.includes(rule), rule);
  const noLedger = checkDiagramSpec(s, {}).filter((i) => i.rule === "DGM104" || i.rule === "DGM105");
  assert.ok(noLedger.length && noLedger.every((i) => i.severity === "info"), "without a ledger a missing claim is only a note");
  assert.equal(checkDiagramSpec(s, {}).find((i) => i.rule === "DGM101")!.severity, "error");
});

test("a thumbnail needs its picture, and a colour that carries meaning needs a key", () => {
  const s = DiagramSpec.parse({ id: "t", nodes: [{ id: "a", label: "A", shape: "thumbnail", image: "nope.png", color: "rose", claimIds: ["m1"] }] });
  const rules = checkDiagramSpec(s, { dir: demoDir }).map((i) => i.rule);
  assert.ok(rules.includes("DGM112") && rules.includes("DGM118"));
  assert.ok(!checkDiagramSpec(spec("training-loop"), { dir: demoDir }).some((i) => i.severity === "error"), "the demo's picture exists");
});

test("colours that carry meaning are checked for colour-blind readers and greyscale, in every theme", () => {
  for (const id of DIAGRAM_THEMES) {
    const t = THEMES[id];
    const report = paletteReport(t);
    assert.ok(report.textContrast >= 7, `${id}: text contrast ${report.textContrast}`);
    assert.ok(Array.isArray(report.alike));
  }
  // The black-and-white theme must tell apart the colours a figure would use for meaning.
  const grey = paletteReport(THEMES.classic, ["blue", "orange"]).alike.filter((a) => a.vision === "greyscale");
  assert.deepEqual(grey, [], "classic: blue and orange differ in greyscale");
  // And the check is wired into the diagram checker for node colours.
  const s = DiagramSpec.parse({ id: "k", theme: "illustrated", key: [{ color: "blue", text: "model" }, { color: "purple", text: "data" }], nodes: [{ id: "a", label: "A", color: "blue", claimIds: ["m1"] }, { id: "b", label: "B", color: "purple", claimIds: ["m1"] }], edges: [{ from: "a", to: "b", claimIds: ["m1"] }] });
  assert.ok(checkDiagramSpec(s, {}).some((i) => i.rule === "DGM110"), "blue and purple look alike to a protanope in the illustrated theme");
});

// ---------- layout, fit and drawing ----------

test("every demo diagram fits its column in every theme: no overlaps, no text under 6 pt, no unknown nodes", async () => {
  for (const s of demo.specs) {
    for (const theme of DIAGRAM_THEMES) {
      const item = await buildDiagramItem(s, 1, { dir: demoDir }, { theme });
      const bad = item.issues.filter((i) => i.severity === "error" || i.rule === "DGM107" || i.rule === "DGM108");
      assert.deepEqual(bad, [], `${s.id}/${theme}`);
      assert.ok(item.fit.minTextPt >= 6, `${s.id}/${theme}: smallest text ${item.fit.minTextPt}`);
      assert.ok(item.widthMm <= item.fit.columnMm + 0.5, `${s.id}/${theme}: ${item.widthMm} mm in a ${item.fit.columnMm} mm column`);
      assert.ok(item.heightMm <= 240, `${s.id}/${theme}: ${item.heightMm} mm tall`);
    }
  }
});

test("the direction and column are chosen to fit unless the researcher sets them", async () => {
  const linear = await fitDiagram(spec("survey-pipeline"), { dir: demoDir });
  assert.equal(linear.column, "single");
  assert.equal(linear.rows, 1);
  assert.equal(linear.direction, "TB", "a five-step chain reads best top to bottom in the narrow column");
  const forced = await fitDiagram(spec("survey-pipeline"), { dir: demoDir, direction: "LR" });
  assert.equal(forced.direction, "LR");
  const rag = await fitDiagram(spec("rag-pipeline"), { dir: demoDir });
  assert.equal(rag.column, "double");
  assert.ok(rag.rows >= 2, "a long pipeline wraps onto more rows");
  const own = await fitDiagram({ ...spec("survey-pipeline"), width: 120 }, { dir: demoDir });
  assert.equal(own.column, "custom");
  assert.equal(own.columnMm, 120);
});

test("every shape draws, and wrapping, panels, branches and feedback loops give a layout", async () => {
  const shapes = ["card", "pages", "database", "model", "bubble", "box", "circle"] as const;
  const s = DiagramSpec.parse({
    id: "all-shapes",
    stages: [{ id: "s1", title: "One" }, { id: "s2", title: "Two" }],
    nodes: shapes.map((shape, i) => ({ id: `n${i}`, label: `Step ${i}`, sub: "a detail", shape, stage: i < 4 ? "s1" : "s2", icon: "star", badges: i === 3 ? ["frozen", "trainable"] : [], claimIds: ["m1"] })),
    edges: [...shapes.slice(1).map((_, i) => ({ from: `n${i}`, to: `n${i + 1}`, claimIds: ["m1"] })), { from: "n0", to: "n3", style: "dashed" as const, label: "skip", claimIds: ["m1"] }, { from: "n6", to: "n1", style: "feedback" as const, label: "back", claimIds: ["m1"] }],
  });
  for (const theme of DIAGRAM_THEMES) for (const direction of ["LR", "TB"] as const) {
    const item = await buildDiagramItem(s, 1, {}, { theme, direction });
    assert.equal(item.issues.filter((i) => i.rule === "DGM107").length, 0, `${theme}/${direction}`);
    for (const n of s.nodes) assert.ok(item.svg.includes(`data-node="${n.id}"`), `${n.id} drawn`);
  }
});

test("a two-stream pipeline (teacher and student, with a feedback loop) draws cleanly in every theme and direction", async () => {
  const text = [
    "title: Knowledge distillation from a teacher to a student.",
    "stage t: Teacher [purple]",
    "stage s: Student [green]",
    "data: Training batch | images and labels | shape=pages",
    "tenc: Teacher encoder | frozen | stage=t shape=model badges=frozen",
    "thead: Teacher logits | soft targets | stage=t",
    "senc: Student encoder | 4 layers | stage=s shape=model badges=trainable",
    "shead: Student logits | | stage=s",
    "loss: Distillation loss | KL plus cross-entropy | shape=circle",
    "data -> tenc", "data -> senc", "tenc -> thead", "senc -> shead",
    "thead -> loss : soft targets", "shead -> loss : predictions", "loss ~> senc : gradient",
  ].join("\n");
  const parsed = parseDiagramText(text, "teacher");
  assert.deepEqual(parsed.problems, []);
  for (const theme of DIAGRAM_THEMES) for (const direction of ["LR", "TB"] as const) {
    const item = await buildDiagramItem(parsed.specs[0]!, 1, {}, { theme, direction });
    assert.deepEqual(item.issues.filter((i) => i.rule === "DGM107" || i.rule === "DGM108"), [], `${theme}/${direction}`);
  }
});

test("stacked stage panels share one width, feedback edges avoid the forward edges, and a model card has no antenna", async () => {
  const rag = await rawLayout(spec("rag-pipeline"), THEMES.illustrated, "LR", demoDir);
  const stacked = foldLayout(rag, 3);
  assert.equal(stacked.rows, 3);
  const widths = stacked.panels.filter((p) => p.heading).map((p) => p.box.w);
  assert.ok(Math.max(...widths) - Math.min(...widths) < 0.05, `panel widths ${widths.map((w) => w.toFixed(1)).join(", ")}`);
  const loop = await fitDiagram(spec("training-loop"), { dir: demoDir });
  // no stage is cut in two (no "continued" panel); the one dashed feedback line may cross one forward arrow where the rows meet
  assert.ok(loop.layout.panels.every((p) => p.heading), `the chosen layout (${loop.direction}, ${loop.rows} rows) keeps every stage whole`);
  assert.ok(loop.layout.crossings <= 1, `the chosen layout has ${loop.layout.crossings} crossings`);
  for (const theme of DIAGRAM_THEMES) {
    const one = DiagramSpec.parse({ id: "one-model", nodes: [{ id: "m", label: "Language model", shape: "model", claimIds: ["m1"] }] });
    const svg = (await buildDiagramItem(one, 1, {}, { theme })).svg;
    assert.equal((svg.match(/<circle/g) ?? []).length, 0, `${theme}: a model card has no antenna dot`);
  }
});

test("the SVG is plain editable shapes and text, with a title and description, and no image generator or script", async () => {
  const item = await buildDiagramItem(spec("rag-pipeline"), 2, { dir: demoDir });
  const svg = item.svg;
  assert.match(svg, /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<title[^>]*>[^<]+<\/title>/);
  assert.match(svg, /<desc[^>]*>[^<]+<\/desc>/);
  assert.equal(svg.includes("foreignObject"), false);
  assert.equal(svg.includes("<script"), false);
  assert.ok((svg.match(/<text /g) ?? []).length >= 12, "labels are text, not outlines");
  assert.ok(svg.includes("font-family"), "the font is set explicitly");
  assert.ok(svg.includes("Paper corpus") && svg.includes("Fuse and rerank"));
  assert.ok(item.widthMm > 0 && /width="[\d.]+mm"/.test(svg));
});

test("a thumbnail node shows the researcher's own picture", async () => {
  const item = await buildDiagramItem(spec("training-loop"), 1, { dir: demoDir });
  assert.match(item.svg, /<image [^>]*xlink:href="data:image\/svg\+xml;base64,/);
});

test("the PNG for Word and LaTeX is 600 dpi at the diagram's width", async () => {
  const item = await buildDiagramItem(spec("survey-pipeline"), 1, { dir: demoDir });
  const png = await diagramPng(item);
  assert.deepEqual([...png.data.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  assert.ok(Math.abs(png.width - Math.round((item.widthMm / 25.4) * 600)) <= 2, `${png.width} px for ${item.widthMm} mm`);
  assert.match(item.tex, /\\includegraphics\[width=[\d.]+\\linewidth\]\{figures\/survey-pipeline\.png\}/);
  assert.match(item.tex, /\\label\{fig:survey-pipeline\}/);
});

test("the sketch theme draws the same picture every time (seeded, not random)", async () => {
  const a = await buildDiagramItem(spec("rag-pipeline"), 1, { dir: demoDir }, { theme: "sketch" });
  const b = await buildDiagramItem(spec("rag-pipeline"), 1, { dir: demoDir }, { theme: "sketch" });
  assert.equal(a.svg, b.svg);
});

test("the owner's approved mockup is kept as a fixture and the illustrated theme uses its colours", () => {
  const mock = readFileSync(join(here, "fixtures", "pipeline-illustrated-mockup.svg"), "utf8");
  assert.match(mock, /<svg/);
  const colours = [...mock.matchAll(/#[0-9A-Fa-f]{6}/g)].map((m) => m[0]!.toUpperCase());
  const theme = THEMES.illustrated;
  const mine = JSON.stringify(theme).toUpperCase();
  const shared = [...new Set(colours)].filter((c) => mine.includes(c));
  assert.ok(shared.length >= 8, `${shared.length} colours of the mockup are in the theme`);
});

// ---------- captions, alt text, gallery ----------

test("captions and alt text are built from the checked graph", async () => {
  const s = spec("training-loop");
  const fit = await fitDiagram(s, { dir: demoDir });
  const c = describeDiagram(s, fit);
  assert.match(c.title, /Adapter training/);
  assert.match(c.body, /3 stages are \(1\) Input, \(2\) Model and \(3\) Training signal/);
  assert.match(c.body, /feeds? back/);
  assert.match(c.body, /snowflake/);
  assert.match(c.alt, /^Flow diagram/);
  assert.match(c.alt, /Pretrained encoder \(frozen backbone\) \[frozen\]/);
  assert.match(c.alt, /Optimizer to Adapter layers \(weight update\), feeding back/);
  assert.ok(c.alt.length > 200);
  const untitled = describeDiagram({ ...s, title: undefined }, undefined);
  assert.match(untitled.title, /^Overview of the method: /);
  assert.match(describeDiagram(s, fit, "Drawn by code.").text, /Drawn by code\.$/);
});

test("the gallery page shows every theme in both directions, with the command that saves the pick", async () => {
  const html = await galleryHtml([spec("survey-pipeline")], { title: "Demo", ctx: { dir: demoDir } });
  for (const id of DIAGRAM_THEMES) {
    assert.ok(html.includes(THEMES[id].label), id);
    for (const dir of ["LR", "TB"]) assert.ok(html.includes(`urt diagram theme survey-pipeline ${id} ${dir}`), `${id} ${dir}`);
  }
  assert.equal((html.match(/<svg /g) ?? []).length, 10 + 1, "ten pictures and the colour filters");
  assert.ok(html.includes("greyscale") && html.includes("deuteranopia"));
  assert.ok(html.includes("Code drew every picture"));
});

// ---------- in the paper ----------

test("diagrams are drawn, numbered before charts, cited, and placed in the exports", async () => {
  const dir = tmp();
  try {
    const p = loadProject(dir);
    const prepared = await prepareDiagrams(p);
    assert.equal(prepared.items.length, 3);
    assert.deepEqual(prepared.items.map((i) => i.number), [1, 2, 3]);
    const plan = buildFigurePlan(p);
    assert.equal(plan.diagrams.length, 3);
    assert.equal(citeFigures("See [fig:rag-pipeline] and [fig:nowhere].", plan), "See Figure 2 and [fig:nowhere].");
    const md = toMarkdown(p, draft("The pipeline is shown in [fig:rag-pipeline]. Training is in [fig:training-loop]."));
    assert.match(md, /!\[Flow diagram[^\]]*\]\(figures\/rag-pipeline\.svg\)\n\n\*\*Figure 2\.\*\* Hybrid retrieval/);
    assert.ok(md.indexOf("Figure 2.") < md.indexOf("Figure 3."));
    assert.match(md, /\*\*Figure 1\.\*\*/, "an uncited diagram still appears, after the text");
    const tex = toLatex(p, draft("See [fig:rag-pipeline]."));
    assert.match(tex, /\\usepackage\{graphicx\}/);
    assert.match(tex, /\\includegraphics\[width=[\d.]+\\linewidth\]\{figures\/rag-pipeline\.png\}/);
    assert.match(figureHtml(plan.diagrams[1]!), /<figure id="fig-rag-pipeline"><svg/);
    const flags = figureFlags(p, { ...draft("Only the RAG pipeline is cited: [fig:rag-pipeline]."), abstract: "" });
    assert.ok(flags.some((f) => f.rule === "URT401" && f.message.includes("survey-pipeline")));
    assert.ok(!flags.some((f) => f.rule === "URT401" && f.message.includes('"rag-pipeline"')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without a prepared plan the exports leave diagrams out, and exportAll prepares them", async () => {
  const dir = tmp();
  try {
    const p = loadProject(dir);
    assert.equal(buildFigurePlan(p).diagrams.length, 0, "nothing has been drawn yet");
    const { exportAll } = await import("../src/export.ts");
    const written = await exportAll(p, draft("See [fig:rag-pipeline]."), [], ["md", "tex"]);
    for (const f of ["out/figures/rag-pipeline.svg", "out/figures/rag-pipeline.png", "out/figures/rag-pipeline.caption.md", "out/figures/rag-pipeline.tex"]) assert.ok(written.some((w) => w.replace(/\\/g, "/") === f), f);
    assert.ok(existsSync(join(dir, "out", "figures", "rag-pipeline.png")));
    assert.match(readFileSync(join(dir, "out", "paper.md"), "utf8"), /Figure 2\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a diagram a model proposed carries the venue's disclosure; one the researcher wrote does not", async () => {
  const dir = tmp();
  try {
    const p = loadProject(dir);
    assert.equal(p.venue?.id, "elsevier");
    const mine = spec("rag-pipeline");
    const proposed = { ...mine, structureBy: "model" as const, aiModel: "gemma4, run locally" };
    assert.equal(diagramDisclosure(p, mine), undefined);
    assert.match(diagramDisclosure(p, proposed)!, /proposed with gemma4, run locally.*drawn by code/);
    const item = await buildDiagramItem(proposed, 1, { dir, disclosure: diagramDisclosure(p, proposed) });
    assert.match(item.caption.text, /proposed with gemma4, run locally/);
    assert.equal(diagramStatementLine(p, [proposed]), undefined, "Elsevier wants it in the caption, not the statement");
    const ieee = { ...p, venue: { ...p.venue!, id: "ieee" } };
    assert.match(diagramStatementLine(ieee, [proposed, { ...proposed, id: "other" }])!, /For 2 diagrams, the steps and connections were proposed with gemma4, run locally/);
    assert.equal(diagramStatementLine({ ...ieee, config: { ...p.config, disclosure: false } }, [proposed]), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a diagram with an error is reported and kept out of the paper, the others are drawn", async () => {
  const dir = tmp();
  try {
    const s = loadDiagramSpecs(dir).specs;
    const broken = DiagramSpec.parse({ id: "broken", nodes: [{ id: "a", label: "A", claimIds: ["m1"] }], edges: [{ from: "a", to: "ghost", claimIds: ["m1"] }] });
    const plan = await prepareDiagrams(loadProject(dir), { specs: [...s, broken] });
    assert.equal(plan.items.length, 3);
    assert.deepEqual(plan.skipped.map((x) => x.id), ["broken"]);
    assert.equal(plan.skipped[0]!.issues[0]!.rule, "DGM101");
    assert.equal(plan.count, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the edge list shown for approval is plain text", () => {
  const text = edgeListText(spec("training-loop"));
  assert.match(text, /^Stage 1: Input \(Training image\)/);
  assert.match(text, /\d\. Optimizer → Adapter layers \(weight update\) \[feedback\]/);
});

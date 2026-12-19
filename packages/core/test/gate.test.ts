import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../src/project.ts";
import { loadSkills } from "../src/packs.ts";
import { countWords, gate, resolveGateVenue, type GateItem } from "../src/gate.ts";
import type { Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, "..", "..", "cli", "src", "main.ts");

// A made-up venue, written by hand for these tests. Its limits are not any real venue's.
const VENUE = `---
id: testconf
label: Test Conference
source: https://example.org/policy
checked: "2026-01-01"
placement: end
heading: AI Use Statement
write: "Drafted with {tools}."
revise: "Revised with {tools}."
wordLimit:
  words: 120
abstractWordLimit:
  words: 30
requiredSections: [Limitations]
requiredStatements: [data-availability]
review: double-blind
figureLimit: 0
guidelines: https://example.org/guidelines
guidelinesChecked: "2026-01-01"
---
- A venue file written for the tests.
`;

const BIB = `@article{lee2020,
  author = {Lee, Dana},
  title = {A study of reading speed},
  journal = {Journal of Reading},
  year = {2020},
  doi = {10.1000/xyz123}
}
`;

const GOOD: Draft = {
  title: "Reading speed in classrooms",
  abstract: "We compare two reading methods in classrooms and report which one pupils prefer.",
  sections: [
    { id: "introduction", heading: "Introduction", text: "Reading speed has been studied in many classrooms [@lee2020]. This paper compares two methods that teachers already use." },
    { id: "methods", heading: "Methods", text: "Pupils read short texts under each method. Teachers recorded the time each pupil needed." },
    { id: "results", heading: "Results", text: "Pupils finished the texts sooner under the second method, and most of them preferred it." },
    { id: "limitations", heading: "Limitations", text: "The pupils came from one school, so the findings may not hold elsewhere." },
    { id: "data-availability", heading: "Data availability", text: "The anonymised timings are available in a public repository on request." },
  ],
  model: "test:model",
  generatedAt: "2026-01-01T00:00:00Z",
};

function paper(draft: Draft, opts: { venue?: boolean | string; authors?: string[]; bib?: string; extra?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "urt-gate-"));
  const venue = opts.venue === false ? "" : `venue: ${opts.venue ?? "testconf"}\n`;
  writeFileSync(join(dir, "urt.yaml"), `title: ${draft.title}\n${venue}authors: ${JSON.stringify(opts.authors ?? ["Pat Writer"])}\n${opts.extra ?? ""}`);
  writeFileSync(join(dir, "refs.bib"), opts.bib ?? BIB);
  writeFileSync(join(dir, "notes.md"), "# Notes\n");
  mkdirSync(join(dir, "skills", "venues"), { recursive: true });
  writeFileSync(join(dir, "skills", "venues", "testconf.md"), VENUE);
  mkdirSync(join(dir, ".urt"), { recursive: true });
  writeFileSync(join(dir, ".urt", "draft.json"), JSON.stringify(draft));
  return dir;
}

const run = (draft: Draft, opts?: Parameters<typeof paper>[1]) => gate(loadProject(paper(draft, opts)));
const ids = (items: GateItem[], severity: GateItem["severity"]) => items.filter((i) => i.severity === severity).map((i) => i.id);
const withSection = (text: string, heading = "Discussion"): Draft => ({ ...GOOD, sections: [...GOOD.sections, { id: heading.toLowerCase(), heading, text }] });

test("a paper that meets the venue's rules is ready", () => {
  const r = run(GOOD);
  assert.deepEqual(ids(r.items, "block"), []);
  assert.equal(r.verdict, "ready");
  assert.equal(r.venue?.id, "testconf");
  const pass = ids(r.items, "pass");
  for (const id of ["length.words", "length.abstract", "section.present", "statement.data-availability", "blind.clean", "ai.declaration"]) assert.ok(pass.includes(id), id);
  // The references have no online check yet: a reminder, not a block.
  assert.ok(ids(r.items, "warn").includes("refs.not-checked-online"));
});

test("over the word limit blocks, and the item says by how much", () => {
  const long = withSection(Array.from({ length: 40 }, (_, i) => `Pupils in class ${i + 1} read the second text aloud.`).join(" "));
  const r = run(long);
  const item = r.items.find((i) => i.id === "length.words")!;
  assert.equal(item.severity, "block");
  assert.match(item.message, /\d+ words, \d+ over the 120-word limit/);
  assert.equal(r.verdict, "blocked");
  const shortAbstract = run({ ...GOOD, abstract: Array.from({ length: 40 }, () => "word").join(" ") });
  assert.equal(shortAbstract.items.find((i) => i.id === "length.abstract")!.severity, "block");
});

test("words are counted as the venue counts them: values filled in, citations and the abstract left out", () => {
  const p = loadProject(paper(GOOD));
  assert.equal(countWords(p, "One two [@lee2020] three. [fig:a] four"), 4);
  const r = gate(p);
  assert.match(r.items.find((i) => i.id === "length.words")!.message, /^\d+ of 120 words\.$/);
  const mainWords = GOOD.sections.reduce((n, s) => n + countWords(p, s.text), 0);
  assert.equal(Number(/^(\d+)/.exec(r.items.find((i) => i.id === "length.words")!.message)![1]), mainWords);
});

test("a missing data availability statement and a missing required section block", () => {
  const without = { ...GOOD, sections: GOOD.sections.filter((s) => s.id !== "data-availability" && s.id !== "limitations") };
  const r = run(without);
  assert.ok(ids(r.items, "block").includes("statement.data-availability"));
  assert.ok(ids(r.items, "block").includes("section.missing"));
  assert.match(r.items.find((i) => i.id === "section.missing")!.fix!, /Limitations/);
});

test("a statement paragraph counts when it has no heading of its own", () => {
  const folded = { ...GOOD, sections: GOOD.sections.filter((s) => s.id !== "data-availability").map((s) => (s.id === "results" ? { ...s, text: `${s.text}\n\nThe data are available in a public repository.` } : s)) };
  assert.equal(run(folded).items.find((i) => i.id === "statement.data-availability")!.severity, "pass");
});

test("double-blind: a name or an email in the text blocks; softer leaks warn; nothing is edited", () => {
  const leaky = withSection("Pat Writer ran the pilot and can be reached at pat@example.org. In our previous work [@lee2020] we reported the same effect. The pilot used the University of Nowhere classrooms.");
  const before = JSON.stringify(leaky);
  const r = run(leaky, { authors: ["Pat Writer", "Dana Lee"] });
  const blocks = ids(r.items, "block");
  assert.ok(blocks.includes("blind.author-name"));
  assert.ok(blocks.includes("blind.email"));
  const warns = ids(r.items, "warn");
  assert.ok(warns.includes("blind.self-reference"));
  assert.ok(warns.includes("blind.affiliation"));
  assert.equal(JSON.stringify(leaky), before);
  const place = r.items.find((i) => i.id === "blind.email")!;
  assert.equal(place.section, "Discussion");
  assert.equal(place.paragraph, 1);
  assert.equal(r.items.some((i) => i.id === "blind.clean"), false);
});

test("double-blind: an acknowledgements section and a repository link warn", () => {
  const r = run({ ...withSection("Thanks to everyone.", "Acknowledgements"), abstract: GOOD.abstract }, {});
  assert.ok(ids(r.items, "warn").includes("blind.acknowledgements"));
  const link = run(withSection("The code is at https://github.com/someone/project for reading."));
  assert.ok(ids(link.items, "warn").includes("blind.link"));
});

test("the anonymity checks run only for a double-blind venue", () => {
  const sk = `---\nid: openconf\nlabel: Open Conference\nsource: https://example.org/p\nchecked: "2026-01-01"\nplacement: end\nheading: AI Use Statement\nwrite: "x {tools}"\nrevise: "y {tools}"\nreview: single-blind\nguidelines: https://example.org/g\nguidelinesChecked: "2026-01-01"\n---\n- a\n`;
  const dir = paper(withSection("Pat Writer ran the pilot (pat@example.org)."), { venue: "openconf" });
  writeFileSync(join(dir, "skills", "venues", "openconf.md"), sk);
  const r = gate(loadProject(dir));
  assert.equal(r.items.some((i) => i.group === "Anonymity"), false);
});

test("a citation that is not in refs.bib blocks; a reference without a DOI warns", () => {
  const r = run(withSection("A second source supports this [@missing2021]."));
  const block = r.items.find((i) => i.id === "refs.unresolved")!;
  assert.equal(block.severity, "block");
  assert.match(block.message, /missing2021/);
  const noDoi = run(GOOD, { bib: BIB.replace("  doi = {10.1000/xyz123}\n", "").replace("year = {2020},", "year = {2020}") });
  assert.ok(ids(noDoi.items, "warn").includes("refs.no-doi"));
});

test("the errors of urt check block and its warnings warn", () => {
  const r = run(withSection("Pupils were {{results.missing.cell}} faster. This number is stray: 4812."));
  assert.ok(r.items.some((i) => i.severity === "block" && i.rule === "URT001" && i.group === "Draft checks"));
  assert.ok(r.items.some((i) => i.severity === "warn" && i.rule === "URT002"));
});

test("claim-strength rules (URT50x) reach the gate", () => {
  const r = run(withSection("The results approached significance, so the second method may help."), { extra: "design: cohort\n" });
  assert.ok(r.items.some((i) => i.rule === "URT502" && i.severity === "warn"));
});

test("more figures than the venue allows blocks, and an uncited figure shows under figures", () => {
  const dir = paper(GOOD);
  mkdirSync(join(dir, "results"), { recursive: true });
  writeFileSync(join(dir, "results", "main.csv"), "Method,Speed\nfirst,10\nsecond,12\n");
  writeFileSync(join(dir, "figures.json"), JSON.stringify({ figures: [{ id: "speed", table: "main", chart: "dot", series: [{ column: "Speed" }] }] }));
  const r = gate(loadProject(dir));
  assert.equal(r.items.find((i) => i.id === "figures.count")?.severity, "block");
  assert.ok(r.items.some((i) => i.rule === "URT401" && i.group === "Figures and tables"));
});

test("without a venue the gate says so and still runs the draft checks", () => {
  const r = run(GOOD, { venue: false });
  assert.equal(r.venue, null);
  assert.ok(ids(r.items, "warn").includes("venue.none"));
  assert.equal(r.items.some((i) => i.group === "Length"), false);
  assert.equal(r.verdict, "ready");
});

test("a venue named on the command line replaces urt.yaml's, and project venue files are found", () => {
  const p = loadProject(paper(GOOD, { venue: false }));
  assert.equal(resolveGateVenue(p), undefined);
  assert.equal(resolveGateVenue(p, "testconf")?.label, "Test Conference");
  assert.equal(resolveGateVenue(p, "elsevier")?.id, "elsevier");
  assert.throws(() => resolveGateVenue(p, "no-such-venue"), /No venue called/);
  assert.equal(gate(p, resolveGateVenue(p, "testconf")).venue?.id, "testconf");
});

test("venue files without the new fields still load, and the gate says their limits are not recorded", () => {
  const s = loadSkills();
  assert.deepEqual(s.errors, []);
  const elsevier = s.venues.find((v) => v.id === "elsevier")!;
  assert.equal(elsevier.wordLimit, undefined);
  assert.deepEqual(elsevier.requiredSections, []);
  const r = gate(loadProject(paper(GOOD, { venue: "elsevier" })));
  assert.ok(r.items.some((i) => i.id === "venue.no-limits"));
  assert.equal(r.items.some((i) => i.group === "Length" || i.group === "Anonymity"), false);
  assert.ok(r.items.some((i) => i.id === "ai.declaration" && i.severity === "pass"));
});

test("a limit without its guidelines page and date is refused when the venue file loads", () => {
  const dir = paper(GOOD);
  writeFileSync(join(dir, "skills", "venues", "bad.md"), VENUE.replace("id: testconf", "id: bad").replace(/guidelines: .*\nguidelinesChecked: .*\n/, ""));
  const errors = loadProject(dir) && loadSkills([join(dir, "skills")]).errors;
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /guidelines/);
});

test("every limit in a built-in venue file has its source URL and the day it was read", () => {
  for (const v of loadSkills().venues) {
    const stated = v.wordLimit || v.abstractWordLimit || v.pageLimit || v.requiredSections.length || v.requiredStatements.length || v.review || v.referenceStyle || v.figureLimit !== undefined || v.tableLimit !== undefined;
    if (!stated) continue;
    assert.match(v.guidelines ?? "", /^https:\/\//, v.id);
    assert.match(v.guidelinesChecked ?? "", /^\d{4}-\d{2}-\d{2}$/, v.id);
  }
});

test("urt gate exits non-zero when something blocks and zero when the paper is ready", () => {
  const ok = spawnSync(process.execPath, [main, "gate", paper(GOOD)], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.match(ok.stdout, /ready/i);
  const bad = spawnSync(process.execPath, [main, "gate", paper({ ...GOOD, sections: GOOD.sections.filter((s) => s.id !== "data-availability") })], { encoding: "utf8" });
  assert.equal(bad.status, 1, bad.stderr + bad.stdout);
  assert.match(bad.stdout, /1 item blocks submission/);
  assert.match(bad.stdout, /data availability statement/);
  const noDraft = spawnSync(process.execPath, [main, "gate", mkdtempSync(join(tmpdir(), "urt-gate-"))], { encoding: "utf8" });
  assert.notEqual(noDraft.status, 0);
});

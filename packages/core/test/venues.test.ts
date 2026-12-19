import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject } from "../src/project.ts";
import { findVenue, loadSkills } from "../src/packs.ts";
import { disclosure, disclosureStatement, toMarkdown, toLatex, toDocx, paperHtml } from "../src/export.ts";
import type { Draft } from "../src/writer.ts";

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..", "..", "..", "examples", "hybrid-retrieval");

const draft: Draft = {
  title: "T",
  abstract: "An abstract.",
  sections: [
    { id: "introduction", heading: "Introduction", text: "Known work [@robertson2009bm25]." },
    { id: "results", heading: "Results", text: "Recall was {{main.bm25.recall_20}}%." },
  ],
  model: "ollama:gemma",
  generatedAt: "2026-11-30T00:00:00Z",
};

const project = (venue?: string, extra = "") => {
  const dir = mkdtempSync(join(tmpdir(), "urt-venue-"));
  cpSync(join(example, "results"), join(dir, "results"), { recursive: true });
  cpSync(join(example, "refs.bib"), join(dir, "refs.bib"));
  writeFileSync(join(dir, "urt.yaml"), `title: T\n${venue ? `venue: ${JSON.stringify(venue)}\n` : ""}${extra}`);
  return loadProject(dir);
};

test("every built-in venue policy names its source and the date it was checked", () => {
  const s = loadSkills();
  assert.deepEqual(s.errors, []);
  assert.deepEqual(s.venues.map((v) => v.id).sort(), ["acl", "elsevier", "icmje", "icml", "ieee", "nature", "neurips", "plos", "springer-nature", "taylor-francis", "wiley"]);
  for (const v of s.venues) {
    assert.match(v.source, /^https:\/\//, v.id);
    assert.match(v.checked, /^\d{4}-\d{2}-\d{2}$/, v.id);
    assert.ok(v.notes.length >= 2, v.id);
  }
});

test("a venue is chosen by id or by a name that mentions the publisher", () => {
  const s = loadSkills();
  assert.equal(findVenue(s, "elsevier")?.id, "elsevier");
  assert.equal(findVenue(s, "IEEE Transactions on Learning Technologies")?.id, "ieee");
  assert.equal(findVenue(s, "Findings of EMNLP 2026")?.id, "acl");
  assert.equal(findVenue(s, "a Springer journal")?.id, "springer-nature");
  assert.equal(findVenue(s, "Oracle Journal"), undefined, "ACL inside another word does not count");
  assert.equal(findVenue(s, "SIGIR 2026"), undefined);
  assert.equal(findVenue(s, undefined), undefined);
});

test("without a venue the general statement stays at the end", () => {
  const p = project();
  assert.equal(disclosure(p, draft).placement, "end");
  assert.match(toMarkdown(p, draft), /## References[\s\S]+## AI Use Statement/);
});

test("Elsevier: its heading and wording, immediately before the references", () => {
  const p = project("elsevier");
  const text = disclosureStatement(p, draft);
  assert.match(text, /^During the preparation of this work the author\(s\) used Ultimate Research Tool \(version [\d.]+\) with the language model ollama:gemma in order to draft/);
  assert.match(text, /take\(s\) full responsibility for the content of the publication\.$/);
  assert.doesNotMatch(text, /\{\w+\}/);
  const md = toMarkdown(p, draft);
  assert.match(md, /## Declaration of generative AI and AI-assisted technologies in the manuscript preparation process\n\n[^\n]+\n\n## References/);
  assert.doesNotMatch(md, /AI Use Statement/);
  const tex = toLatex(p, draft);
  assert.ok(tex.indexOf("\\section*{Declaration of generative AI") < tex.indexOf("\\bibliography{"));
  assert.match(paperHtml(p, draft), /Declaration of generative AI[\s\S]+<h2>References<\/h2>/);
});

test("acknowledgments venues merge into an existing Acknowledgments section", async () => {
  const p = project("ieee");
  assert.match(toMarkdown(p, draft), /## Acknowledgments\n\nThe text of this article was generated with .*sections: Abstract, Introduction, Results\./);
  const withAck: Draft = { ...draft, sections: [...draft.sections, { id: "acknowledgements", heading: "Acknowledgements", text: "We thank the teachers." }] };
  const md = toMarkdown(p, withAck);
  assert.equal(md.match(/## Acknowledg/g)!.length, 1);
  assert.match(md, /We thank the teachers\.\n\nThe text of this article was generated with/);
  assert.ok((await toDocx(p, withAck)).length > 4000);
});

test("the statement follows the mode, and can be switched off", () => {
  const revised = project("wiley", "mode: revise\n");
  assert.match(disclosureStatement(revised, draft), /rewrite the language and structure of the authors' draft/);
  assert.match(disclosureStatement(revised, draft), /accessed November 2026/);
  assert.doesNotMatch(toMarkdown(project("wiley", "disclosure: false\n"), draft), /Acknowledgments/);
  assert.match(disclosure(project("icmje"), draft).coverLetter!, /In preparing this submission we used Ultimate Research Tool/);
});

test("a project can add its own venue", () => {
  const p = project("My Journal");
  mkdirSync(join(p.dir, "skills", "venues"), { recursive: true });
  writeFileSync(
    join(p.dir, "skills", "venues", "mine.md"),
    '---\nid: mine\nlabel: My Journal\nsource: https://example.org/policy\nchecked: "2026-11-30"\nplacement: before-references\nheading: Use of AI\nwrite: "We used {tools}."\nrevise: "We used {tools}."\n---\n- One note.\n',
  );
  assert.match(toMarkdown(loadProject(p.dir), draft), /## Use of AI\n\nWe used Ultimate Research Tool/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { CSV_COLUMNS, csvCell, exportBibtex, exportCsv, exportRis, importBibtex, importRis, openLibrary, parseBibtex, type Library } from "../../src/library/index.ts";
import { tempDir } from "./fixtures.ts";

function filled(): Library {
  const lib = openLibrary(tempDir("export"));
  lib.addWork({
    title: "Spaced practice improves Recall & retention in schools",
    authors: ["Jane Smith", "Hans-Peter Müller", "Jan van der Berg"],
    year: 2020,
    venue: "Journal of Learning & Memory",
    doi: "10.1000/jlm.2020.101",
    abstract: "We compared spaced and massed practice in 240 students; recall was 71% vs 63%.",
    type: "article",
    extra: { volume: "12", issue: "3", pages: "101-120" },
  });
  lib.addWork({ title: "A preprint about attention", authors: ["John Doe"], year: 2021, arxiv: "2101.00001", type: "preprint" });
  lib.addWork({ title: "Learning to rank at scale", authors: ["Ann Lee"], year: 2019, venue: "Proceedings of the Conference on Things", type: "proceedings-article" });
  lib.addTag(1, "memory");
  lib.addTag(1, "education");
  lib.addTag(3, "ranking");
  lib.addToCollection(1, "Reviews/Learning");
  lib.addNote(1, "Read twice.");
  return lib;
}

const summary = (lib: Library) =>
  lib
    .listWorks({ sort: "title", order: "asc" })
    .map((w) => ({ title: w.title, authors: w.authors, year: w.year, venue: w.venue, doi: w.doi, arxiv: w.arxiv, type: w.type, abstract: w.abstract, tags: lib.tagsOf(w.id) }));

test("BibTeX export reads back as the same works", async () => {
  const lib = filled();
  const bib = exportBibtex(lib);
  assert.match(bib, /@article\{smith2020spaced,/);
  assert.match(bib, /author = \{Smith, Jane and Müller, Hans-Peter and van der Berg, Jan\}/);
  assert.match(bib, /title = \{Spaced practice improves Recall \\& retention in schools\}/);
  assert.match(bib, /pages = \{101--120\}/);
  assert.match(bib, /@misc\{doe2021preprint,[\s\S]*eprint = \{2101\.00001\}[\s\S]*archiveprefix = \{arXiv\}/);
  assert.match(bib, /@inproceedings\{lee2019learning,[\s\S]*booktitle = \{Proceedings of the Conference on Things\}/);
  assert.equal(parseBibtex(bib).length, 3);

  const back = openLibrary(tempDir("export-back"));
  const r = await importBibtex(back, bib);
  assert.deepEqual([r.added, r.skipped], [3, 0]);
  assert.deepEqual(summary(back), summary(lib));
  assert.equal(back.findWork({ doi: "10.1000/jlm.2020.101" })!.citekey, "smith2020spaced", "citation keys survive");
  assert.equal(back.findWork({ doi: "10.1000/jlm.2020.101" })!.extra.pages, "101--120");
  lib.close();
  back.close();
});

test("RIS export reads back as the same works", async () => {
  const lib = filled();
  const ris = exportRis(lib);
  assert.match(ris, /^TY {2}- JOUR\r\nID {2}- smith2020spaced\r\nTI {2}- Spaced practice/);
  assert.match(ris, /AU {2}- van der Berg, Jan/);
  assert.match(ris, /SP {2}- 101\r\nEP {2}- 120/);
  assert.equal((ris.match(/^ER {2}- /gm) ?? []).length, 3);
  const back = openLibrary(tempDir("export-ris"));
  const r = await importRis(back, ris);
  assert.deepEqual([r.added, r.skipped], [3, 0]);
  const a = summary(lib);
  const b = summary(back);
  // RIS has no arXiv field: the preprint's id travels in its URL, and its type is kept by UNPB
  assert.deepEqual(b, a);
  assert.equal(back.findWork({ doi: "10.1000/jlm.2020.101" })!.extra.pages, "101-120");
  lib.close();
  back.close();
});

test("the export can be limited with the same filter as the list", () => {
  const lib = filled();
  assert.equal(parseBibtex(exportBibtex(lib, { tag: "memory" })).length, 1);
  assert.equal(parseBibtex(exportBibtex(lib, { collection: "Reviews" })).length, 1);
  assert.equal(exportBibtex(lib, { text: "no such words" }), "");
  assert.equal(exportRis(lib, { tag: "none" }), "");
  assert.equal(exportCsv(lib, { tag: "none" }), `${CSV_COLUMNS.join(",")}\r\n`);
  lib.close();
});

test("CSV has one row per work, quotes what needs quoting and defuses formulas", () => {
  const lib = filled();
  lib.addWork({ title: '=HYPERLINK("http://example.com")', authors: ["Eve"], year: 2022 });
  const csv = exportCsv(lib, { sort: "added", order: "asc" });
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines[0], CSV_COLUMNS.join(","));
  assert.equal(lines.length, 5);
  assert.ok(lines[1]!.startsWith("1,smith2020spaced,Spaced practice improves Recall & retention in schools,Jane Smith; Hans-Peter Müller; Jan van der Berg,2020,Journal of Learning & Memory,article,10.1000/jlm.2020.101,,,"), lines[1]);
  assert.ok(lines[1]!.includes("education; memory,Reviews/Learning"));
  assert.ok(lines[4]!.includes(`"'=HYPERLINK(""http://example.com"")"`), lines[4]);
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("line\nbreak"), '"line\nbreak"');
  assert.equal(csvCell("@cmd"), "'@cmd");
  assert.equal(csvCell(2020), "2020");
  lib.close();
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Fetcher } from "../../src/scholar.ts";
import { addToReadingList } from "../../src/literature.ts";
import { bibFileRefs, importBibtex, importCslJson, importFile, importReadingList, importRis, importZotero, openLibrary, parseBibtex, parseCslJson, parseRis, sniffFormat, unLatex, zoteroStatus } from "../../src/library/index.ts";
import { tempDir, writePdf, writeText } from "./fixtures.ts";

const BIB = (dir: string) => `% exported by a reference manager
@comment{ignored}
@article{smith2020spaced,
  author = {Smith, Jane and M{\\"u}ller, Hans-Peter and van der Berg, Jan},
  title = {Spaced practice improves {R}ecall in schools},
  journal = {Journal of Learning \\& Memory},
  year = {2020},
  volume = {12},
  number = {3},
  pages = {101--120},
  doi = {https://doi.org/10.1000/JLM.2020.101},
  keywords = {memory; education},
  abstract = {We compared spaced and massed practice in 240 students.},
  file = {Full Text PDF:files/spaced.pdf:application/pdf;Snapshot:https://example.org/page.html:text/html;Gone:files/gone.pdf:application/pdf}
}
@misc{doe2021attention,
  author = {Doe, John},
  title = {A preprint about attention},
  year = {2021},
  eprint = {2101.00001v2},
  archiveprefix = {arXiv}
}
@book{notitle, author = {Nobody}}
@inproceedings{lee2019,
  author = {Lee, Ann},
  title = {Learning to rank at scale},
  booktitle = {Proceedings of the Conference on Things},
  year = {2019},
  url = {https://doi.org/10.1000/conf.2019.7}
}
`;

test("BibTeX: fields, accents, identifiers, keywords and file paths are read; entries without a title are skipped", async () => {
  const dir = tempDir("bib");
  mkdirSync(join(dir, "files"));
  writePdf(join(dir, "files"), "spaced.pdf");
  const lib = openLibrary(tempDir("bibws"));
  const r = await importBibtex(lib, BIB(dir), { baseDir: dir });
  assert.deepEqual([r.found, r.added, r.merged, r.skipped, r.filesAttached, r.filesMissing, r.filesSkipped], [4, 3, 0, 1, 1, 1, 1]);
  assert.match(r.notes.join(" "), /1 file\(s\) named in the BibTeX were not found/);

  const smith = lib.findWork({ doi: "10.1000/jlm.2020.101" })!;
  assert.equal(smith.title, "Spaced practice improves Recall in schools");
  assert.deepEqual(smith.authors, ["Jane Smith", "Hans-Peter Müller", "Jan van der Berg"]);
  assert.equal(smith.venue, "Journal of Learning & Memory");
  assert.equal(smith.citekey, "smith2020spaced");
  assert.equal(smith.type, "article");
  assert.deepEqual([smith.extra.volume, smith.extra.issue, smith.extra.pages], ["12", "3", "101--120"]);
  assert.deepEqual(lib.tagsOf(smith.id), ["education", "memory"]);
  assert.equal(lib.listFiles(smith.id).length, 1);
  assert.ok(lib.listFiles(smith.id)[0]!.parsed);
  assert.deepEqual(smith.sources, ["bibtex"]);

  const doe = lib.findWork({ arxiv: "2101.00001" })!;
  assert.equal(doe.type, "preprint");
  assert.deepEqual(doe.authors, ["John Doe"]);
  assert.equal(lib.findWork({ doi: "10.1000/conf.2019.7" })!.type, "proceedings-article", "a DOI inside the URL is found");
  assert.equal(lib.findWork({ doi: "10.1000/conf.2019.7" })!.venue, "Proceedings of the Conference on Things");
  lib.close();
});

test("importing the same BibTeX again changes nothing", async () => {
  const dir = tempDir("again");
  mkdirSync(join(dir, "files"));
  writePdf(join(dir, "files"), "spaced.pdf");
  const lib = openLibrary(tempDir("againws"));
  await importBibtex(lib, BIB(dir), { baseDir: dir });
  const before = lib.stats();
  const events = lib.listEvents({ limit: 1000 }).length;
  const r = await importBibtex(lib, BIB(dir), { baseDir: dir });
  assert.deepEqual([r.added, r.merged, r.filesAttached], [0, 3, 0]);
  assert.deepEqual(lib.stats(), before);
  assert.equal(lib.listEvents({ limit: 1000 }).length, events + 1, "only the import itself is recorded");
  lib.close();
});

test("BibTeX file fields as Zotero, JabRef and Mendeley write them", () => {
  assert.deepEqual(bibFileRefs("Full Text:C\\:\\\\papers\\\\a.pdf:application/pdf"), [{ path: "C:\\papers\\a.pdf", mime: "application/pdf" }]);
  assert.deepEqual(bibFileRefs("Full Text PDF:/home/a/b.pdf:application/pdf;Snapshot:/home/a/b.html:text/html"), [{ path: "/home/a/b.pdf", mime: "application/pdf" }, { path: "/home/a/b.html", mime: "text/html" }]);
  assert.deepEqual(bibFileRefs(":files/12/c.pdf:pdf"), [{ path: "files/12/c.pdf", mime: "pdf" }]);
  assert.deepEqual(bibFileRefs("papers/d.pdf"), [{ path: "papers/d.pdf" }]);
  assert.deepEqual(bibFileRefs("Full Text:C:/papers/e.pdf:application/pdf"), [{ path: "C:/papers/e.pdf", mime: "application/pdf" }]);
});

test("LaTeX accents and symbols become characters", () => {
  assert.equal(unLatex('M{\\"u}ller Erd\\H{o}s Fran\\c{c}ois \\\'{e}cole Dvo\\v{r}\\\'ak {\\ss}'), "M{ü}ller Erdős François école Dvořák {ß}");
  assert.equal(unLatex("R\\&D 50\\% of x\\_y"), "R&D 50% of x_y");
});

const RIS = `TY  - JOUR
ID  - jones2018
TI  - Sleep and the consolidation of
      declarative memory
AU  - Jones, Mary
AU  - Chen, Wei
PY  - 2018/03/01/
T2  - Sleep Medicine Reviews
JO  - Sleep Med Rev
VL  - 40
IS  - 2
SP  - 10
EP  - 22
DO  - 10.1016/j.smrv.2018.01.002
AB  - Sleep supports memory.
KW  - sleep
KW  - memory
N1  - Check the control group.
L1  - files/jones.pdf
UR  - https://pubmed.ncbi.nlm.nih.gov/29876543/
ER  -

TY  - CPAPER
TI  - A talk about attention
AU  - Vaswani, Ashish
PY  - 2017
T2  - NeurIPS
UR  - https://arxiv.org/abs/1706.03762v7
ER  -

TY  - GEN
AU  - Nobody
ER  -
`;

test("RIS: continued lines, authors, pages, identifiers in URLs, notes and attachments", async () => {
  const dir = tempDir("ris");
  mkdirSync(join(dir, "files"));
  writePdf(join(dir, "files"), "jones.pdf");
  const lib = openLibrary(tempDir("risws"));
  const r = await importRis(lib, `\uFEFF${RIS.replace(/\n/g, "\r\n")}`, { baseDir: dir });
  assert.deepEqual([r.found, r.added, r.skipped, r.filesAttached], [3, 2, 1, 1]);
  const jones = lib.findWork({ doi: "10.1016/j.smrv.2018.01.002" })!;
  assert.equal(jones.title, "Sleep and the consolidation of declarative memory");
  assert.deepEqual(jones.authors, ["Mary Jones", "Wei Chen"]);
  assert.equal(jones.year, "2018");
  assert.equal(jones.venue, "Sleep Medicine Reviews");
  assert.equal(jones.pmid, "29876543");
  assert.equal(jones.citekey, "jones2018");
  assert.deepEqual([jones.extra.volume, jones.extra.issue, jones.extra.pages], ["40", "2", "10-22"]);
  assert.deepEqual(lib.tagsOf(jones.id), ["memory", "sleep"]);
  assert.deepEqual(lib.listNotes(jones.id).map((n) => n.text), ["Check the control group."]);
  assert.equal(lib.listFiles(jones.id).length, 1);
  const talk = lib.findWork({ arxiv: "1706.03762" })!;
  assert.equal(talk.type, "proceedings-article");
  // A second import does not duplicate the note
  await importRis(lib, RIS, { baseDir: dir });
  assert.equal(lib.listNotes(jones.id).length, 1);
  lib.close();
});

const CSL = JSON.stringify([
  { id: "ITEM-1", type: "article-journal", title: "Effects of exercise on mood", author: [{ family: "Garcia", given: "Ana" }, { literal: "World Health Organization" }], issued: { "date-parts": [[2022, 5, 1]] }, "container-title": "Journal of Mood", DOI: "10.5555/mood.1", volume: "9", page: "1-10", keyword: "exercise, mood", abstract: "Exercise helped.", PMID: "777" },
  { id: "ITEM-2", type: "paper-conference", title: "A conference paper", author: [{ family: "Ito", given: "Rei" }], issued: { raw: "2021-06" }, "container-title": "ConfProc" },
  { id: "ITEM-3", type: "book", author: [{ family: "Untitled" }] },
]);

test("CSL-JSON: names, dates, types, keywords; a list or an {items} object", async () => {
  const lib = openLibrary(tempDir("cslws"));
  const r = await importCslJson(lib, CSL);
  assert.deepEqual([r.found, r.added, r.skipped], [3, 2, 1]);
  const w = lib.findWork({ doi: "10.5555/mood.1" })!;
  assert.deepEqual(w.authors, ["Ana Garcia", "World Health Organization"]);
  assert.equal(w.year, "2022");
  assert.equal(w.pmid, "777");
  assert.equal(w.extra.pages, "1-10");
  assert.deepEqual(lib.tagsOf(w.id), ["exercise", "mood"]);
  const c = lib.findWork({ title: "A conference paper" })!;
  assert.equal(c.type, "proceedings-article");
  assert.equal(c.year, "2021");
  assert.equal(parseCslJson(JSON.stringify({ items: JSON.parse(CSL) })).length, 3);
  assert.throws(() => parseCslJson("{not json"), /not valid JSON/);
  assert.throws(() => parseCslJson('{"a":1}'), /list of items/);
  lib.close();
});

test("a file is recognised by what is in it, and records can be tagged and collected as they come in", async () => {
  const dir = tempDir("sniff");
  assert.equal(sniffFormat(BIB(dir)), "bibtex");
  assert.equal(sniffFormat(RIS), "ris");
  assert.equal(sniffFormat(CSL), "csl-json");
  assert.equal(sniffFormat("hello"), null);
  const file = writeText(dir, "library.txt", RIS);
  const lib = openLibrary(tempDir("sniffws"));
  const r = await importFile(lib, file, { tags: ["from zotero"], collection: "Imports/2026" });
  assert.equal(r.format, "RIS");
  assert.equal(lib.countWorks({ tag: "from zotero" }), 2);
  assert.equal(lib.countWorks({ collection: "Imports" }), 2);
  await assert.rejects(importFile(lib, writeText(dir, "x.dat", "hello")), /Could not tell/);
  lib.close();
});

test("parsers can be used without a library", () => {
  const [a] = parseBibtex("@article{k, author = {Doe, Jane}, title = {T}, year = 2020, doi = {10.1/x}}");
  assert.deepEqual(a!.work.authors, ["Jane Doe"]);
  assert.equal(parseRis("TY  - JOUR\nTI  - T\nER  - ")[0]!.work.title, "T");
  assert.equal(parseCslJson("[]").length, 0);
});

// ---------- the reading list of the literature tool ----------

test("a reading list becomes works tagged 'reading list', with its notes and read marks", async () => {
  const folder = tempDir("reading");
  const work = (id: string, title: string) => ({ id, title, authors: ["Pat Quinn"], year: "2020", venue: "V", doi: id.replace("doi:", ""), arxiv: "", url: "", abstract: "An abstract.", citations: 12, type: "article", topic: "", retracted: false, openAccess: "", sources: ["openalex"], foundBy: ["topic"] });
  addToReadingList(folder, [work("doi:10.1000/one", "The first paper on reading lists"), work("doi:10.1000/two", "The second paper on reading lists")]);
  const list = JSON.parse((await import("node:fs")).readFileSync(join(folder, "reading-list.json"), "utf8"));
  list.items[0].note = "Start here";
  list.items[1].read = true;
  writeFileSync(join(folder, "reading-list.json"), JSON.stringify(list));
  const lib = openLibrary(tempDir("readingws"));
  const r = await importReadingList(lib, folder);
  assert.deepEqual([r.found, r.added], [2, 2]);
  const one = lib.findWork({ doi: "10.1000/one" })!;
  assert.deepEqual(lib.tagsOf(one.id), ["reading list"]);
  assert.deepEqual(lib.listNotes(one.id).map((n) => n.text), ["Start here"]);
  assert.equal(one.citations, 12);
  assert.deepEqual(one.sources.sort(), ["openalex", "reading-list"]);
  assert.deepEqual(lib.tagsOf(lib.findWork({ doi: "10.1000/two" })!.id), ["read", "reading list"]);
  assert.equal((await importReadingList(lib, tempDir("noreading"))).found, 0, "a folder without a reading list imports nothing");
  lib.close();
});

// ---------- Zotero's local API ----------

type Json = unknown;

/** A stand-in for Zotero's local server. */
function fakeZotero(opts: { items: Json[]; collections: Json[]; fileUrls?: Record<string, string>; status?: number }): { fetcher: Fetcher; urls: string[] } {
  const urls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    urls.push(url);
    const u = new URL(url);
    const reply = (status: number, body: string) => ({ ok: status < 400, status, text: async () => body, headers: { get: () => null } });
    if (opts.status && opts.status !== 200) return reply(opts.status, "");
    const page = (all: Json[]) => {
      const start = Number(u.searchParams.get("start") ?? 0);
      return reply(200, JSON.stringify(all.slice(start, start + Number(u.searchParams.get("limit") ?? 25))));
    };
    if (u.pathname === "/api/users/0/items") return page(opts.items);
    if (u.pathname === "/api/users/0/collections") return page(opts.collections);
    const file = /^\/api\/users\/0\/items\/(\w+)\/file\/view\/url$/.exec(u.pathname);
    if (file) return opts.fileUrls?.[file[1]!] ? reply(200, opts.fileUrls[file[1]!]!) : reply(404, "");
    return reply(404, "");
  };
  return { fetcher, urls };
}

test("Zotero running: items, tags, collections, notes and PDFs come across; Zotero is only read", async () => {
  const dir = tempDir("zotero");
  const pdf = writePdf(dir, "zotero-file.pdf");
  const { fetcher, urls } = fakeZotero({
    collections: [
      { data: { key: "COLP", name: "Thesis" } },
      { data: { key: "COLC", name: "Chapter 2", parentCollection: "COLP" } },
    ],
    items: [
      { data: { key: "ITEM1", itemType: "journalArticle", title: "Spaced practice improves recall", creators: [{ creatorType: "author", firstName: "Jane", lastName: "Smith" }, { creatorType: "editor", firstName: "Ed", lastName: "Itor" }], date: "2020-05-01", publicationTitle: "Journal of Learning", DOI: "10.1000/jl.1", volume: "4", tags: [{ tag: "memory" }, { tag: "to read" }], collections: ["COLC"], abstractNote: "We compared." } },
      { data: { key: "ATT1", itemType: "attachment", parentItem: "ITEM1", contentType: "application/pdf", filename: "smith.pdf", linkMode: "imported_file" } },
      { data: { key: "ATT2", itemType: "attachment", parentItem: "ITEM1", contentType: "text/html", filename: "snapshot.html", linkMode: "linked_url" } },
      { data: { key: "ATT3", itemType: "attachment", parentItem: "ITEM1", contentType: "application/pdf", filename: "lost.pdf", linkMode: "imported_file" } },
      { data: { key: "NOTE1", itemType: "note", parentItem: "ITEM1", note: "<p>Check the <b>sample</b> size &amp; power.</p>" } },
      { data: { key: "ITEM2", itemType: "preprint", title: "A preprint on attention", creators: [{ creatorType: "author", name: "Some Lab" }], date: "2021", url: "https://arxiv.org/abs/2101.00001", extra: "PMID: 4242" } },
    ],
    fileUrls: { ATT1: pathToFileURL(pdf).href },
  });
  const lib = openLibrary(tempDir("zoterows"));
  const r = await importZotero(lib, { fetcher, pageSize: 2 });
  assert.equal(r.available, true);
  assert.deepEqual([r.found, r.added, r.merged, r.filesAttached, r.filesMissing, r.filesSkipped], [2, 2, 0, 1, 1, 1]);
  const a = lib.findWork({ doi: "10.1000/jl.1" })!;
  assert.deepEqual(a.authors, ["Jane Smith"], "editors are not authors");
  assert.equal(a.year, "2020");
  assert.equal(a.extra.zoteroKey, "ITEM1");
  assert.deepEqual(lib.tagsOf(a.id), ["memory", "to read"]);
  assert.deepEqual(lib.collectionsOf(a.id).map((c) => c.path), ["Thesis/Chapter 2"]);
  assert.deepEqual(lib.listNotes(a.id).map((n) => n.text), ["Check the sample size & power."]);
  assert.ok(lib.listFiles(a.id)[0]!.parsed);
  const b = lib.findWork({ arxiv: "2101.00001" })!;
  assert.equal(b.pmid, "4242");
  assert.equal(b.type, "preprint");
  // Paging worked and nothing but reads were made, only to this computer
  assert.ok(urls.length > 4);
  assert.ok(urls.every((u) => u.startsWith("http://localhost:23119/api/")));
  // Again: nothing new
  const again = await importZotero(lib, { fetcher });
  assert.deepEqual([again.added, again.merged, again.filesAttached, lib.countWorks()], [0, 2, 0, 2]);
  assert.equal(lib.listNotes(a.id).length, 1);
  lib.close();
});

test("Zotero absent, closed to other programs, too old, or not on this computer: skipped, with the reason", async () => {
  const lib = openLibrary(tempDir("zabsent"));
  const refused: Fetcher = async () => {
    throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  };
  const none = await importZotero(lib, { fetcher: refused });
  assert.equal(none.available, false);
  assert.match(none.notes[0]!, /not running/);
  assert.equal(none.found, 0);
  assert.equal(lib.countWorks(), 0);

  const forbidden = await zoteroStatus({ fetcher: fakeZotero({ items: [], collections: [], status: 403 }).fetcher });
  assert.equal(forbidden.available, false);
  assert.match(forbidden.reason, /Allow other applications/);
  const old = await zoteroStatus({ fetcher: fakeZotero({ items: [], collections: [], status: 404 }).fetcher });
  assert.match(old.reason, /version 7/);
  const ok = await zoteroStatus({ fetcher: fakeZotero({ items: [], collections: [] }).fetcher });
  assert.equal(ok.available, true);

  let asked = false;
  const spy: Fetcher = async () => {
    asked = true;
    throw new Error("must not be called");
  };
  const elsewhere = await zoteroStatus({ baseUrl: "http://example.com:23119", fetcher: spy });
  assert.equal(elsewhere.available, false);
  assert.match(elsewhere.reason, /this computer/);
  assert.equal(asked, false, "nothing is sent to another host");
  lib.close();
});

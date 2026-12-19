import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, toWork, exportBibtex, exportCsv, importBibtex, libraryPaths, migrate, openLibrary, schemaVersion } from "../../src/library/index.ts";
import { openDb, transaction } from "../../src/library/db.ts";
import { openDocument } from "../../src/reader.ts";
import { Work as WorkSchema, type Work } from "../../src/sources/types.ts";
import { tempDir, writePdf, writeText, pdf } from "./fixtures.ts";

const fresh = () => openLibrary(tempDir("library"));

// ---------- schema ----------

test("the library is created on first use, in library/library.db, with every table", () => {
  const ws = tempDir("create");
  const lib = openLibrary(ws);
  assert.ok(existsSync(libraryPaths(ws).db));
  const tables = lib.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => String(r.name));
  for (const t of ["schema_version", "works", "files", "texts", "collections", "work_collections", "tags", "work_tags", "notes", "decisions", "events"]) assert.ok(tables.includes(t), t);
  assert.equal(schemaVersion(lib.db), MIGRATIONS.length);
  lib.close();
  // Opening again keeps the data and applies nothing twice.
  const again = openLibrary(ws);
  assert.equal(schemaVersion(again.db), MIGRATIONS.length);
  assert.equal(again.db.prepare("SELECT COUNT(*) AS n FROM schema_version").get()!.n, MIGRATIONS.length);
  again.close();
});

test("migrations are applied once, in order, and keep the data", () => {
  const file = join(tempDir("migrate"), "x.db");
  const db = openDb(file);
  db.prepare("INSERT INTO works (title, added, updated) VALUES ('Kept', 'now', 'now')").run();
  db.close();
  const next = MIGRATIONS.length + 1;
  const later = [...MIGRATIONS, { version: next, about: "a column", sql: "ALTER TABLE works ADD COLUMN rating INTEGER;" }, { version: next + 1, about: "an index", sql: "CREATE INDEX works_rating ON works(rating);" }];
  const db2 = new DatabaseSync(file);
  assert.deepEqual(migrate(db2, later), [next, next + 1]);
  assert.equal(schemaVersion(db2), next + 1);
  assert.equal(db2.prepare("SELECT title FROM works").get()!.title, "Kept");
  assert.deepEqual(migrate(db2, later), []);
  db2.close();
});

test("a failing migration leaves no half-applied step", () => {
  const db = openDb(":memory:");
  assert.throws(() => migrate(db, [...MIGRATIONS, { version: MIGRATIONS.length + 1, about: "broken", sql: "CREATE TABLE ok (a); CREATE TABLE bad (" }]));
  assert.equal(schemaVersion(db), MIGRATIONS.length);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'ok'").get(), undefined);
});

test("a library made by a newer version is refused, not guessed at", () => {
  const file = join(tempDir("newer"), "x.db");
  const db = openDb(file, [...MIGRATIONS, { version: 7, about: "future", sql: "CREATE TABLE future (a);" }]);
  db.close();
  assert.throws(() => openDb(file), /newer version/);
});

// ---------- adding and merging ----------

test("works are added with identifiers cleaned and a citation key made", () => {
  const lib = fresh();
  const r = lib.addWork({ title: "Spaced practice improves recall", authors: ["Jane Smith", "Hans Müller"], year: 2020, doi: "https://doi.org/10.1000/ABC.1", venue: "Journal of Learning" });
  assert.equal(r.status, "added");
  assert.equal(r.work.doi, "10.1000/abc.1");
  assert.equal(r.work.year, "2020");
  assert.equal(r.work.citekey, "smith2020spaced");
  assert.equal(lib.addWork({ title: "Spaced practice and sleep", authors: ["Jane Smith"], year: 2020, doi: "10.1000/other" }).work.citekey, "smith2020spaced2");
  assert.throws(() => lib.addWork({ title: "  " }), /needs a title/);
  lib.close();
});

test("the same work is found by DOI, arXiv id, PubMed id and title, and what each knows is combined", () => {
  const lib = fresh();
  const first = lib.addWork({ title: "Attention is all you need", authors: ["Ashish Vaswani"], year: "2017", arxiv: "arXiv:1706.03762v5" }, { source: "arxiv" });
  assert.equal(first.work.arxiv, "1706.03762");
  // The arXiv DOI names the same preprint
  const byArxivDoi = lib.addWork({ title: "Attention Is All You Need", doi: "10.48550/arXiv.1706.03762", venue: "NeurIPS", abstract: "The dominant sequence transduction models are based on recurrent networks." }, { source: "openalex" });
  assert.equal(byArxivDoi.status, "merged");
  assert.equal(byArxivDoi.id, first.id);
  assert.deepEqual(byArxivDoi.work.sources, ["arxiv", "openalex"]);
  assert.equal(byArxivDoi.work.venue, "NeurIPS");
  assert.equal(byArxivDoi.work.doi, "10.48550/arxiv.1706.03762");
  // By PubMed id, then by title and year
  const pm = lib.addWork({ title: "Sleep and memory consolidation", year: 2018, pmid: "PMID: 123456" });
  assert.equal(lib.addWork({ title: "Something else entirely about sleep", pmid: "123456" }).id, pm.id);
  assert.equal(lib.addWork({ title: "Sleep and Memory Consolidation.", year: 2019 }).id, pm.id);
  assert.equal(lib.countWorks(), 2);
  // Nothing new: unchanged
  assert.equal(lib.addWork({ title: "Sleep and memory consolidation", year: 2018 }).status, "unchanged");
  lib.close();
});

test("a preprint and its published version are one work, but a correction with its own DOI is not", () => {
  const lib = fresh();
  const preprint = lib.addWork({ title: "Large effects of tiny nudges in schools", authors: ["Ana Lopez"], year: 2021, doi: "10.48550/arXiv.2101.00001" });
  const published = lib.addWork({ title: "Large effects of tiny nudges in schools", authors: ["Ana Lopez"], year: 2023, doi: "10.1000/journal.2023.5", venue: "Journal" });
  assert.equal(published.id, preprint.id);
  assert.equal(published.work.doi, "10.1000/journal.2023.5", "the published DOI replaces the preprint's");
  assert.equal(published.work.arxiv, "2101.00001");
  const erratum = lib.addWork({ title: "Large effects of tiny nudges in schools", authors: ["Ana Lopez"], year: 2023, doi: "10.1000/journal.2023.5e" });
  const other = lib.addWork({ title: "Large effects of tiny nudges in schools", authors: ["Ana Lopez"], year: 2023, doi: "10.1000/journal.2023.99" });
  assert.notEqual(other.id, preprint.id);
  assert.notEqual(erratum.id, other.id);
  lib.close();
});

test("titles that only look alike are kept apart", () => {
  const lib = fresh();
  const a = lib.addWork({ title: "Introduction", authors: ["Ann Lee"], year: 2020 });
  const b = lib.addWork({ title: "Introduction", authors: ["Bo Chen"], year: 2020 });
  assert.notEqual(a.id, b.id, "short titles need the same first author");
  const c = lib.addWork({ title: "Deep learning for protein folding prediction", authors: ["Ann Lee"], year: 2015 });
  const d = lib.addWork({ title: "Deep learning for protein folding prediction", authors: ["Ann Lee"], year: 2020 });
  assert.notEqual(c.id, d.id, "five years apart");
  const e = lib.addWork({ title: "Part one: effects of light on plant growth in winter", authors: ["Ann Lee"], year: 2020 });
  const f = lib.addWork({ title: "Part two: effects of light on plant growth in winter", authors: ["Ann Lee"], year: 2020 });
  assert.notEqual(e.id, f.id);
  lib.close();
});

test("a match never overwrites what the library already says, and an identifier owned by another work is left out", () => {
  const lib = fresh();
  const a = lib.addWork({ title: "Effects of sleep on learning in adolescents", authors: ["Kim Park"], year: 2019, venue: "Sleep Journal", doi: "10.1000/sleep" });
  const b = lib.addWork({ title: "A different paper on diet and mood", authors: ["Lou Wu"], year: 2019, pmid: "222" });
  // One record that names both works: the DOI is looked at first
  const merged = lib.addWork({ title: "Effects of sleep on learning in adolescents", authors: ["Kim Park"], year: 2019, venue: "Other Venue", doi: "10.1000/sleep", pmid: "222", abstract: "Teenagers slept longer." });
  assert.equal(merged.id, a.id);
  assert.equal(merged.work.venue, "Sleep Journal");
  assert.equal(merged.work.abstract, "Teenagers slept longer.");
  assert.equal(merged.work.pmid, "", "the PubMed id belongs to the other work");
  assert.equal(lib.getWork(b.id)!.pmid, "222");
  lib.close();
});

test("editing a work by hand replaces fields, and refuses an identifier another work holds", () => {
  const lib = fresh();
  const a = lib.addWork({ title: "Old title of a paper", year: 2020, doi: "10.1000/a" });
  lib.addWork({ title: "Another paper entirely", doi: "10.1000/b" });
  const edited = lib.updateWork(a.id, { title: "New title of a paper", venue: "Nature" });
  assert.equal(edited.title, "New title of a paper");
  assert.equal(edited.doi, "10.1000/a");
  assert.throws(() => lib.updateWork(a.id, { doi: "10.1000/b" }), /already has the DOI/);
  assert.equal(lib.findWork({ doi: "10.1000/a" })!.id, a.id);
  assert.equal(lib.findWork({ title: "NEW TITLE of a paper!" })!.id, a.id);
  lib.close();
});

// ---------- listing, tags, collections, notes ----------

test("works are filtered by text (accents and case ignored), year, tag, collection, files and decisions", async () => {
  const ws = tempDir("filter");
  const lib = openLibrary(ws);
  const a = lib.addWork({ title: "Müller's study of spaced practice", authors: ["Hans Müller"], year: 2019, abstract: "Students recalled more words." }).id;
  const b = lib.addWork({ title: "Sleep and consolidation", authors: ["Kim Park"], year: 2021, abstract: "Memory improves overnight." }).id;
  const c = lib.addWork({ title: "Diet and mood", year: 2023 }).id;
  assert.deepEqual(lib.listWorks({ text: "muller SPACED", sort: "title" }).map((w) => w.id), [a]);
  assert.deepEqual(lib.listWorks({ text: "overnight memory" }).map((w) => w.id), [b]);
  assert.deepEqual(lib.listWorks({ yearFrom: 2020, sort: "year", order: "asc" }).map((w) => w.id), [b, c]);
  assert.equal(lib.countWorks({ year: 2019 }), 1);

  lib.addTag(a, "memory");
  lib.addTag(b, "Memory");
  lib.addTag(b, "to read");
  assert.deepEqual(lib.tagsOf(b), ["memory", "to read"], "tags ignore case: one tag, the first spelling");
  assert.deepEqual(lib.listTags().map((t) => [t.name, t.works]), [["memory", 2], ["to read", 1]]);
  assert.equal(lib.countWorks({ tag: "MEMORY" }), 2);
  lib.removeTag(b, "memory");
  assert.equal(lib.countWorks({ tag: "memory" }), 1);

  lib.addToCollection(a, "Reviews/Learning");
  lib.addToCollection(b, "Reviews");
  assert.deepEqual(lib.listCollections().map((x) => [x.path, x.works]), [["Reviews", 1], ["Reviews/Learning", 1]]);
  assert.deepEqual(lib.listWorks({ collection: "Reviews", sort: "year", order: "asc" }).map((w) => w.id), [a, b], "sub-collections count");
  assert.deepEqual(lib.listWorks({ collection: "reviews/learning" }).map((w) => w.id), [a]);
  assert.deepEqual(lib.collectionsOf(a).map((x) => x.path), ["Reviews/Learning"]);
  lib.removeFromCollection(a, "Reviews/Learning");
  assert.equal(lib.countWorks({ collection: "Reviews/Learning" }), 0);
  assert.throws(() => lib.removeFromCollection(a, "Nowhere"), /No collection/);

  await lib.attachFile(a, writePdf(ws, "a.pdf"));
  assert.deepEqual(lib.listWorks({ hasFile: true }).map((w) => w.id), [a]);
  assert.equal(lib.countWorks({ hasFile: false }), 2);
  assert.equal(lib.countWorks({ hasText: true }), 1);

  lib.recordDecision({ workId: a, stage: "title-abstract", reviewer: "owner", decision: "include" });
  lib.recordDecision({ workId: b, stage: "title-abstract", reviewer: "owner", decision: "exclude", reason: "not about learning" });
  assert.deepEqual(lib.listWorks({ decision: { stage: "title-abstract", is: "include" } }).map((w) => w.id), [a]);
  assert.deepEqual(lib.listWorks({ decision: { stage: "title-abstract", is: "none" } }).map((w) => w.id), [c]);
  // A changed mind replaces the earlier decision in the filter, and stays in the history
  lib.recordDecision({ workId: b, stage: "title-abstract", reviewer: "owner", decision: "include" });
  assert.equal(lib.countWorks({ decision: { stage: "title-abstract", is: "include" } }), 2);
  assert.equal(lib.countWorks({ decision: { stage: "title-abstract", is: "exclude" } }), 0);
  assert.equal(lib.listDecisions({ workId: b, history: true }).length, 2);
  assert.equal(lib.listDecisions({ workId: b }).length, 1);
  assert.deepEqual(lib.listWorks({ limit: 1, offset: 1, sort: "added", order: "asc" }).map((w) => w.id), [b]);
  lib.close();
});

test("notes belong to a work and go with it", () => {
  const lib = fresh();
  const id = lib.addWork({ title: "A paper worth a note" }).id;
  const n = lib.addNote(id, "  Check the sample size.  ");
  assert.deepEqual(lib.listNotes(id).map((x) => x.text), ["Check the sample size."]);
  assert.throws(() => lib.addNote(id, "   "), /some text/);
  assert.throws(() => lib.addNote(999, "x"), /No work number 999/);
  lib.removeNote(n);
  assert.equal(lib.listNotes(id).length, 0);
  lib.close();
});

// ---------- files and full text ----------

test("a PDF is copied in by its hash and its text is stored paragraph by paragraph, as the reader sees it", async () => {
  const ws = tempDir("files");
  const lib = openLibrary(ws);
  const id = lib.addWork({ title: "Spaced practice and vocabulary recall", year: 2020 }).id;
  const source = writePdf(ws, "paper.pdf");
  const r = await lib.attachFile(id, source);
  assert.equal(r.status, "attached");
  assert.equal(r.parseError, "");
  assert.ok(r.paragraphs >= 2);

  const [file] = lib.listFiles(id);
  assert.equal(file!.kind, "pdf");
  assert.equal(file!.pages, 2);
  assert.ok(file!.parsed);
  assert.match(file!.path, /^[0-9a-f]{2}\/[0-9a-f]{64}\.pdf$/);
  assert.ok(existsSync(lib.filePath(file!)));
  assert.deepEqual(readdirSync(join(libraryPaths(ws).files)).length, 1);

  const doc = lib.getDocument(file!.id)!;
  const expected = await openDocument(source);
  assert.deepEqual(doc.passages.map((p) => [p.id, p.page, p.section, p.text]), expected.passages.map((p) => [p.id, p.page, p.section, p.text]));
  assert.deepEqual(doc.passages.map((p) => p.page).filter((p, i, all) => all.indexOf(p) === i), [1, 2]);

  // The same file again is recognised, not stored twice
  const again = await lib.attachFile(id, source);
  assert.equal(again.status, "already attached");
  assert.equal(lib.listFiles(id).length, 1);
  assert.equal(lib.stats().paragraphs, r.paragraphs);
  lib.close();
});

test("full text is searchable, with the page and passage of each hit", async () => {
  const ws = tempDir("search");
  const lib = openLibrary(ws);
  const a = lib.addWork({ title: "Spaced practice and vocabulary recall" }).id;
  const b = lib.addWork({ title: "Sleep notes" }).id;
  await lib.attachFile(a, writePdf(ws, "a.pdf"));
  await lib.attachFile(b, writeText(ws, "b.txt", "# Sleep notes\n\n## Results\n\nSleep after learning protected the memories from interference, as in earlier work.\n"));
  const hits = lib.searchText("massed PRACTICE recall");
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.workId, a);
  assert.equal(hits[0]!.page, 2);
  assert.match(hits[0]!.passage, /^P\d+$/);
  assert.equal(lib.searchText("interference").map((h) => h.workId)[0], b);
  assert.equal(lib.searchText("interference", { workId: a }).length, 0);
  assert.equal(lib.searchText("nonexistentword").length, 0);
  lib.close();
});

test("text, Markdown, HTML and publisher XML are read; other files are refused", async () => {
  const ws = tempDir("kinds");
  const lib = openLibrary(ws);
  const id = lib.addWork({ title: "Many formats" }).id;
  const html = writeText(ws, "page.html", "<html><head><title>x</title></head><body><h1>A study of sleep</h1><h2>Methods</h2><p>We recruited forty adults and measured their sleep for a week.</p><script>var a=1;</script><p>Results &amp; discussion follow in the next section of the page.</p></body></html>");
  const xml = writeText(ws, "article.xml", "<article><front><article-title>Sleep in adults</article-title></front><body><sec><title>Methods</title><p>We recruited forty adults and measured their sleep for a week.</p></sec><sec><title>Results</title><p>Adults who slept longer scored higher on the memory test we gave them.</p></sec></body><back><ref-list><ref><p>Reference text that must not appear in the paragraphs.</p></ref></ref-list></back></article>");
  const h = await lib.attachFile(id, html);
  const x = await lib.attachFile(id, xml);
  assert.equal(lib.getFile(h.fileId)!.kind, "html");
  assert.equal(lib.getFile(x.fileId)!.kind, "xml");
  const hd = lib.getDocument(h.fileId)!;
  assert.ok(hd.passages.some((p) => p.section === "Methods" && p.text.includes("forty adults")));
  assert.ok(hd.passages.some((p) => p.text.includes("Results & discussion")));
  assert.ok(!hd.passages.some((p) => p.text.includes("var a")));
  const xd = lib.getDocument(x.fileId)!;
  assert.ok(xd.passages.some((p) => p.section === "Results" && p.text.includes("memory test")));
  assert.ok(!xd.passages.some((p) => p.text.includes("Reference text")));
  await assert.rejects(lib.attachFile(id, writeText(ws, "slides.pptx", "x")), /use a PDF/i);
  await assert.rejects(lib.attachFile(id, join(ws, "missing.pdf")), /is not a file/);
  lib.close();
});

test("a PDF without readable text is kept, with the reason, and does not break the library", async () => {
  const ws = tempDir("scanned");
  const lib = openLibrary(ws);
  const id = lib.addWork({ title: "A scanned paper" }).id;
  const blank = join(ws, "scan.pdf");
  writeFileSync(blank, pdf([[""]]));
  const r = await lib.attachFile(id, blank);
  assert.equal(r.status, "attached");
  assert.match(r.parseError, /No readable text/);
  const [f] = lib.listFiles(id);
  assert.equal(f!.parsed, false);
  assert.equal(lib.getDocument(f!.id), undefined);
  assert.equal(lib.countWorks({ hasText: true }), 0);
  // Without parsing, a file can be attached quickly and read later
  const quick = await lib.attachFile(id, writePdf(ws, "later.pdf"), { parse: false });
  assert.equal(lib.getFile(quick.fileId)!.parsed, false);
  const read = await lib.reparseFile(quick.fileId);
  assert.ok(read.paragraphs >= 2);
  assert.ok(lib.getFile(quick.fileId)!.parsed);
  lib.close();
});

test("a file on its own becomes a work; the same file in two works is stored once, and removing one keeps the other", async () => {
  const ws = tempDir("loose");
  const lib = openLibrary(ws);
  const text = writeText(ws, "notes-on-sleep.md", "# Notes on sleep and memory\n\n## Summary\n\nSleep helps memories settle and this note says so in a full sentence.\n");
  const r = await lib.addFile(text);
  assert.equal(r.work.status, "added");
  assert.equal(r.work.work.title, "Notes on sleep and memory");
  const twin = lib.addWork({ title: "Another work holding the same file" }).id;
  const r2 = await lib.attachFile(twin, text);
  assert.equal(readdirSync(join(libraryPaths(ws).files)).length, 1);
  lib.removeFile(r.fileId);
  assert.ok(existsSync(lib.filePath(r2.fileId)), "still used by the other work");
  lib.removeFile(r2.fileId);
  assert.ok(!existsSync(join(libraryPaths(ws).files, lib.getFile(r2.fileId)?.path ?? "gone")));
  assert.equal(lib.stats().files, 0);
  assert.equal(lib.stats().paragraphs, 0);
  lib.close();
});

test("a library made before removal was soft gets the new columns and keeps its works", () => {
  const file = join(tempDir("upgrade"), "x.db");
  const old = openDb(file, MIGRATIONS.slice(0, 1));
  old.prepare("INSERT INTO works (title, title_key, added, updated) VALUES ('Made earlier', 'made earlier', 'n', 'n')").run();
  old.close();
  const db = new DatabaseSync(file);
  assert.deepEqual(migrate(db), MIGRATIONS.slice(1).map((m) => m.version));
  const row = db.prepare("SELECT title, removed_at, removed_reason FROM works").get()!;
  assert.deepEqual({ ...row }, { title: "Made earlier", removed_at: null, removed_reason: "" });
  db.close();
});

test("removing a work hides it everywhere by default but keeps its files, text, notes and decisions", async () => {
  const ws = tempDir("remove");
  const lib = openLibrary(ws);
  const id = lib.addWork({ title: "A paper to be removed", abstract: "Students recalled more words after spaced practice.", doi: "10.1000/gone" }).id;
  const keep = lib.addWork({ title: "A paper that stays", abstract: "Students recalled words." }).id;
  await lib.attachFile(id, writePdf(ws, "x.pdf"));
  lib.addNote(id, "n");
  lib.addTag(id, "t");
  lib.addToCollection(id, "Reviews");
  lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "owner", decision: "exclude", reason: "wrong population", quote: "Students recalled more words" });
  const files = lib.stats().files;
  const paragraphs = lib.stats().paragraphs;

  lib.removeWork(id, "duplicate of a retracted record");
  const removed = lib.getWork(id)!;
  assert.ok(removed.removed);
  assert.equal(removed.removedReason, "duplicate of a retracted record");

  // Hidden by default: lists, counts, text search, lookups, tags, collections, export
  assert.deepEqual(lib.listWorks().map((w) => w.id), [keep]);
  assert.equal(lib.countWorks(), 1);
  assert.equal(lib.countWorks({ text: "removed" }), 0);
  assert.equal(lib.searchText("massed practice").length, 0);
  assert.equal(lib.findWork({ doi: "10.1000/gone" }), undefined);
  assert.equal(lib.findWork({ doi: "10.1000/gone" }, { includeRemoved: true })!.id, id);
  assert.deepEqual(lib.listTags().map((t) => [t.name, t.works]), [["t", 0]]);
  assert.deepEqual(lib.listCollections().map((c) => [c.path, c.works]), [["Reviews", 0]]);
  assert.ok(!exportBibtex(lib).includes("A paper to be removed"));
  assert.ok(!exportCsv(lib).includes("A paper to be removed"));
  assert.deepEqual(lib.stats().works, 1);
  assert.deepEqual(lib.stats().removed, 1);

  // ...and listed when asked
  assert.deepEqual(lib.listWorks({ removed: "only" }).map((w) => w.id), [id]);
  assert.deepEqual(lib.listWorks({ removed: "include", sort: "added", order: "asc" }).map((w) => w.id), [id, keep]);
  assert.ok(exportBibtex(lib, { removed: "include" }).includes("A paper to be removed"));
  assert.equal(lib.searchText("massed practice", { includeRemoved: true }).length, 1);

  // Nothing was deleted: what a review has to report is all still there
  assert.equal(lib.listDecisions({ workId: id }).length, 1);
  assert.equal(lib.listDecisions({ stage: "title-abstract" })[0]!.reason, "wrong population");
  assert.equal(lib.listDecisions({ workId: id })[0]!.grounded, true);
  assert.equal(lib.listNotes(id).length, 1);
  assert.deepEqual(lib.tagsOf(id), ["t"]);
  assert.equal(lib.listFiles(id).length, 1);
  assert.ok(existsSync(lib.filePath(lib.listFiles(id)[0]!)));
  assert.deepEqual([lib.stats().files, lib.stats().paragraphs], [files, paragraphs]);
  assert.deepEqual(lib.listWorks({ removed: "include", decision: { stage: "title-abstract", is: "exclude" } }).map((w) => w.id), [id]);
  const events = lib.listEvents({ workId: id }).map((e) => e.action);
  assert.ok(events.includes("add work") && events.includes("remove work"));
  assert.match(lib.listEvents({ action: "remove work" })[0]!.detail, /A paper to be removed.*duplicate of a retracted record/);

  // Removing again changes nothing and is not recorded twice
  lib.removeWork(id);
  assert.equal(lib.listEvents({ action: "remove work" }).length, 1);
  lib.close();
});

test("adding a removed work again restores it, with everything it had, instead of making a duplicate", async () => {
  const ws = tempDir("restore");
  const lib = openLibrary(ws);
  const id = lib.addWork({ title: "Effects of sleep on learning in adolescents", authors: ["Kim Park"], year: 2019, doi: "10.1000/sleep" }).id;
  lib.addTag(id, "kept tag");
  lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "owner", decision: "exclude" });
  lib.removeWork(id);
  // By DOI
  const back = lib.addWork({ title: "Effects of sleep on learning in adolescents", doi: "10.1000/sleep", abstract: "Teenagers slept longer." });
  assert.equal(back.status, "restored");
  assert.equal(back.id, id);
  assert.equal(back.work.removed, "");
  assert.equal(back.work.abstract, "Teenagers slept longer.");
  assert.equal(lib.countWorks({ removed: "include" }), 1, "no duplicate");
  assert.deepEqual(lib.tagsOf(id), ["kept tag"]);
  assert.equal(lib.listDecisions({ workId: id }).length, 1);
  assert.deepEqual(lib.listEvents({ workId: id }).map((e) => e.action), ["add work", "tag", "decision", "remove work", "restore work", "merge work"]);
  // By title alone, and nothing new learned
  lib.removeWork(id);
  const again = lib.addWork({ title: "Effects of Sleep on Learning in Adolescents", authors: ["Kim Park"], year: 2019 });
  assert.equal(again.status, "restored");
  assert.equal(again.id, id);
  assert.equal(lib.countWorks(), 1);
  // Or by hand
  lib.removeWork(id);
  assert.equal(lib.restoreWork(id).removed, "");
  assert.equal(lib.listEvents({ action: "restore work" }).length, 3);
  assert.equal(lib.restoreWork(id).id, id, "restoring a work that is in the library does nothing");
  // An import reports it
  lib.removeWork(id);
  const r = await importBibtex(lib, "@article{k, author = {Park, Kim}, title = {Effects of sleep on learning in adolescents}, year = {2019}, doi = {10.1000/sleep}}");
  assert.deepEqual([r.added, r.merged, r.restored], [0, 0, 1]);
  lib.close();
});

// ---------- decisions ----------

test("a decision's quote is checked against the work's abstract and full text", async () => {
  const ws = tempDir("decisions");
  const lib = openLibrary(ws);
  const id = lib.addWork({ title: "Spaced practice and vocabulary recall", abstract: "We compared spaced and massed practice in 240 students and measured recall after one week." }).id;
  const fromAbstract = lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "provider:model", decision: "include", reason: "right population", quote: "compared spaced and massed practice in 240 students" });
  assert.equal(fromAbstract.grounded, true);
  const invented = lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "provider:other", decision: "include", quote: "randomised controlled trial of 500 adults" });
  assert.equal(invented.grounded, false);
  assert.equal(lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "owner", decision: "maybe" }).grounded, null);
  assert.throws(() => lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "provider:third", decision: "include", quote: "randomised controlled trial of 500 adults" }, { requireGrounded: true }), /not in the work's text/);
  assert.throws(() => lib.recordDecision({ workId: id, stage: "title-abstract", reviewer: "provider:third", decision: "include" }, { requireGrounded: true }), /needs a quote/);
  assert.equal(lib.listDecisions({ workId: id, history: true }).length, 3, "refused decisions are not recorded");

  await lib.attachFile(id, writePdf(ws, "p.pdf"));
  const full = lib.recordDecision({ workId: id, stage: "full-text", reviewer: "owner", decision: "include", quote: "Recall was higher after spaced practice than after massed practice" }, { requireGrounded: true });
  assert.equal(full.grounded, true);
  assert.equal(full.page, 2);
  assert.throws(() => lib.recordDecision({ workId: id, stage: "x", reviewer: "owner", decision: "yes" as never }), /one of/);
  lib.close();
});

// ---------- the record of changes ----------

test("the record of changes is append-only", () => {
  const lib = fresh();
  const id = lib.addWork({ title: "Something to change" }).id;
  lib.addTag(id, "x");
  lib.updateWork(id, { venue: "V" });
  assert.deepEqual(lib.listEvents({ workId: id }).map((e) => e.action), ["add work", "tag", "edit work"]);
  assert.throws(() => lib.db.exec("UPDATE events SET action = 'x'"), /append-only/);
  assert.throws(() => lib.db.exec("DELETE FROM events"), /append-only/);
  lib.close();
});

test("a failed change rolls back, and a failed inner step undoes only its own part", () => {
  const lib = fresh();
  assert.throws(() => transaction(lib.db, () => {
    lib.addWork({ title: "Inside a failed change" });
    throw new Error("stop");
  }), /stop/);
  assert.equal(lib.stats().works, 0);
  assert.equal(lib.listEvents().length, 0);
  transaction(lib.db, () => {
    lib.addWork({ title: "Kept by the outer change" });
    try {
      transaction(lib.db, () => {
        lib.addWork({ title: "Lost with the inner step" });
        throw new Error("inner");
      });
    } catch {
      // the outer change carries on
    }
  });
  assert.deepEqual(lib.listWorks().map((w) => w.title), ["Kept by the outer change"]);
  lib.close();
});

test("a Work from the sources service keeps its PubMed, PMC and Semantic Scholar ids, fields of study and open-access details", () => {
  const lib = fresh();
  const work: Work = {
    id: "doi:10.1000/sources.1", title: "A work found by the sources service", authors: ["Ana Lopez"], year: "2022", venue: "Journal", doi: "10.1000/sources.1", arxiv: "", url: "", abstract: "An abstract.",
    citations: 40, type: "article", topic: "Memory", retracted: false, openAccess: "https://example.org/paper.pdf", sources: ["semanticscholar"], foundBy: ["topic"],
    pmid: "31337", pmcid: "PMC99999", s2: "abc123def", fieldsOfStudy: ["Psychology", "Education"], oaUrl: "https://example.org/paper.pdf", oaLicence: "cc-by",
  };
  const added = lib.addWork(work, { source: "semanticscholar" });
  const w = added.work;
  assert.deepEqual([w.pmid, w.pmcid, w.s2], ["31337", "PMC99999", "abc123def"]);
  assert.deepEqual(w.fieldsOfStudy, ["Psychology", "Education"]);
  assert.equal(w.openAccess, "https://example.org/paper.pdf");
  assert.equal(w.license, "CC-BY", "oaLicence fills the licence");
  assert.equal(lib.findWork({ pmid: "31337" })!.id, added.id);
  assert.equal(lib.findWork({ s2: "abc123def" })!.id, added.id);
  // A later record of the same work from elsewhere adds fields of study and does not lose any
  const more = lib.addWork({ title: "A work found by the sources service", doi: "10.1000/sources.1", fieldsOfStudy: ["Medicine", "Psychology"] });
  assert.deepEqual(more.work.fieldsOfStudy, ["Psychology", "Education", "Medicine"]);
  // And it goes back to the search tools in their own shape
  const back = toWork(lib.getWork(added.id)!);
  assert.deepEqual([back.pmid, back.pmcid, back.s2, back.oaUrl, back.oaLicence], ["31337", "PMC99999", "abc123def", "https://example.org/paper.pdf", "CC-BY"]);
  assert.deepEqual(back.fieldsOfStudy, ["Psychology", "Education", "Medicine"]);
  assert.equal(back.id, "doi:10.1000/sources.1");
  assert.ok(WorkSchema.safeParse(back).success, "a valid Work for the other tools");
  // A work with only a rights statement has no oaLicence
  const closed = lib.addWork({ title: "Behind a paywall entirely", license: "© 2020 Publisher" }).work;
  assert.equal(toWork(closed).oaLicence, undefined);
  lib.close();
});

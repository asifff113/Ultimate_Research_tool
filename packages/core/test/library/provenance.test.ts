import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanLicense, importBibtex, importCslJson, isOpenLicense, openLibrary, parseBibtex } from "../../src/library/index.ts";
import { tempDir, writePdf, writeText } from "./fixtures.ts";

const row = (lib: ReturnType<typeof openLibrary>, sql: string) => ({ ...lib.db.prepare(sql).get()! });

test("licence names and URLs are recorded in one form, and only open licences count as open", () => {
  assert.deepEqual(cleanLicense("CC BY 4.0"), { license: "CC-BY-4.0", licenseUrl: "" });
  assert.deepEqual(cleanLicense("cc-by-nc-nd"), { license: "CC-BY-NC-ND", licenseUrl: "" });
  assert.deepEqual(cleanLicense("https://creativecommons.org/licenses/by-sa/3.0/"), { license: "CC-BY-SA-3.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/" });
  assert.deepEqual(cleanLicense("", "https://creativecommons.org/publicdomain/zero/1.0/"), { license: "CC0-1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" });
  assert.deepEqual(cleanLicense("Public Domain"), { license: "public-domain", licenseUrl: "" });
  assert.deepEqual(cleanLicense("© 2020 Some Publisher"), { license: "© 2020 Some Publisher", licenseUrl: "" });
  assert.deepEqual(cleanLicense(undefined), { license: "", licenseUrl: "" });
  assert.deepEqual(["CC-BY-4.0", "CC0-1.0", "public-domain", "CC-BY-NC-4.0"].map(isOpenLicense), [true, true, true, true]);
  assert.deepEqual(["© 2020 Some Publisher", "", "all rights reserved"].map(isOpenLicense), [false, false, false]);
});

test("an import records where each work, file and paragraph came from and when, and no licence unless the input has one", async () => {
  const dir = tempDir("prov");
  mkdirSync(join(dir, "files"));
  writePdf(join(dir, "files"), "a.pdf");
  const lib = openLibrary(tempDir("provws"));
  const before = new Date().toISOString();
  await importBibtex(lib, "@article{a2020, author = {Ann Lee}, title = {A paper with a file}, year = {2020}, file = {files/a.pdf}}", { baseDir: dir });
  const w = lib.findWork({ title: "A paper with a file" })!;
  assert.equal(w.source, "bibtex");
  assert.ok(w.fetchedAt >= before && w.fetchedAt <= new Date().toISOString());
  assert.equal(w.license, "");
  const f = lib.listFiles(w.id)[0]!;
  assert.deepEqual([f.source, f.license, f.licenseUrl], ["bibtex", "", ""]);
  assert.ok(f.fetchedAt);
  // Stored as NULL, not as empty text: "not recorded"
  assert.deepEqual(row(lib, "SELECT license, license_url, source FROM texts LIMIT 1"), { license: null, license_url: null, source: "bibtex" });
  assert.deepEqual(row(lib, "SELECT license, license_url FROM works"), { license: null, license_url: null });
  assert.deepEqual(row(lib, "SELECT COUNT(*) AS n FROM texts WHERE fetched_at IS NULL"), { n: 0 });
  // Importing again keeps the first record of where it came from
  await importBibtex(lib, "@article{a2020, author = {Ann Lee}, title = {A paper with a file}, year = {2020}}", { baseDir: dir });
  assert.equal(lib.getWork(w.id)!.fetchedAt, w.fetchedAt);
  // A work added by hand through the API has nothing recorded unless it is told
  assert.equal(lib.addWork({ title: "Typed in by hand" }).work.source, "");
  assert.equal(lib.addWork({ title: "From a lookup", source: "openalex", license: "cc-by", fetchedAt: "2026-12-01T00:00:00.000Z" }).work.license, "CC-BY");
  lib.close();
});

test("a licence in the input is kept: BibTeX, CSL-JSON and Zotero rights, and an open one is passed to the record's files", async () => {
  const dir = tempDir("lic");
  mkdirSync(join(dir, "files"));
  writePdf(join(dir, "files"), "open.pdf");
  writePdf(join(dir, "files"), "closed.pdf", [["Introduction", "A closed paper that says something about the world in a full sentence."]]);
  const lib = openLibrary(tempDir("licws"));
  const r = await importBibtex(lib, `
@article{open1, author = {Ann Lee}, title = {An open access paper}, year = {2021}, license = {https://creativecommons.org/licenses/by/4.0/}, file = {files/open.pdf}}
@article{closed1, author = {Bo Chen}, title = {A paper behind a paywall}, year = {2021}, rights = {© 2021 Some Publisher}, file = {files/closed.pdf}}`, { baseDir: dir });
  assert.equal(r.filesAttached, 2);
  const open = lib.findWork({ title: "An open access paper" })!;
  assert.deepEqual([open.license, open.licenseUrl], ["CC-BY-4.0", "https://creativecommons.org/licenses/by/4.0/"]);
  const openFile = lib.listFiles(open.id)[0]!;
  assert.deepEqual([openFile.license, openFile.licenseUrl], ["CC-BY-4.0", "https://creativecommons.org/licenses/by/4.0/"]);
  const closed = lib.findWork({ title: "A paper behind a paywall" })!;
  assert.equal(closed.license, "© 2021 Some Publisher", "the statement is recorded as given");
  assert.equal(lib.listFiles(closed.id)[0]!.license, "", "but it says nothing about reuse, so the file carries no licence");

  await importCslJson(lib, JSON.stringify([{ id: "x", type: "article-journal", title: "A CSL paper", license: "CC BY-NC 4.0" }]));
  assert.equal(lib.findWork({ title: "A CSL paper" })!.license, "CC-BY-NC-4.0");
  assert.equal(parseBibtex("@article{k, title = {T}, rights = {CC0}}")[0]!.work.license, "CC0");
  lib.close();
});

test("only texts with a recorded licence can be asked for, and a licence found later is recorded on the text", async () => {
  const ws = tempDir("filterlic");
  const lib = openLibrary(ws);
  const a = lib.addWork({ title: "Licensed paper on practice" }).id;
  const b = lib.addWork({ title: "Unlicensed paper on practice" }).id;
  const c = lib.addWork({ title: "Paper with a rights statement only" }).id;
  const para = "Recall improved after spaced practice in every group we tested here.";
  await lib.attachFile(a, writeText(ws, "a.txt", `# Licensed\n\n## Results\n\n${para}\n`), { source: "unpaywall", license: "CC-BY-4.0" });
  await lib.attachFile(b, writeText(ws, "b.txt", `# Unlicensed\n\n## Results\n\n${para} Plus more.\n`), { source: "file" });
  await lib.attachFile(c, writeText(ws, "c.txt", `# Statement\n\n## Results\n\n${para} Again.\n`), { source: "file", license: "all rights reserved" });

  assert.equal(lib.searchText("spaced practice").length, 3);
  assert.deepEqual(lib.searchText("spaced practice", { licensed: true }).map((h) => h.workId), [a, c]);
  assert.deepEqual(lib.searchText("spaced practice", { licensed: "open" }).map((h) => h.workId), [a]);
  assert.deepEqual(lib.searchText("spaced practice", { licensed: false }).map((h) => h.workId), [b]);
  const hit = lib.searchText("spaced practice", { licensed: "open" })[0]!;
  assert.deepEqual([hit.license, hit.source], ["CC-BY-4.0", "unpaywall"]);

  assert.deepEqual(lib.listWorks({ licensedText: true, sort: "added", order: "asc" }).map((w) => w.id), [a, c]);
  assert.deepEqual(lib.listWorks({ licensedText: "open" }).map((w) => w.id), [a]);
  assert.deepEqual(lib.listWorks({ licensedText: false }).map((w) => w.id), [b]);
  assert.equal(lib.documentsOf(a, { licensed: "open" }).length, 1);
  assert.equal(lib.documentsOf(b, { licensed: true }).length, 0);
  assert.equal(lib.documentsOf(b).length, 1);

  // A licence learned later, for example from an open-access lookup
  const file = lib.listFiles(b)[0]!;
  const updated = lib.setFileLicense(file.id, "https://creativecommons.org/licenses/by/4.0/");
  assert.deepEqual([updated.license, updated.licenseUrl], ["CC-BY-4.0", "https://creativecommons.org/licenses/by/4.0/"]);
  assert.deepEqual(lib.searchText("spaced practice", { licensed: "open" }).map((h) => h.workId), [a, b]);
  assert.ok(lib.listEvents({ action: "set licence" }).length === 1);

  // Reading the file's text again keeps its provenance
  await lib.reparseFile(file.id);
  assert.deepEqual(lib.searchText("plus more", { licensed: "open" }).map((h) => h.license), ["CC-BY-4.0"]);
  lib.close();
});

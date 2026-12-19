// Library: /api/library/*. The library lives in the workspace's library/ folder (see docs/tools/library.md).
// Each request opens it, answers and closes it, so a long job (Zotero, fetching full text) never holds it
// against a click on the page.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { exportBibtex, exportCsv, exportRis, fetchOpenFullTexts, importFile, importReadingList, importZotero, openLibrary, readReadingList, resolveKey, type FetchResult, type Library, type LibraryImportReport, type WorkFilter } from "@urt/core";
import type { RouteFactory } from "./index.ts";

/** The works a request asks for, from its query string. The same filter picks what is exported. */
export function filterOf(q: URLSearchParams): WorkFilter {
  const f: WorkFilter = {};
  const num = (k: string) => (q.get(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : undefined);
  if (q.get("text")?.trim()) f.text = q.get("text")!.trim();
  if (q.get("tag")) f.tag = q.get("tag")!;
  if (q.get("collection")) f.collection = q.get("collection")!;
  const year = num("year");
  if (year !== undefined) f.year = year;
  if (q.get("hasText") === "1") f.hasText = true;
  else if (q.get("hasText") === "0") f.hasText = false;
  if (q.get("license") === "recorded") f.licensedText = true;
  else if (q.get("license") === "open") f.licensedText = "open";
  else if (q.get("license") === "none") f.licensedText = false;
  if (q.get("removed") === "only" || q.get("removed") === "include") f.removed = q.get("removed") as "only" | "include";
  const sort = q.get("sort");
  if (sort === "added" || sort === "updated" || sort === "title" || sort === "year" || sort === "citations") f.sort = sort;
  if (q.get("order") === "asc" || q.get("order") === "desc") f.order = q.get("order") as "asc" | "desc";
  return f;
}

const id = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error("Choose a work first.");
  return n;
};

/** A work as the list shows it. */
function row(lib: Library, workId: number) {
  const w = lib.getWork(workId)!;
  const files = lib.listFiles(workId);
  return {
    id: w.id,
    citekey: w.citekey,
    title: w.title,
    authors: w.authors,
    year: w.year,
    venue: w.venue,
    doi: w.doi,
    retracted: w.retracted,
    removed: w.removed,
    tags: lib.tagsOf(workId),
    files: files.length,
    hasText: files.some((f) => f.parsed),
    // The licences recorded on its files, so the list can say whether full text may be quoted.
    licenses: [...new Set(files.map((f) => f.license).filter(Boolean))],
  };
}

const libraryRoutes: RouteFactory = (s) => {
  /** What the last import or fetch found, kept so the page can show it when the job is done. */
  let last: { kind: "import" | "fetch"; at: string; report?: LibraryImportReport & { available?: boolean }; fetched?: FetchResult[]; notes?: string[] } | null = null;

  async function withLib<T>(fn: (lib: Library) => T | Promise<T>): Promise<T> {
    const lib = openLibrary(s.workspace);
    try {
      return await fn(lib);
    } finally {
      lib.close();
    }
  }
  /** A file the page sent, copied to a temporary folder under its own name (the extension says what it is). */
  async function upload(req: Parameters<typeof s.readRaw>[0], name: string, use: (path: string) => Promise<unknown>) {
    const tmp = mkdtempSync(join(tmpdir(), "urt-lib-"));
    try {
      const path = join(tmp, basename(name) || "file");
      writeFileSync(path, await s.readRaw(req));
      return await use(path);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  const state = () =>
    withLib((lib) => ({
      stats: lib.stats(),
      tags: lib.listTags(),
      collections: lib.listCollections(),
      readingList: readReadingList(join(s.workspace, "literature")).items.length,
      unpaywallEmail: !!resolveKey("UNPAYWALL_EMAIL")?.trim(),
      last,
    }));

  return async ({ req, res, url, route, json, busy, download }) => {
    if (route === "GET state" || route === "GET stats") {
      s.send(res, 200, await state());
      return true;
    }
    if (route === "GET list") {
      const q = url.searchParams;
      const limit = Math.min(500, Math.max(1, Number(q.get("limit")) || 100));
      const offset = Math.max(0, Number(q.get("offset")) || 0);
      const out = await withLib((lib) => {
        // Second mode: paragraphs of full text that hold every word, with the licence recorded for each.
        if (q.get("mode") === "fulltext") {
          const query = q.get("text")?.trim() ?? "";
          const hits = lib.searchText(query, { limit: 60, includeRemoved: q.get("removed") !== undefined && q.get("removed") !== "" }).map((h) => ({ ...h, text: h.text.length > 600 ? `${h.text.slice(0, 600)}…` : h.text, title: lib.getWork(h.workId)?.title ?? "" }));
          return { mode: "fulltext" as const, hits, total: hits.length, works: [] };
        }
        const f = filterOf(q);
        return { mode: "works" as const, total: lib.countWorks(f), works: lib.listWorks({ ...f, limit, offset }).map((w) => row(lib, w.id)), hits: [] };
      });
      s.send(res, 200, out);
      return true;
    }
    const detail = /^GET work\/(\d+)$/.exec(route);
    if (detail) {
      const out = await withLib((lib) => {
        const workId = id(detail[1]);
        const work = lib.getWork(workId);
        if (!work) throw new Error(`No work number ${workId} in the library.`);
        return {
          work,
          files: lib.listFiles(workId),
          tags: lib.tagsOf(workId),
          collections: lib.collectionsOf(workId),
          notes: lib.listNotes(workId),
          decisions: lib.listDecisions({ workId, history: true }),
          events: lib.listEvents({ workId, limit: 30 }),
        };
      });
      s.send(res, 200, out);
      return true;
    }
    const exported = /^GET export\.(bib|ris|csv)$/.exec(route);
    if (exported) {
      const f = filterOf(url.searchParams);
      const [text, type] = await withLib((lib) => (exported[1] === "bib" ? [exportBibtex(lib, f), "application/x-bibtex"] : exported[1] === "ris" ? [exportRis(lib, f), "application/x-research-info-systems"] : [exportCsv(lib, f), "text/csv"]));
      download(`library.${exported[1]}`, `${type}; charset=utf-8`, text!);
      return true;
    }

    // Everything below changes the library.
    if (route === "POST tag") {
      const b = await json<{ id?: number; tag?: string; remove?: boolean }>();
      await withLib((lib) => (b.remove ? lib.removeTag(id(b.id), b.tag ?? "") : lib.addTag(id(b.id), b.tag ?? "")));
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST collection") {
      const b = await json<{ id?: number; collection?: string; remove?: boolean }>();
      if (!b.collection?.trim()) throw new Error("A collection needs a name.");
      await withLib((lib) => (b.remove ? lib.removeFromCollection(id(b.id), b.collection!) : lib.addToCollection(id(b.id), b.collection!)));
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST note") {
      const b = await json<{ id?: number; text?: string }>();
      await withLib((lib) => lib.addNote(id(b.id), b.text ?? ""));
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST remove" || route === "POST restore") {
      const b = await json<{ id?: number; reason?: string }>();
      await withLib((lib) => (route === "POST remove" ? lib.removeWork(id(b.id), b.reason ?? "") : lib.restoreWork(id(b.id))));
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST attach") {
      if (busy()) return true;
      const workId = id(url.searchParams.get("id"));
      const name = url.searchParams.get("name") || "file.pdf";
      const result = await upload(req, name, (path) => withLib((lib) => lib.attachFile(workId, path)));
      s.send(res, 200, result);
      return true;
    }
    if (route === "POST import") {
      if (busy()) return true;
      const name = url.searchParams.get("name") || "library.bib";
      if (!/\.(bib|bibtex|ris|json)$/i.test(name)) throw new Error("Use a BibTeX (.bib), RIS (.ris) or CSL-JSON (.json) file.");
      const report = (await upload(req, name, (path) => withLib((lib) => importFile(lib, path, { attachFiles: true })))) as LibraryImportReport;
      last = { kind: "import", at: new Date().toISOString(), report };
      s.send(res, 200, { report });
      return true;
    }
    if (route === "POST import/zotero" || route === "POST import/reading-list") {
      if (busy()) return true;
      const zotero = route === "POST import/zotero";
      s.startJob("library import", async (say) => {
        const report = await withLib((lib) => (zotero ? importZotero(lib, { say }) : importReadingList(lib, join(s.workspace, "literature"), { say })));
        last = { kind: "import", at: new Date().toISOString(), report };
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST fetch") {
      if (busy()) return true;
      const b = await json<{ ids?: number[]; all?: boolean; force?: boolean }>();
      s.startJob("fetch open full text", async (say) => {
        const results = await withLib((lib) => {
          // "All" means every work that has no readable text yet and at least one identifier to look up.
          const ids = b.all ? lib.listWorks({ hasText: false }).filter((w) => w.pmcid || w.doi || w.arxiv).map((w) => w.id) : (b.ids ?? []).map(id);
          if (!ids.length) throw new Error(b.all ? "Every work with an identifier already has full text." : "Choose a work first.");
          say("Looking for free full text: only identifiers are sent (a PMC id, a DOI, an arXiv id), and your Unpaywall email to Unpaywall.");
          return fetchOpenFullTexts(lib, ids, { say, force: b.force });
        });
        last = { kind: "fetch", at: new Date().toISOString(), fetched: results };
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    return false;
  };
};

export default libraryRoutes;

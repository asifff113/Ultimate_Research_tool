// Filling the library from other places: BibTeX, RIS and CSL-JSON files (Zotero, Mendeley, EndNote, JabRef
// and Google Scholar all write one of them), Zotero's local API, and the reading list of the search tool.
// Every import returns counts, and importing the same thing twice changes nothing.

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logEvent } from "./db.ts";
import { isOpenLicense } from "./model.ts";
import type { Library } from "./index.ts";
import { kindOf } from "./fulltext.ts";
import { type FileRef, type ParsedRecord, parseBibtex, parseCslJson, parseRis, sniffFormat } from "./parse.ts";
import { type ZoteroOptions, type ZoteroRecord, readZotero, zoteroFilePath, zoteroStatus } from "./zotero.ts";
import { readReadingList } from "../literature.ts";

export interface LibraryImportOptions {
  /** Where relative file paths in the export start (default: the export file's folder). */
  baseDir?: string;
  /** Attach the files an export points to (default true). */
  attachFiles?: boolean;
  /** Read the attached files' text (default true). Turn off for a quick import and read them later. */
  parse?: boolean;
  /** Tags to put on everything imported. */
  tags?: string[];
  /** A collection path to put everything imported in. */
  collection?: string;
  /** Called with a short line as the import goes. */
  say?: (s: string) => void;
}

export interface LibraryImportReport {
  format: string;
  /** Records in the source. */
  found: number;
  /** New works. */
  added: number;
  /** Records that matched a work already in the library (whether or not they told it anything new). */
  merged: number;
  /** Records that matched a work removed earlier, which is back in the library. */
  restored: number;
  /** Records that could not be used (no title). */
  skipped: number;
  filesAttached: number;
  /** Files the export names that are not on this computer. */
  filesMissing: number;
  /** Web links and file types the library cannot read. */
  filesSkipped: number;
  /** Files kept whose text could not be read (for example scanned PDFs). */
  filesUnreadable: number;
  /** Things worth telling the user. */
  notes: string[];
  /** The works touched, in the order they appeared. */
  ids: number[];
}

const emptyReport = (format: string): LibraryImportReport => ({ format, found: 0, added: 0, merged: 0, restored: 0, skipped: 0, filesAttached: 0, filesMissing: 0, filesSkipped: 0, filesUnreadable: 0, notes: [], ids: [] });

/** Where a file reference points on this computer, if anywhere. */
export function resolveFileRef(ref: FileRef, baseDir?: string): { path: string } | { skipped: "link" | "type" } | { missing: string } {
  let p = ref.path.trim();
  if (/^https?:/i.test(p)) return { skipped: "link" };
  if (/^file:/i.test(p)) {
    try {
      p = fileURLToPath(p);
    } catch {
      return { missing: ref.path };
    }
  }
  if (!kindOf(p)) return { skipped: "type" };
  const candidates = isAbsolute(p) ? [p] : [baseDir ? join(baseDir, p) : p, ...(baseDir ? [join(baseDir, basename(p))] : [])];
  const found = candidates.find((c) => existsSync(c));
  return found ? { path: found } : { missing: ref.path };
}

type Pending = Pick<ParsedRecord, "work" | "tags" | "notes" | "problem"> & { collections?: string[]; files: (() => Promise<string | null | "link" | "type">)[] };

/** The shared part of every import: store the works, then their tags, collections, notes and files. */
async function store(lib: Library, format: string, source: string, records: Pending[], opts: LibraryImportOptions): Promise<LibraryImportReport> {
  const report = emptyReport(format);
  report.found = records.length;
  const say = opts.say ?? (() => {});
  const tagsAll = (opts.tags ?? []).filter(Boolean);
  const missing: string[] = [];
  let n = 0;
  for (const r of records) {
    n++;
    if (r.problem || !r.work.title?.trim()) {
      report.skipped++;
      report.notes.push(`Skipped ${r.problem ?? "a record without a title"}.`);
      continue;
    }
    const res = lib.addWork(r.work, { source });
    report.ids.push(res.id);
    if (res.status === "added") report.added++;
    else if (res.status === "restored") report.restored++;
    else report.merged++;
    for (const t of [...r.tags, ...tagsAll]) lib.addTag(res.id, t);
    for (const c of [...(r.collections ?? []), ...(opts.collection ? [opts.collection] : [])]) lib.addToCollection(res.id, c);
    const have = new Set(lib.listNotes(res.id).map((x) => x.text));
    for (const note of r.notes) if (note.trim() && !have.has(note.trim())) lib.addNote(res.id, note);
    if (opts.attachFiles !== false) {
      for (const find of r.files) {
        const found = await find();
        if (found === "link" || found === "type") report.filesSkipped++;
        else if (found === null) report.filesMissing++;
        else {
          try {
            // A licence on the record goes to its files only when it is an open one; "© Publisher" says nothing about reuse.
            const open = isOpenLicense(res.work.license);
            const f = await lib.attachFile(res.id, found, { parse: opts.parse, source, ...(open ? { license: res.work.license, licenseUrl: res.work.licenseUrl } : {}) });
            if (f.status === "attached") report.filesAttached++;
            if (f.status === "attached" && f.parseError) report.filesUnreadable++;
          } catch (e) {
            report.filesMissing++;
            missing.push(`${basename(found)}: ${(e as Error).message}`);
          }
        }
      }
    }
    if (n % 25 === 0) say(`Imported ${n} of ${records.length}`);
  }
  if (report.filesMissing) report.notes.push(`${report.filesMissing} file(s) named in the ${format} were not found on this computer${missing.length ? ` (${missing.slice(0, 3).join("; ")})` : ""}.`);
  if (report.filesUnreadable) report.notes.push(`${report.filesUnreadable} file(s) were kept but their text could not be read (a scanned PDF has pictures of pages, not text).`);
  logEvent(lib.db, "import", { format, source, found: report.found, added: report.added, merged: report.merged, restored: report.restored, skipped: report.skipped, filesAttached: report.filesAttached });
  return report;
}

const fromParsed = (r: ParsedRecord, baseDir?: string): Pending => ({ ...r, files: r.files.map((f) => async () => {
  const hit = resolveFileRef(f, baseDir);
  return "path" in hit ? hit.path : "skipped" in hit ? hit.skipped : null;
}) });

export const importBibtex = (lib: Library, text: string, opts: LibraryImportOptions = {}) => store(lib, "BibTeX", "bibtex", parseBibtex(text).map((r) => fromParsed(r, opts.baseDir)), opts);
export const importRis = (lib: Library, text: string, opts: LibraryImportOptions = {}) => store(lib, "RIS", "ris", parseRis(text).map((r) => fromParsed(r, opts.baseDir)), opts);
export const importCslJson = (lib: Library, text: string, opts: LibraryImportOptions = {}) => store(lib, "CSL-JSON", "csl-json", parseCslJson(text).map((r) => fromParsed(r, opts.baseDir)), opts);

/** Imports a .bib, .ris or CSL-JSON file, recognised by what is inside it. */
export async function importFile(lib: Library, path: string, opts: LibraryImportOptions = {}): Promise<LibraryImportReport> {
  if (!existsSync(path)) throw new Error(`${path} does not exist.`);
  const text = readFileSync(path, "utf8");
  const format = sniffFormat(text, path);
  if (!format) throw new Error("Could not tell what kind of file that is. The library reads BibTeX (.bib), RIS (.ris) and CSL-JSON (.json).");
  const withBase = { baseDir: dirname(path), ...opts };
  return format === "bibtex" ? importBibtex(lib, text, withBase) : format === "ris" ? importRis(lib, text, withBase) : importCslJson(lib, text, withBase);
}

export interface ZoteroImportReport extends LibraryImportReport {
  /** False when Zotero is not running or does not allow other programs; nothing was imported then. */
  available: boolean;
}

/** Reads the user's Zotero library through its local API. When Zotero is not there, says so and does nothing. */
export async function importZotero(lib: Library, opts: LibraryImportOptions & ZoteroOptions = {}): Promise<ZoteroImportReport> {
  const status = await zoteroStatus(opts);
  if (!status.available) return { ...emptyReport("Zotero"), available: false, notes: [status.reason] };
  opts.say?.("Reading Zotero");
  const zotero = await readZotero(opts);
  const pending = zotero.records.map((r: ZoteroRecord): Pending => ({
    work: r.work,
    tags: r.tags,
    notes: r.notes,
    collections: r.collections.map((k) => zotero.collections.get(k)).filter((p): p is string => !!p),
    files: r.attachments.map((a) => async () => {
      if (a.linkMode === "linked_url") return "link";
      const kind = kindOf(a.filename) ?? (a.contentType === "application/pdf" ? "pdf" : a.contentType === "text/html" ? "html" : a.contentType === "text/plain" ? "txt" : null);
      if (!kind) return "type";
      return zoteroFilePath(a.key, opts);
    }),
  }));
  return { ...(await store(lib, "Zotero", "zotero", pending, opts)), available: true };
}

/** Puts the works of a reading-list.json (from the literature tool) in the library, tagged "reading list". */
export async function importReadingList(lib: Library, folder: string, opts: LibraryImportOptions = {}): Promise<LibraryImportReport> {
  const list = readReadingList(folder);
  const records: Pending[] = list.items.map((item) => ({
    work: { ...item.work, sources: [...item.work.sources] },
    tags: ["reading list", ...(item.read ? ["read"] : [])],
    notes: item.note.trim() ? [item.note.trim()] : [],
    files: [],
  }));
  return store(lib, "reading list", "reading-list", records, opts);
}

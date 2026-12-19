// The library: one place per workspace for works, their files and full text, and what the user decided about
// them. Every tool that works on "my papers" (ask the library, extraction matrix, screening, citation check)
// reads and writes it through this class. Nothing here touches the network.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { findQuote, type Passage, type ReadableDocument } from "../reader.ts";
import { all, get, libraryPaths, logEvent, openDb, run, transaction } from "./db.ts";
import { type FileKind, kindOf, parseFile } from "./fulltext.ts";
import { type EmbedOptions, type ChunkHit, type ChunkSearchOptions, embedChunks, getChunk, indexFile, queryVector, rebuildSearchIndex, searchChunks } from "./search.ts";
import type { Embedder } from "../grounding/embed.ts";
import { IDENTIFIERS, type LibraryWork, type Provenance, cleanLicense, isOpenLicense, type WorkFields, type WorkInput, fold, makeCitekey, mergeFields, normalizeWork, sameByTitle, searchText, toWork } from "./model.ts";

export * from "./model.ts";
export { MIGRATIONS, libraryPaths, migrate, schemaVersion, type Migration } from "./db.ts";
export { kindOf, markupToText, parseFile, type FileKind } from "./fulltext.ts";
export * from "./parse.ts";
export * from "./export.ts";
export * from "./import.ts";
export * from "./zotero.ts";
export type { EmbedOptions, ChunkHit, ChunkSearchOptions } from "./search.ts";
export { ftsQuery } from "./search.ts";

export type DecisionValue = "include" | "exclude" | "maybe";
export const DECISIONS: DecisionValue[] = ["include", "exclude", "maybe"];

export interface AddResult {
  id: number;
  /** restored: it matched a removed work, which is back in the library (and learned what was new). added: new work. merged: it matched a work and taught it something. unchanged: it matched and had nothing new. */
  status: "added" | "merged" | "unchanged" | "restored";
  work: LibraryWork;
  /** Fields the match gained. */
  changed: string[];
}

export interface LibraryFile extends Provenance {
  id: number;
  workId: number;
  /** Relative to library/files/. */
  path: string;
  /** The name the file had when it was added. */
  name: string;
  kind: FileKind;
  sha256: string;
  bytes: number;
  /** The last page that has text (0 for files without pages). */
  pages: number;
  parsed: boolean;
  parseError: string;
  added: string;
}

export interface FileResult {
  fileId: number;
  workId: number;
  status: "attached" | "already attached";
  paragraphs: number;
  /** Why no text was read (a scanned PDF, an unsupported layout); the file is kept anyway. */
  parseError: string;
}

export interface Note {
  id: number;
  workId: number;
  text: string;
  created: string;
}

export interface Collection {
  id: number;
  name: string;
  parentId: number | null;
  /** "Parent/Child" */
  path: string;
  works: number;
}

export interface Decision {
  id: number;
  workId: number;
  stage: string;
  /** "owner", "provider:model", a person's name … */
  reviewer: string;
  decision: DecisionValue;
  reason: string;
  quote: string;
  page: number;
  /** true: the quote is in the work's text or abstract. false: it is not. null: no quote was given. */
  grounded: boolean | null;
  created: string;
}

export interface DecisionInput {
  workId: number;
  stage: string;
  reviewer: string;
  decision: DecisionValue;
  reason?: string;
  quote?: string;
}

export interface TextHit {
  workId: number;
  fileId: number;
  /** "P7": the passage id the paper reader would give it. */
  passage: string;
  section: string;
  page: number;
  text: string;
  /** The licence recorded for the file this paragraph came from; "" when none. */
  license: string;
  licenseUrl: string;
  source: string;
}

/** What was recorded about a file or record when it came in. */
export type ProvenanceInput = Partial<Pick<Provenance, "source" | "fetchedAt" | "license" | "licenseUrl">>;

/** true: a licence of any kind is recorded. "open": a Creative Commons or public-domain licence is recorded. */
export type LicenseFilter = boolean | "open";

/** SQL for "this row's licence", on a table whose licence column is `col`. */
const licenseSql = (col: string, want: LicenseFilter) => (want === "open" ? `(${col} GLOB 'CC0*' OR ${col} GLOB 'CC-BY*' OR ${col} = 'public-domain')` : want ? `${col} IS NOT NULL` : `${col} IS NULL`);

export interface LibraryEvent {
  id: number;
  time: string;
  action: string;
  workId: number | null;
  detail: string;
}

export interface WorkFilter {
  ids?: number[];
  /** Words that must all appear in the title, authors, venue, abstract or year (accents and case ignored). */
  text?: string;
  /** A collection id or its path ("Reviews/Sleep"); its sub-collections count. */
  collection?: number | string;
  tag?: string;
  year?: number;
  yearFrom?: number;
  yearTo?: number;
  hasFile?: boolean;
  /** Only works whose full text has been read. */
  hasText?: boolean;
  /** Only works with a stored text that has a recorded licence (true), an open one ("open"), or none (false). */
  licensedText?: LicenseFilter;
  retracted?: boolean;
  /** Removed works are hidden ("exclude", the default); "include" lists them with the rest; "only" lists just them. */
  removed?: "exclude" | "include" | "only";
  /** The latest decision (per reviewer) at a stage; "none" means nobody has decided yet. */
  decision?: { stage: string; is: DecisionValue | "none"; reviewer?: string };
  sort?: "added" | "updated" | "title" | "year" | "citations";
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface LibraryStats {
  /** Works in the library, not counting removed ones. */
  works: number;
  /** Removed works, still kept with their decisions. */
  removed: number;
  files: number;
  filesParsed: number;
  paragraphs: number;
  tags: number;
  collections: number;
  notes: number;
  decisions: number;
}

interface WorkRow {
  id: number;
  citekey: string;
  doi: string;
  arxiv: string;
  pmid: string;
  pmcid: string;
  s2: string;
  title: string;
  authors: string;
  year: number | null;
  venue: string;
  abstract: string;
  type: string;
  retracted: number;
  url: string;
  oa_url: string;
  citations: number;
  extra: string;
  json: string;
  added: string;
  updated: string;
  removed_at: string | null;
  removed_reason: string;
  source: string | null;
  fetched_at: string | null;
  license: string | null;
  license_url: string | null;
}

const parseJson = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

function workOf(r: WorkRow): LibraryWork {
  const json = parseJson<Record<string, unknown>>(r.json, {});
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return {
    id: r.id,
    citekey: r.citekey,
    title: r.title,
    authors: parseJson<string[]>(r.authors, []),
    year: r.year == null ? "" : String(r.year),
    venue: r.venue,
    doi: r.doi,
    arxiv: r.arxiv,
    pmid: r.pmid,
    pmcid: r.pmcid,
    s2: r.s2,
    url: r.url,
    abstract: r.abstract,
    type: r.type,
    citations: r.citations,
    topic: typeof json.topic === "string" ? json.topic : "",
    retracted: !!r.retracted,
    openAccess: r.oa_url,
    sources: list(json.sources),
    foundBy: list(json.foundBy),
    fieldsOfStudy: list(json.fieldsOfStudy),
    extra: parseJson<Record<string, string>>(r.extra, {}),
    added: r.added,
    updated: r.updated,
    removed: r.removed_at ?? "",
    removedReason: r.removed_reason,
    source: r.source ?? "",
    fetchedAt: r.fetched_at ?? "",
    license: r.license ?? "",
    licenseUrl: r.license_url ?? "",
  };
}

const now = () => new Date().toISOString();
/** Empty text is stored as NULL: "not recorded". */
const orNull = (s: string) => (s ? s : null);

interface PreparedFile {
  name: string;
  kind: FileKind;
  sha256: string;
  bytes: number;
  /** Where the copy lives (absolute) and relative to library/files/. */
  stored: string;
  relative: string;
  doc: ReadableDocument | null;
  error: string;
  prov: Provenance;
}

export class Library {
  readonly db: DatabaseSync;
  readonly dir: string;
  readonly filesDir: string;
  readonly workspace: string;

  constructor(workspace: string) {
    this.workspace = workspace;
    const p = libraryPaths(workspace);
    this.dir = p.dir;
    this.filesDir = p.files;
    this.db = openDb(p.db);
  }

  close() {
    this.db.close();
  }

  // ---------- works ----------

  getWork(id: number): LibraryWork | undefined {
    const row = get<WorkRow>(this.db, "SELECT * FROM works WHERE id = ?", id);
    return row && workOf(row);
  }

  private mustGet(id: number): LibraryWork {
    const w = this.getWork(id);
    if (!w) throw new Error(`No work number ${id} in the library.`);
    return w;
  }

  /** The work with this identifier ({ doi }, { arxiv }, { pmid }, { pmcid }, { s2 }, { citekey }) or exact title. */
  findWork(by: Partial<Record<"doi" | "arxiv" | "pmid" | "pmcid" | "s2" | "citekey" | "title", string>>, opts: { includeRemoved?: boolean } = {}): LibraryWork | undefined {
    const live = opts.includeRemoved ? "" : " AND removed_at IS NULL";
    const f = normalizeWork({ title: by.title, doi: by.doi, arxiv: by.arxiv, pmid: by.pmid, pmcid: by.pmcid, s2: by.s2 });
    for (const k of IDENTIFIERS) {
      if (!f[k]) continue;
      const row = get<WorkRow>(this.db, `SELECT * FROM works WHERE ${k} = ?${live}`, f[k]);
      if (row) return workOf(row);
    }
    if (by.citekey) {
      const row = get<WorkRow>(this.db, `SELECT * FROM works WHERE citekey = ?${live}`, by.citekey);
      if (row) return workOf(row);
    }
    if (f.title) {
      const row = get<WorkRow>(this.db, `SELECT * FROM works WHERE title_key = ?${live} ORDER BY id LIMIT 1`, fold(f.title));
      if (row) return workOf(row);
    }
    return undefined;
  }

  /** The work a record is the same as: by DOI, arXiv, PubMed, PMC or Semantic Scholar id, then by title and year. */
  private findTwin(f: WorkFields): number | undefined {
    for (const k of IDENTIFIERS) {
      if (!f[k]) continue;
      const row = get<{ id: number }>(this.db, `SELECT id FROM works WHERE ${k} = ?`, f[k]);
      if (row) return row.id;
    }
    if (!f.title) return undefined;
    const y = Number(f.year) || 0;
    // Candidates: works of nearby years that share a long word of the title. A twin (90% of the same words)
    // misses at most a tenth of them, so one more than that many of the longest words always catches it.
    const titleWords = new Set(fold(f.title).split(" ").filter(Boolean));
    const words = [...titleWords].filter((w) => w.length >= 3).sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
    const probe = words.slice(0, Math.floor(titleWords.size * 0.1) + 1);
    const where = [probe.length ? `(${probe.map(() => "title_key LIKE ?").join(" OR ")})` : "1", y ? "(year IS NULL OR year BETWEEN ? AND ?)" : "1"].join(" AND ");
    const rows = all<Pick<WorkRow, "id" | "title" | "authors" | "year" | "doi">>(this.db, `SELECT id, title, authors, year, doi FROM works WHERE ${where} ORDER BY id`, ...probe.map((w) => `%${w}%`), ...(y ? [y - 2, y + 2] : []));
    for (const r of rows) {
      if (sameByTitle({ title: r.title, authors: parseJson<string[]>(r.authors, []), year: r.year == null ? "" : String(r.year), doi: r.doi }, f)) return r.id;
    }
    return undefined;
  }

  private takenKey = (key: string) => !!get(this.db, "SELECT 1 AS x FROM works WHERE citekey = ?", key);

  private writeRow(id: number | null, f: WorkFields): number {
    const t = now();
    const json = JSON.stringify(toWork(f));
    const cols: Record<string, string | number | null> = {
      citekey: f.citekey,
      doi: f.doi,
      arxiv: f.arxiv,
      pmid: f.pmid,
      pmcid: f.pmcid,
      s2: f.s2,
      title: f.title,
      title_key: fold(f.title),
      authors: JSON.stringify(f.authors),
      year: f.year ? Number(f.year) : null,
      venue: f.venue,
      abstract: f.abstract,
      type: f.type,
      retracted: f.retracted ? 1 : 0,
      url: f.url,
      oa_url: f.openAccess,
      citations: f.citations,
      extra: JSON.stringify(f.extra),
      json,
      search: searchText(f),
      source: orNull(f.source),
      fetched_at: orNull(f.fetchedAt),
      license: orNull(f.license),
      license_url: orNull(f.licenseUrl),
    };
    const names = Object.keys(cols);
    const values = Object.values(cols);
    if (id === null) {
      const r = run(this.db, `INSERT INTO works (${names.join(", ")}, added, updated) VALUES (${names.map(() => "?").join(", ")}, ?, ?)`, ...values, t, t);
      return Number(r.lastInsertRowid);
    }
    run(this.db, `UPDATE works SET ${names.map((n) => `${n} = ?`).join(", ")}, updated = ? WHERE id = ?`, ...values, t, id);
    return id;
  }

  /** Is this identifier already used by a different work? */
  private idTaken(key: (typeof IDENTIFIERS)[number], value: string, except: number) {
    return !!get(this.db, `SELECT 1 AS x FROM works WHERE ${key} = ? AND id <> ?`, value, except);
  }

  /** Adds a work, or teaches the work it matches. `source` is noted on the record ("bibtex", "zotero" …). */
  addWork(input: WorkInput, opts: { source?: string } = {}): AddResult {
    const f = normalizeWork({ ...input, sources: [...(input.sources ?? []), ...(opts.source ? [opts.source] : [])], source: input.source || opts.source, fetchedAt: input.fetchedAt || (opts.source || input.source ? now() : "") });
    if (!f.title) throw new Error("A work needs a title.");
    return transaction(this.db, () => {
      const twin = this.findTwin(f);
      if (twin === undefined) {
        const fields = { ...f, citekey: f.citekey && !this.takenKey(f.citekey) ? f.citekey : makeCitekey(f, this.takenKey) };
        const id = this.writeRow(null, fields);
        logEvent(this.db, "add work", { title: f.title, source: opts.source ?? "" }, id);
        return { id, status: "added" as const, work: this.mustGet(id), changed: [] };
      }
      const current = this.mustGet(twin);
      const restored = !!current.removed;
      const { merged, changed } = mergeFields(current, f);
      // A match by title can bring an identifier that already belongs to another work: leave that one out.
      for (const k of IDENTIFIERS) {
        if (merged[k] !== current[k] && this.idTaken(k, merged[k], twin)) {
          merged[k] = current[k];
          changed.splice(changed.indexOf(k), 1);
        }
      }
      if (merged.citekey && merged.citekey !== current.citekey && this.takenKey(merged.citekey)) merged.citekey = current.citekey;
      if (restored) {
        run(this.db, "UPDATE works SET removed_at = NULL, removed_reason = '' WHERE id = ?", twin);
        logEvent(this.db, "restore work", { title: current.title, removedAt: current.removed, source: opts.source ?? "" }, twin);
      }
      if (!changed.length) return { id: twin, status: restored ? ("restored" as const) : ("unchanged" as const), work: restored ? this.mustGet(twin) : current, changed };
      this.writeRow(twin, merged);
      logEvent(this.db, "merge work", { title: current.title, changed, source: opts.source ?? "" }, twin);
      return { id: twin, status: restored ? ("restored" as const) : ("merged" as const), work: this.mustGet(twin), changed };
    });
  }

  /** The user's own edit: what is given replaces what was there. */
  updateWork(id: number, patch: WorkInput): LibraryWork {
    const cur = this.mustGet(id);
    return transaction(this.db, () => {
      const next = normalizeWork({ ...cur, ...patch, extra: patch.extra ?? cur.extra, citekey: patch.citekey ?? cur.citekey });
      if (!next.title) throw new Error("A work needs a title.");
      for (const k of IDENTIFIERS) if (next[k] && this.idTaken(k, next[k], id)) throw new Error(`Another work in the library already has the ${k === "doi" ? "DOI" : k} ${next[k]}.`);
      if (next.citekey && next.citekey !== cur.citekey && this.takenKey(next.citekey)) throw new Error(`The key ${next.citekey} is used by another work.`);
      if (!next.citekey) next.citekey = makeCitekey(next, this.takenKey);
      this.writeRow(id, next);
      logEvent(this.db, "edit work", { title: next.title, fields: Object.keys(patch) }, id);
      return this.mustGet(id);
    });
  }

  /**
   * Removes a work from the library: it is hidden from lists, searches and exports, but nothing is deleted. Its
   * files, text, notes, tags, decisions and history stay, because a review must still report what it excluded
   * and why. Adding the same work again (or `restoreWork`) brings it back.
   */
  removeWork(id: number, reason = ""): void {
    const w = this.mustGet(id);
    if (w.removed) return;
    transaction(this.db, () => {
      run(this.db, "UPDATE works SET removed_at = ?, removed_reason = ? WHERE id = ?", now(), reason.trim(), id);
      logEvent(this.db, "remove work", { title: w.title, doi: w.doi, reason: reason.trim() }, id);
    });
  }

  /** Brings a removed work back, with everything that was kept for it. */
  restoreWork(id: number): LibraryWork {
    const w = this.mustGet(id);
    if (!w.removed) return w;
    transaction(this.db, () => {
      run(this.db, "UPDATE works SET removed_at = NULL, removed_reason = '' WHERE id = ?", id);
      logEvent(this.db, "restore work", { title: w.title, removedAt: w.removed }, id);
    });
    return this.mustGet(id);
  }

  listWorks(filter: WorkFilter = {}): LibraryWork[] {
    const { where, params } = this.whereOf(filter);
    const sort = { added: "w.added", updated: "w.updated", title: "w.title COLLATE NOCASE", year: "w.year", citations: "w.citations" }[filter.sort ?? "added"];
    const dir = filter.order === "asc" ? "ASC" : filter.order === "desc" ? "DESC" : filter.sort === "title" ? "ASC" : "DESC";
    const limit = filter.limit === undefined ? "" : ` LIMIT ${Math.max(0, Math.trunc(filter.limit))} OFFSET ${Math.max(0, Math.trunc(filter.offset ?? 0))}`;
    return all<WorkRow>(this.db, `SELECT w.* FROM works w ${where} ORDER BY ${sort} ${dir}, w.id ${dir}${limit}`, ...params).map(workOf);
  }

  countWorks(filter: WorkFilter = {}): number {
    const { where, params } = this.whereOf(filter);
    return get<{ n: number }>(this.db, `SELECT COUNT(*) AS n FROM works w ${where}`, ...params)!.n;
  }

  private whereOf(f: WorkFilter): { where: string; params: (string | number)[] } {
    const sql: string[] = [];
    const params: (string | number)[] = [];
    if (f.removed !== "include") sql.push(f.removed === "only" ? "w.removed_at IS NOT NULL" : "w.removed_at IS NULL");
    if (f.ids) sql.push(f.ids.length ? `w.id IN (${f.ids.map(() => "?").join(",")})` : "0"), params.push(...f.ids);
    for (const term of fold(f.text ?? "").split(" ").filter(Boolean)) sql.push("w.search LIKE ?"), params.push(`%${term}%`);
    if (f.collection !== undefined) {
      const ids = this.collectionTree(f.collection);
      sql.push(ids.length ? `EXISTS (SELECT 1 FROM work_collections wc WHERE wc.work_id = w.id AND wc.collection_id IN (${ids.map(() => "?").join(",")}))` : "0");
      params.push(...ids);
    }
    if (f.tag !== undefined) sql.push("EXISTS (SELECT 1 FROM work_tags wt JOIN tags t ON t.id = wt.tag_id WHERE wt.work_id = w.id AND t.name = ?)"), params.push(f.tag);
    if (f.year !== undefined) sql.push("w.year = ?"), params.push(f.year);
    if (f.yearFrom !== undefined) sql.push("w.year >= ?"), params.push(f.yearFrom);
    if (f.yearTo !== undefined) sql.push("w.year <= ?"), params.push(f.yearTo);
    if (f.hasFile !== undefined) sql.push(`${f.hasFile ? "" : "NOT "}EXISTS (SELECT 1 FROM files fl WHERE fl.work_id = w.id)`);
    if (f.hasText !== undefined) sql.push(`${f.hasText ? "" : "NOT "}EXISTS (SELECT 1 FROM files fl WHERE fl.work_id = w.id AND fl.parsed = 1)`);
    if (f.licensedText !== undefined) sql.push(`${f.licensedText ? "" : "NOT "}EXISTS (SELECT 1 FROM texts tx WHERE tx.work_id = w.id AND ${licenseSql("tx.license", f.licensedText === "open" ? "open" : true)})`);
    if (f.retracted !== undefined) sql.push("w.retracted = ?"), params.push(f.retracted ? 1 : 0);
    if (f.decision) {
      // The latest row of each reviewer counts: a changed mind replaces the earlier decision.
      const latest = `d.id = (SELECT MAX(d2.id) FROM decisions d2 WHERE d2.work_id = d.work_id AND d2.stage = d.stage AND d2.reviewer = d.reviewer)`;
      const reviewer = f.decision.reviewer === undefined ? "" : " AND d.reviewer = ?";
      const rp = f.decision.reviewer === undefined ? [] : [f.decision.reviewer];
      if (f.decision.is === "none") sql.push(`NOT EXISTS (SELECT 1 FROM decisions d WHERE d.work_id = w.id AND d.stage = ?${reviewer})`), params.push(f.decision.stage, ...rp);
      else sql.push(`EXISTS (SELECT 1 FROM decisions d WHERE d.work_id = w.id AND d.stage = ? AND d.decision = ?${reviewer} AND ${latest})`), params.push(f.decision.stage, f.decision.is, ...rp);
    }
    return { where: sql.length ? `WHERE ${sql.join(" AND ")}` : "", params };
  }

  // ---------- tags ----------

  addTag(workId: number, name: string): void {
    const tag = name.replace(/\s+/g, " ").trim();
    if (!tag) throw new Error("A tag needs a name.");
    this.mustGet(workId);
    transaction(this.db, () => {
      run(this.db, "INSERT OR IGNORE INTO tags (name) VALUES (?)", tag);
      const t = get<{ id: number }>(this.db, "SELECT id FROM tags WHERE name = ?", tag)!;
      const r = run(this.db, "INSERT OR IGNORE INTO work_tags (work_id, tag_id, added) VALUES (?, ?, ?)", workId, t.id, now());
      if (r.changes) logEvent(this.db, "tag", { tag }, workId);
    });
  }

  removeTag(workId: number, name: string): void {
    const r = run(this.db, "DELETE FROM work_tags WHERE work_id = ? AND tag_id IN (SELECT id FROM tags WHERE name = ?)", workId, name.trim());
    if (r.changes) logEvent(this.db, "untag", { tag: name.trim() }, workId);
  }

  tagsOf(workId: number): string[] {
    return all<{ name: string }>(this.db, "SELECT t.name FROM work_tags wt JOIN tags t ON t.id = wt.tag_id WHERE wt.work_id = ? ORDER BY t.name COLLATE NOCASE", workId).map((r) => r.name);
  }

  listTags(): { name: string; works: number }[] {
    return all<{ name: string; works: number }>(this.db, "SELECT t.name, COUNT(w.id) AS works FROM tags t LEFT JOIN work_tags wt ON wt.tag_id = t.id LEFT JOIN works w ON w.id = wt.work_id AND w.removed_at IS NULL GROUP BY t.id ORDER BY t.name COLLATE NOCASE");
  }

  // ---------- collections ----------

  /** The collection with this path ("Reviews/Sleep"), made (with its parents) when it does not exist. */
  ensureCollection(path: string): number {
    const names = path.split("/").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!names.length) throw new Error("A collection needs a name.");
    return transaction(this.db, () => {
      let parent: number | null = null;
      for (const name of names) {
        const row: { id: number } | undefined = get<{ id: number }>(this.db, "SELECT id FROM collections WHERE IFNULL(parent_id, 0) = ? AND name = ?", parent ?? 0, name);
        if (row) parent = row.id;
        else {
          parent = Number(run(this.db, "INSERT INTO collections (name, parent_id, created) VALUES (?, ?, ?)", name, parent, now()).lastInsertRowid);
          logEvent(this.db, "new collection", { name, path: names.join("/") });
        }
      }
      return parent!;
    });
  }

  listCollections(): Collection[] {
    const rows = all<{ id: number; name: string; parent_id: number | null; works: number }>(this.db, "SELECT c.id, c.name, c.parent_id, (SELECT COUNT(*) FROM work_collections wc JOIN works w ON w.id = wc.work_id WHERE wc.collection_id = c.id AND w.removed_at IS NULL) AS works FROM collections c ORDER BY c.name COLLATE NOCASE");
    const byId = new Map(rows.map((r) => [r.id, r]));
    const pathOf = (r: { name: string; parent_id: number | null }): string => (r.parent_id && byId.has(r.parent_id) ? `${pathOf(byId.get(r.parent_id)!)}/${r.name}` : r.name);
    return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parent_id, path: pathOf(r), works: r.works })).sort((a, b) => a.path.localeCompare(b.path));
  }

  /** A collection (by id or path) and everything under it. Empty when it does not exist. */
  private collectionTree(which: number | string): number[] {
    const list = this.listCollections();
    const root = typeof which === "number" ? list.find((c) => c.id === which) : list.find((c) => c.path.toLowerCase() === which.trim().toLowerCase());
    if (!root) return [];
    const out = [root.id];
    for (let i = 0; i < out.length; i++) for (const c of list) if (c.parentId === out[i] && !out.includes(c.id)) out.push(c.id);
    return out;
  }

  private collectionId(which: number | string): number {
    const id = typeof which === "number" ? which : this.listCollections().find((c) => c.path.toLowerCase() === which.trim().toLowerCase())?.id;
    if (id === undefined || !get(this.db, "SELECT 1 AS x FROM collections WHERE id = ?", id)) throw new Error(`No collection "${which}".`);
    return id;
  }

  addToCollection(workId: number, collection: number | string): void {
    this.mustGet(workId);
    const id = typeof collection === "string" && !this.listCollections().some((c) => c.path.toLowerCase() === collection.trim().toLowerCase()) ? this.ensureCollection(collection) : this.collectionId(collection);
    const r = run(this.db, "INSERT OR IGNORE INTO work_collections (work_id, collection_id, added) VALUES (?, ?, ?)", workId, id, now());
    if (r.changes) logEvent(this.db, "add to collection", { collection: id }, workId);
  }

  removeFromCollection(workId: number, collection: number | string): void {
    const r = run(this.db, "DELETE FROM work_collections WHERE work_id = ? AND collection_id = ?", workId, this.collectionId(collection));
    if (r.changes) logEvent(this.db, "remove from collection", { collection }, workId);
  }

  /** Deletes the collection and its sub-collections; the works stay in the library. */
  deleteCollection(collection: number | string): void {
    const id = this.collectionId(collection);
    run(this.db, "DELETE FROM collections WHERE id = ?", id);
    logEvent(this.db, "delete collection", { collection: id });
  }

  collectionsOf(workId: number): Collection[] {
    const ids = new Set(all<{ collection_id: number }>(this.db, "SELECT collection_id FROM work_collections WHERE work_id = ?", workId).map((r) => r.collection_id));
    return this.listCollections().filter((c) => ids.has(c.id));
  }

  // ---------- notes ----------

  addNote(workId: number, text: string): number {
    const body = text.trim();
    if (!body) throw new Error("A note needs some text.");
    this.mustGet(workId);
    return transaction(this.db, () => {
      const id = Number(run(this.db, "INSERT INTO notes (work_id, text, created) VALUES (?, ?, ?)", workId, body, now()).lastInsertRowid);
      logEvent(this.db, "note", { note: id }, workId);
      return id;
    });
  }

  listNotes(workId: number): Note[] {
    return all<{ id: number; work_id: number; text: string; created: string }>(this.db, "SELECT * FROM notes WHERE work_id = ? ORDER BY id", workId).map((r) => ({ id: r.id, workId: r.work_id, text: r.text, created: r.created }));
  }

  removeNote(id: number): void {
    const row = get<{ work_id: number }>(this.db, "SELECT work_id FROM notes WHERE id = ?", id);
    if (!row) return;
    run(this.db, "DELETE FROM notes WHERE id = ?", id);
    logEvent(this.db, "remove note", { note: id }, row.work_id);
  }

  // ---------- files and full text ----------

  listFiles(workId: number): LibraryFile[] {
    return all<Record<string, string | number | null>>(this.db, "SELECT * FROM files WHERE work_id = ? ORDER BY id", workId).map(fileOf);
  }

  getFile(id: number): LibraryFile | undefined {
    const r = get<Record<string, string | number | null>>(this.db, "SELECT * FROM files WHERE id = ?", id);
    return r && fileOf(r);
  }

  /** Where the stored copy is on disk. */
  filePath(file: LibraryFile | number): string {
    const f = typeof file === "number" ? this.getFile(file) : file;
    if (!f) throw new Error(`No file number ${file}.`);
    return join(this.filesDir, f.path);
  }

  /** Copies the file into the library (under its content hash, so it is kept once) and reads its text. */
  private async prepare(path: string, parse: boolean, prov: ProvenanceInput = {}): Promise<PreparedFile> {
    const name = basename(path);
    const kind = kindOf(name);
    if (!kind) throw new Error(`${name}: use a PDF, HTML, XML, Markdown, text or LaTeX file.`);
    if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`${path} is not a file.`);
    const data = readFileSync(path);
    const sha256 = createHash("sha256").update(data).digest("hex");
    const relative = `${sha256.slice(0, 2)}/${sha256}${extname(name).toLowerCase()}`;
    const stored = join(this.filesDir, relative);
    if (!existsSync(stored)) {
      mkdirSync(join(stored, ".."), { recursive: true });
      copyFileSync(path, stored);
    }
    let doc: ReadableDocument | null = null;
    let error = "";
    if (parse) {
      try {
        doc = await parseFile(stored, name, kind);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    const lic = cleanLicense(prov.license, prov.licenseUrl);
    return { name, kind, sha256, bytes: data.length, stored, relative, doc, error, prov: { source: prov.source ?? "", fetchedAt: prov.fetchedAt || now(), ...lic } };
  }

  private storeFile(workId: number, p: PreparedFile): FileResult {
    return transaction(this.db, () => {
      const existing = get<{ id: number }>(this.db, "SELECT id FROM files WHERE work_id = ? AND sha256 = ?", workId, p.sha256);
      if (existing) return { fileId: existing.id, workId, status: "already attached" as const, paragraphs: get<{ n: number }>(this.db, "SELECT COUNT(*) AS n FROM texts WHERE file_id = ?", existing.id)!.n, parseError: "" };
      const pages = p.doc ? Math.max(0, ...p.doc.passages.map((x) => x.page)) : 0;
      const fileId = Number(run(this.db, "INSERT INTO files (work_id, path, name, kind, sha256, bytes, pages, parsed, parse_error, added, source, fetched_at, license, license_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", workId, p.relative, p.name, p.kind, p.sha256, p.bytes, pages, p.doc ? 1 : 0, p.error, now(), orNull(p.prov.source), orNull(p.prov.fetchedAt), orNull(p.prov.license), orNull(p.prov.licenseUrl)).lastInsertRowid);
      if (p.doc) {
        this.writeTexts(workId, fileId, p.doc.passages, p.prov);
        indexFile(this.db, fileId);
      }
      logEvent(this.db, "attach file", { name: p.name, kind: p.kind, source: p.prov.source, license: p.prov.license, paragraphs: p.doc?.passages.length ?? 0, parseError: p.error }, workId);
      return { fileId, workId, status: "attached" as const, paragraphs: p.doc?.passages.length ?? 0, parseError: p.error };
    });
  }

  private writeTexts(workId: number, fileId: number, passages: Passage[], prov: Provenance) {
    const insert = this.db.prepare("INSERT INTO texts (work_id, file_id, section, page, para, text, norm, source, fetched_at, license, license_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
    passages.forEach((p, i) => insert.run(workId, fileId, p.section, p.page, i + 1, p.text, fold(p.text), orNull(prov.source), orNull(prov.fetchedAt), orNull(prov.license), orNull(prov.licenseUrl)));
  }

  /**
   * Attaches a PDF, HTML, XML, Markdown, text or LaTeX file to a work and reads its text. A file whose text
   * cannot be read (a scanned PDF) is still kept; `parseError` says why.
   */
  async attachFile(workId: number, path: string, opts: { parse?: boolean } & ProvenanceInput = {}): Promise<FileResult> {
    this.mustGet(workId);
    return this.storeFile(workId, await this.prepare(path, opts.parse ?? true, opts));
  }

  /** A file on its own: its title (or file name) becomes a new work, or it joins the work it matches. */
  async addFile(path: string, opts: { parse?: boolean } & ProvenanceInput = {}): Promise<FileResult & { work: AddResult }> {
    const p = await this.prepare(path, opts.parse ?? true, { source: "file", ...opts });
    const title = p.doc && p.doc.title !== p.name ? p.doc.title : p.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ");
    const work = this.addWork({ title, type: p.kind === "pdf" ? "article" : "" }, { source: p.prov.source });
    return { ...this.storeFile(work.id, p), work };
  }

  /** Reads a stored file's text again, for example after the reader improves. */
  async reparseFile(fileId: number): Promise<FileResult> {
    const f = this.getFile(fileId);
    if (!f) throw new Error(`No file number ${fileId}.`);
    let doc: ReadableDocument | null = null;
    let error = "";
    try {
      doc = await parseFile(this.filePath(f), f.name, f.kind);
    } catch (e) {
      error = (e as Error).message;
    }
    return transaction(this.db, () => {
      run(this.db, "DELETE FROM texts WHERE file_id = ?", fileId);
      run(this.db, "UPDATE files SET parsed = ?, parse_error = ?, pages = ? WHERE id = ?", doc ? 1 : 0, error, doc ? Math.max(0, ...doc.passages.map((x) => x.page)) : 0, fileId);
      if (doc) this.writeTexts(f.workId, fileId, doc.passages, f);
      indexFile(this.db, fileId);
      logEvent(this.db, "reparse file", { name: f.name, paragraphs: doc?.passages.length ?? 0, parseError: error }, f.workId);
      return { fileId, workId: f.workId, status: "attached" as const, paragraphs: doc?.passages.length ?? 0, parseError: error };
    });
  }

  removeFile(fileId: number): void {
    const f = this.getFile(fileId);
    if (!f) return;
    transaction(this.db, () => {
      run(this.db, "DELETE FROM files WHERE id = ?", fileId);
      logEvent(this.db, "remove file", { name: f.name }, f.workId);
    });
    this.dropStoredFile(f.path);
  }

  /** The stored copy goes only when no other work keeps the same file. */
  private dropStoredFile(relative: string) {
    if (!get(this.db, "SELECT 1 AS x FROM files WHERE path = ?", relative)) rmSync(join(this.filesDir, relative), { force: true });
  }

  /** The paragraphs of one stored file, in the form the reading tools take (passage ids "P1", "P2" …). */
  getDocument(fileId: number): ReadableDocument | undefined {
    const f = this.getFile(fileId);
    if (!f || !f.parsed) return undefined;
    const rows = all<{ section: string; page: number; para: number; text: string }>(this.db, "SELECT section, page, para, text FROM texts WHERE file_id = ? ORDER BY para", fileId);
    return { name: f.name, title: this.getWork(f.workId)?.title ?? f.name, passages: rows.map((r) => ({ id: `P${r.para}`, section: r.section, page: r.page, text: r.text })) };
  }

  /** Every file of a work that has text, as documents. */
  documentsOf(workId: number, opts: { licensed?: LicenseFilter } = {}): { file: LibraryFile; doc: ReadableDocument }[] {
    return this.listFiles(workId).filter((f) => opts.licensed === undefined || (opts.licensed === "open" ? isOpenLicense(f.license) : !!f.license === opts.licensed)).flatMap((file) => {
      const doc = this.getDocument(file.id);
      return doc ? [{ file, doc }] : [];
    });
  }

  /** Paragraphs of full text containing all the words (accents and case ignored), in reading order. */
  searchText(query: string, opts: { workId?: number; limit?: number; includeRemoved?: boolean; licensed?: LicenseFilter } = {}): TextHit[] {
    const terms = fold(query).split(" ").filter(Boolean);
    if (!terms.length) return [];
    const rows = all<{ work_id: number; file_id: number; section: string; page: number; para: number; text: string; license: string | null; license_url: string | null; source: string | null }>(
      this.db,
      `SELECT work_id, file_id, section, page, para, text, license, license_url, source FROM texts WHERE ${terms.map(() => "norm LIKE ?").join(" AND ")}${opts.includeRemoved ? "" : " AND work_id IN (SELECT id FROM works WHERE removed_at IS NULL)"}${opts.licensed === undefined ? "" : ` AND ${licenseSql("license", opts.licensed)}`}${opts.workId === undefined ? "" : " AND work_id = ?"} ORDER BY work_id, file_id, para LIMIT ?`,
      ...terms.map((t) => `%${t}%`),
      ...(opts.workId === undefined ? [] : [opts.workId]),
      opts.limit ?? 50,
    );
    return rows.map((r) => ({ workId: r.work_id, fileId: r.file_id, passage: `P${r.para}`, section: r.section, page: r.page, text: r.text, license: r.license ?? "", licenseUrl: r.license_url ?? "", source: r.source ?? "" }));
  }

  // ---------- search over chunks (see library/search.ts) ----------

  /**
   * Ranks chunks of text across the whole library (BM25), best first. Every hit names its paragraphs, so it can
   * be quoted, and carries the source and licence of its file. Removed works are left out. Pass `vector` (see
   * `searchHybrid`) to fuse the ranking with stored embeddings.
   */
  search(query: string, opts: ChunkSearchOptions = {}): ChunkHit[] {
    return searchChunks(this.db, query, opts);
  }

  /** Like `search`, with the query embedded by `embedder` and fused with the stored vectors of that embedder. */
  async searchHybrid(query: string, embedder: Embedder, opts: Omit<ChunkSearchOptions, "vector"> = {}): Promise<ChunkHit[]> {
    return searchChunks(this.db, query, { ...opts, vector: await queryVector(embedder, query) });
  }

  /** Makes vectors for the chunks that have none from this embedder. Only runs when called. */
  embedChunks(embedder: Embedder, opts: EmbedOptions = {}): Promise<{ embedded: number; remaining: number }> {
    return embedChunks(this.db, embedder, opts);
  }

  /** One chunk by id (for example one named in the run log). */
  getChunk(chunkId: number, query = ""): ChunkHit | undefined {
    return getChunk(this.db, chunkId, query);
  }

  /** Builds the search index again from the stored text, for a library made before the index existed or after a fault. Drops stored vectors. */
  rebuildSearchIndex(): { files: number; chunks: number } {
    return rebuildSearchIndex(this.db);
  }

  /** Records a licence found later (for example by an open-access lookup) on a stored file and its text. */
  setFileLicense(fileId: number, license: string, licenseUrl = ""): LibraryFile {
    const f = this.getFile(fileId);
    if (!f) throw new Error(`No file number ${fileId}.`);
    const lic = cleanLicense(license, licenseUrl);
    transaction(this.db, () => {
      run(this.db, "UPDATE files SET license = ?, license_url = ? WHERE id = ?", orNull(lic.license), orNull(lic.licenseUrl), fileId);
      run(this.db, "UPDATE texts SET license = ?, license_url = ? WHERE file_id = ?", orNull(lic.license), orNull(lic.licenseUrl), fileId);
      logEvent(this.db, "set licence", { name: f.name, license: lic.license, licenseUrl: lic.licenseUrl }, f.workId);
    });
    return this.getFile(fileId)!;
  }

  // ---------- decisions ----------

  /** The passages a quote may come from: the work's full text, and its title and abstract. */
  private groundingDocs(workId: number): ReadableDocument[] {
    const w = this.mustGet(workId);
    const docs = this.documentsOf(workId).map((d) => d.doc);
    const front = [w.title, w.abstract].filter(Boolean);
    if (front.length) docs.push({ name: "abstract", title: w.title, passages: front.map((text, i) => ({ id: `P${i + 1}`, section: i ? "Abstract" : "Title", page: 0, text })) });
    return docs;
  }

  /**
   * Records what a reviewer decided. A quote is checked against the work's text and abstract; `grounded` says
   * whether it was found. With `requireGrounded`, a quote that cannot be found is refused, which is how a
   * model's reasons are kept honest: no quote in the paper, no decision.
   */
  recordDecision(input: DecisionInput, opts: { requireGrounded?: boolean } = {}): Decision {
    if (!DECISIONS.includes(input.decision)) throw new Error(`A decision is one of: ${DECISIONS.join(", ")}.`);
    if (!input.stage.trim() || !input.reviewer.trim()) throw new Error("A decision needs a stage and a reviewer.");
    const quote = (input.quote ?? "").trim();
    let grounded: number | null = null;
    let page = 0;
    if (quote) {
      let hit: Passage | null = null;
      for (const doc of this.groundingDocs(input.workId)) {
        hit = findQuote(doc, quote);
        if (hit) break;
      }
      grounded = hit ? 1 : 0;
      page = hit?.page ?? 0;
    }
    if (opts.requireGrounded && quote && !grounded) throw new Error("That quote is not in the work's text or abstract, so the decision was not recorded.");
    if (opts.requireGrounded && !quote) throw new Error("A decision needs a quote from the work.");
    return transaction(this.db, () => {
      const id = Number(run(this.db, "INSERT INTO decisions (work_id, stage, reviewer, decision, reason, quote, page, grounded, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", input.workId, input.stage.trim(), input.reviewer.trim(), input.decision, (input.reason ?? "").trim(), quote, page, grounded, now()).lastInsertRowid);
      logEvent(this.db, "decision", { stage: input.stage, reviewer: input.reviewer, decision: input.decision }, input.workId);
      return this.getDecision(id)!;
    });
  }

  private getDecision(id: number): Decision | undefined {
    const r = get<Record<string, string | number | null>>(this.db, "SELECT * FROM decisions WHERE id = ?", id);
    return r && decisionOf(r);
  }

  /** Decisions, oldest first. By default only each reviewer's latest decision on a work at a stage. */
  listDecisions(opts: { workId?: number; stage?: string; reviewer?: string; history?: boolean } = {}): Decision[] {
    const sql: string[] = [];
    const params: (string | number)[] = [];
    if (opts.workId !== undefined) sql.push("d.work_id = ?"), params.push(opts.workId);
    if (opts.stage !== undefined) sql.push("d.stage = ?"), params.push(opts.stage);
    if (opts.reviewer !== undefined) sql.push("d.reviewer = ?"), params.push(opts.reviewer);
    if (!opts.history) sql.push("d.id = (SELECT MAX(d2.id) FROM decisions d2 WHERE d2.work_id = d.work_id AND d2.stage = d.stage AND d2.reviewer = d.reviewer)");
    return all<Record<string, string | number | null>>(this.db, `SELECT d.* FROM decisions d ${sql.length ? `WHERE ${sql.join(" AND ")}` : ""} ORDER BY d.id`, ...params).map(decisionOf);
  }

  // ---------- record and counts ----------

  listEvents(opts: { workId?: number; action?: string; limit?: number } = {}): LibraryEvent[] {
    const sql: string[] = [];
    const params: (string | number)[] = [];
    if (opts.workId !== undefined) sql.push("work_id = ?"), params.push(opts.workId);
    if (opts.action !== undefined) sql.push("action = ?"), params.push(opts.action);
    return all<{ id: number; time: string; action: string; work_id: number | null; detail: string }>(this.db, `SELECT * FROM events ${sql.length ? `WHERE ${sql.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`, ...params, opts.limit ?? 100)
      .map((r) => ({ id: r.id, time: r.time, action: r.action, workId: r.work_id, detail: r.detail }))
      .reverse();
  }

  stats(): LibraryStats {
    const n = (sql: string) => get<{ n: number }>(this.db, sql)!.n;
    return {
      works: n("SELECT COUNT(*) AS n FROM works WHERE removed_at IS NULL"),
      removed: n("SELECT COUNT(*) AS n FROM works WHERE removed_at IS NOT NULL"),
      files: n("SELECT COUNT(*) AS n FROM files"),
      filesParsed: n("SELECT COUNT(*) AS n FROM files WHERE parsed = 1"),
      paragraphs: n("SELECT COUNT(*) AS n FROM texts"),
      tags: n("SELECT COUNT(*) AS n FROM tags"),
      collections: n("SELECT COUNT(*) AS n FROM collections"),
      notes: n("SELECT COUNT(*) AS n FROM notes"),
      decisions: n("SELECT COUNT(*) AS n FROM decisions"),
    };
  }
}

function fileOf(r: Record<string, string | number | null>): LibraryFile {
  return { id: Number(r.id), workId: Number(r.work_id), path: String(r.path), name: String(r.name), kind: r.kind as FileKind, sha256: String(r.sha256), bytes: Number(r.bytes), pages: Number(r.pages), parsed: !!r.parsed, parseError: String(r.parse_error), added: String(r.added), source: String(r.source ?? ""), fetchedAt: String(r.fetched_at ?? ""), license: String(r.license ?? ""), licenseUrl: String(r.license_url ?? "") };
}

function decisionOf(r: Record<string, string | number | null>): Decision {
  return { id: Number(r.id), workId: Number(r.work_id), stage: String(r.stage), reviewer: String(r.reviewer), decision: r.decision as DecisionValue, reason: String(r.reason), quote: String(r.quote), page: Number(r.page), grounded: r.grounded == null ? null : !!r.grounded, created: String(r.created) };
}

/** Opens the workspace's library (library/library.db), creating it on first use. Close it when done. */
export function openLibrary(workspace: string): Library {
  return new Library(workspace);
}

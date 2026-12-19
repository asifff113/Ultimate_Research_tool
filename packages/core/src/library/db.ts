// The library's database: one SQLite file per workspace, opened with node:sqlite (built into Node, so there is
// nothing to install). The schema grows by migrations: each is applied once, in order, and recorded in
// schema_version. A database written by a newer version of the tool is refused rather than guessed at.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export const libraryPaths = (workspace: string) => {
  const dir = join(workspace, "library");
  return { dir, db: join(dir, "library.db"), files: join(dir, "files") };
};

export interface Migration {
  version: number;
  /** What this step adds, for people reading the file. */
  about: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    about: "works, files, full text, collections, tags, notes, decisions, events",
    sql: `
CREATE TABLE schema_version (
  version INTEGER NOT NULL,
  applied TEXT NOT NULL
);

-- One row per work (a paper, book, report…). The identifiers are empty strings when unknown; a non-empty
-- identifier belongs to one work only. "json" holds the whole Work record as the search tools know it;
-- the columns are what the library filters and joins on, and win when the two differ.
CREATE TABLE works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  citekey TEXT NOT NULL DEFAULT '',
  doi TEXT NOT NULL DEFAULT '',
  arxiv TEXT NOT NULL DEFAULT '',
  pmid TEXT NOT NULL DEFAULT '',
  pmcid TEXT NOT NULL DEFAULT '',
  s2 TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  title_key TEXT NOT NULL DEFAULT '',
  authors TEXT NOT NULL DEFAULT '[]',
  year INTEGER,
  venue TEXT NOT NULL DEFAULT '',
  abstract TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT '',
  retracted INTEGER NOT NULL DEFAULT 0,
  url TEXT NOT NULL DEFAULT '',
  oa_url TEXT NOT NULL DEFAULT '',
  citations INTEGER NOT NULL DEFAULT -1,
  extra TEXT NOT NULL DEFAULT '{}',
  json TEXT NOT NULL DEFAULT '{}',
  search TEXT NOT NULL DEFAULT '',
  added TEXT NOT NULL,
  updated TEXT NOT NULL
);
CREATE UNIQUE INDEX works_doi ON works(doi) WHERE doi <> '';
CREATE UNIQUE INDEX works_arxiv ON works(arxiv) WHERE arxiv <> '';
CREATE UNIQUE INDEX works_pmid ON works(pmid) WHERE pmid <> '';
CREATE UNIQUE INDEX works_pmcid ON works(pmcid) WHERE pmcid <> '';
CREATE UNIQUE INDEX works_s2 ON works(s2) WHERE s2 <> '';
CREATE UNIQUE INDEX works_citekey ON works(citekey) WHERE citekey <> '';
CREATE INDEX works_title_key ON works(title_key);
CREATE INDEX works_year ON works(year);

-- A file kept in library/files/ under its content hash, so the same file is stored once.
CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pdf','xml','html','txt')),
  sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  pages INTEGER NOT NULL DEFAULT 0,
  parsed INTEGER NOT NULL DEFAULT 0,
  parse_error TEXT NOT NULL DEFAULT '',
  added TEXT NOT NULL,
  UNIQUE (work_id, sha256)
);
CREATE INDEX files_work ON files(work_id);

-- The parsed full text, one row per paragraph (the passages the paper reader uses). para counts from 1 per
-- file, so passage "P7" of a file is para 7. norm is the text folded for searching.
CREATE TABLE texts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 0,
  para INTEGER NOT NULL,
  text TEXT NOT NULL,
  norm TEXT NOT NULL
);
CREATE INDEX texts_work ON texts(work_id);
CREATE INDEX texts_file ON texts(file_id, para);

CREATE TABLE collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
  created TEXT NOT NULL
);
CREATE UNIQUE INDEX collections_name ON collections(IFNULL(parent_id, 0), name);
CREATE TABLE work_collections (
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  added TEXT NOT NULL,
  PRIMARY KEY (work_id, collection_id)
);

CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE work_tags (
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  added TEXT NOT NULL,
  PRIMARY KEY (work_id, tag_id)
);

CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created TEXT NOT NULL
);
CREATE INDEX notes_work ON notes(work_id);

-- What a person or a model decided about a work at a stage of a review (for example "title-abstract").
-- Rows are only added: a changed mind is a newer row. grounded is 1 when the quote was found in the work's
-- text or abstract, 0 when it was not, and NULL when no quote was given.
CREATE TABLE decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('include','exclude','maybe')),
  reason TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  page INTEGER NOT NULL DEFAULT 0,
  grounded INTEGER,
  created TEXT NOT NULL
);
CREATE INDEX decisions_stage ON decisions(stage, work_id);

-- What changed and when. Rows are never edited or removed; work_id has no foreign key so the record
-- outlives a deleted work.
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  time TEXT NOT NULL,
  action TEXT NOT NULL,
  work_id INTEGER,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TRIGGER events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
`,
  },
  {
    version: 2,
    about: "removing a work hides it instead of deleting it; where each record, file and text came from, and under what licence",
    sql: `
-- A removed work keeps its files, text, notes, decisions and history; it is only hidden. Its identifiers
-- stay reserved, so adding the same work again finds it and restores it.
ALTER TABLE works ADD COLUMN removed_at TEXT;
ALTER TABLE works ADD COLUMN removed_reason TEXT NOT NULL DEFAULT '';
CREATE INDEX works_removed ON works(removed_at);

-- Provenance: which database or import format a record came from, when it was fetched or imported, and the
-- licence it carries (NULL when none was recorded). Texts copy their file's, so a text can be told apart
-- from a licensed one without a join.
ALTER TABLE works ADD COLUMN source TEXT;
ALTER TABLE works ADD COLUMN fetched_at TEXT;
ALTER TABLE works ADD COLUMN license TEXT;
ALTER TABLE works ADD COLUMN license_url TEXT;
ALTER TABLE files ADD COLUMN source TEXT;
ALTER TABLE files ADD COLUMN fetched_at TEXT;
ALTER TABLE files ADD COLUMN license TEXT;
ALTER TABLE files ADD COLUMN license_url TEXT;
ALTER TABLE texts ADD COLUMN source TEXT;
ALTER TABLE texts ADD COLUMN fetched_at TEXT;
ALTER TABLE texts ADD COLUMN license TEXT;
ALTER TABLE texts ADD COLUMN license_url TEXT;
CREATE INDEX texts_license ON texts(license) WHERE license IS NOT NULL;
`,
  },
  {
    version: 3,
    about: "search index: chunks of consecutive paragraphs with a full-text index (FTS5, BM25) and optional vectors",
    sql: `
-- A chunk is a run of consecutive paragraphs (texts.para from para_from to para_to) of one file and one section,
-- about 150 to 400 words. Chunks are rebuilt from texts whenever a file's text is written, so they hold no
-- information that texts does not have. Licence and source are not copied: a hit reads them from its file.
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  page INTEGER NOT NULL DEFAULT 0,
  page_to INTEGER NOT NULL DEFAULT 0,
  para_from INTEGER NOT NULL,
  para_to INTEGER NOT NULL,
  words INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX chunks_file ON chunks(file_id, para_from);
CREATE INDEX chunks_work ON chunks(work_id);

-- The full-text index reads its content from chunks (nothing is stored twice); the triggers keep it in step,
-- also when a chunk disappears with its file or work.
CREATE VIRTUAL TABLE chunks_fts USING fts5(text, section, content='chunks', content_rowid='id', tokenize='porter unicode61 remove_diacritics 2');
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, text, section) VALUES (new.id, new.text, new.section);
END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text, section) VALUES ('delete', old.id, old.text, old.section);
END;

-- Optional embeddings, made only when the user turns them on. vector holds little-endian float32 numbers,
-- scaled to length 1. model names the embedder: vectors of different models are never compared.
CREATE TABLE chunk_vectors (
  chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  dims INTEGER NOT NULL,
  vector BLOB NOT NULL,
  PRIMARY KEY (chunk_id, model)
);
`,
  },
];

const depth = new WeakMap<DatabaseSync, number>();

/** Runs fn in a transaction (a savepoint when already inside one); an error rolls everything back. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const name = `sp${level}`;
  db.exec(level ? `SAVEPOINT ${name}` : "BEGIN IMMEDIATE");
  depth.set(db, level + 1);
  try {
    const out = fn();
    depth.set(db, level);
    db.exec(level ? `RELEASE ${name}` : "COMMIT");
    return out;
  } catch (e) {
    depth.set(db, level);
    db.exec(level ? `ROLLBACK TO ${name}; RELEASE ${name}` : "ROLLBACK");
    throw e;
  }
}

export function schemaVersion(db: DatabaseSync): number {
  const has = db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='schema_version'").get();
  if (!has) return 0;
  const row = db.prepare("SELECT MAX(version) AS v FROM schema_version").get() as { v: number | null };
  return row.v ?? 0;
}

/** Applies the migrations the database has not seen yet. Returns the versions applied. */
export function migrate(db: DatabaseSync, migrations: Migration[] = MIGRATIONS): number[] {
  const known = Math.max(0, ...migrations.map((m) => m.version));
  const current = schemaVersion(db);
  if (current > known) throw new Error(`This library was made by a newer version of the tool (schema ${current}; this one knows ${known}). Update the tool to open it.`);
  const applied: number[] = [];
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version <= current) continue;
    transaction(db, () => {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_version (version, applied) VALUES (?, ?)").run(m.version, new Date().toISOString());
    });
    applied.push(m.version);
  }
  return applied;
}

/** Opens (and creates, and migrates) the database file. */
export function openDb(file: string, migrations: Migration[] = MIGRATIONS): DatabaseSync {
  if (file !== ":memory:") mkdirSync(join(file, ".."), { recursive: true });
  const db = new DatabaseSync(file);
  // Other tools (the command line, the local web page) may have the same file open.
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  try {
    migrate(db, migrations);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

// Thin typed helpers: node:sqlite returns plain objects.
export type Row = Record<string, string | number | bigint | null | Uint8Array>;
export const all = <T = Row>(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): T[] => db.prepare(sql).all(...params) as unknown as T[];
export const get = <T = Row>(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): T | undefined => db.prepare(sql).get(...params) as unknown as T | undefined;
export const run = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);

export function logEvent(db: DatabaseSync, action: string, detail: unknown = "", workId: number | null = null) {
  run(db, "INSERT INTO events (time, action, work_id, detail) VALUES (?, ?, ?, ?)", new Date().toISOString(), action, workId, typeof detail === "string" ? detail : JSON.stringify(detail));
}

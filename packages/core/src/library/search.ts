// Library-wide search. The unit is a chunk (grounding/chunk.ts): ranked with BM25 by SQLite's FTS5, and when
// the user has turned on embeddings, also by vector similarity, with the two rankings fused (reciprocal rank
// fusion). Every hit lists the paragraphs it covers, each with its id, section and page, and the provenance of
// its file, so whatever is shown can be quoted and traced.

import type { DatabaseSync } from "node:sqlite";
import { chunkPassages, paraOf } from "../grounding/chunk.ts";
import type { Embedder } from "../grounding/embed.ts";
import { relevantPassages, type Passage } from "../reader.ts";
import { all, get, run, transaction } from "./db.ts";
import type { LicenseFilter } from "./index.ts";

export interface ChunkSearchOptions {
  /** How many hits to return (default 10). */
  limit?: number;
  /** Only these works. */
  workIds?: number[];
  /** Only text whose file has a recorded licence (true), an open one ("open"), or none (false). */
  licensed?: LicenseFilter;
  /** Removed works are left out unless this is set. */
  includeRemoved?: boolean;
  /** A query vector made by the embedder named in `model`: vectors of that model are ranked and fused with BM25. */
  vector?: { model: string; vector: number[] };
}

export interface ChunkHit {
  chunkId: number;
  workId: number;
  /** The work's title. */
  title: string;
  fileId: number;
  fileName: string;
  section: string;
  /** Pages of the first and last paragraph (0 for files without pages). */
  page: number;
  pageTo: number;
  /** "P4", "P5" …: the paragraph ids of this chunk, the same ids the paper reader uses. */
  passageIds: string[];
  /** The paragraphs themselves, in reading order. A quote is taken from one of them. */
  passages: Passage[];
  /** The paragraph that matches the query best. */
  bestPassage: Passage;
  /** The chunk's text. */
  text: string;
  /** Higher is better. BM25 only: the negated bm25() value. With vectors: the fused rank score. Compare only within one result list. */
  score: number;
  /** Position in the BM25 ranking and in the vector ranking (1 = best), when that ranking contained the chunk. */
  lexicalRank?: number;
  vectorRank?: number;
  /** Cosine similarity with the query, when vectors were used. */
  similarity?: number;
  /** Provenance of the file the text came from; "" when not recorded. */
  source: string;
  fetchedAt: string;
  license: string;
  licenseUrl: string;
}

// ---------- building the index ----------

/** Cuts one file's stored paragraphs into chunks and indexes them, replacing what was indexed for the file. */
export function indexFile(db: DatabaseSync, fileId: number): number {
  const file = get<{ work_id: number }>(db, "SELECT work_id FROM files WHERE id = ?", fileId);
  return transaction(db, () => {
    run(db, "DELETE FROM chunks WHERE file_id = ?", fileId);
    if (!file) return 0;
    const rows = all<{ section: string; page: number; para: number; text: string }>(db, "SELECT section, page, para, text FROM texts WHERE file_id = ? ORDER BY para", fileId);
    const chunks = chunkPassages(rows.map((r) => ({ id: `P${r.para}`, section: r.section, page: r.page, text: r.text })));
    const insert = db.prepare("INSERT INTO chunks (work_id, file_id, section, page, page_to, para_from, para_to, words, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    for (const c of chunks) insert.run(file.work_id, fileId, c.section, c.page, c.pageTo, paraOf(c.passageIds[0]!), paraOf(c.passageIds.at(-1)!), c.words, c.text);
    return chunks.length;
  });
}

/** Files whose text is stored but not yet indexed (a library made before the index existed). */
const unindexed = (db: DatabaseSync) => all<{ id: number }>(db, "SELECT f.id FROM files f WHERE EXISTS (SELECT 1 FROM texts t WHERE t.file_id = f.id) AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.file_id = f.id)").map((r) => r.id);

/** Indexes the files that were never indexed. Cheap when there are none. Returns how many files it did. */
export function ensureIndexed(db: DatabaseSync): number {
  const todo = unindexed(db);
  for (const id of todo) indexFile(db, id);
  return todo.length;
}

/** Throws the index away and builds it again from the stored text (this also drops stored vectors). */
export function rebuildSearchIndex(db: DatabaseSync): { files: number; chunks: number } {
  return transaction(db, () => {
    run(db, "DELETE FROM chunks");
    run(db, "INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')");
    const files = all<{ id: number }>(db, "SELECT DISTINCT file_id AS id FROM texts ORDER BY file_id");
    let chunks = 0;
    for (const f of files) chunks += indexFile(db, f.id);
    return { files: files.length, chunks };
  });
}

// ---------- the query ----------

/** Words that carry no meaning for ranking. The FTS5 index keeps them; the query does not ask for them. */
const FILLER = new Set("the a an and or of in on for to with from by at as is are was were be this that these those what which who how why when where does do did can could would should it its their there about into than then not".split(" "));

/**
 * The text for MATCH, made from the user's words and nothing else: only letters and digits survive, each word
 * is put in double quotes (so AND, OR, NOT, NEAR, "-", ":" and the like are plain words), and the words are
 * joined with OR so that a long question still finds the chunks that answer most of it. BM25 puts the chunks
 * with the most and the rarest words first. Returns "" when there is nothing to look for.
 */
export function ftsQuery(query: string): string {
  const words = query.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
  const seen = new Set<string>();
  const keep: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase();
    if (seen.has(key) || (key.length < 2 && !/\d/.test(key))) continue;
    seen.add(key);
    keep.push(w);
  }
  const meaningful = keep.filter((w) => !FILLER.has(w.toLowerCase()));
  return (meaningful.length ? meaningful : keep).slice(0, 40).map((w) => `"${w}"`).join(" OR ");
}

const licenseWhere = (want: LicenseFilter) => (want === "open" ? "(f.license GLOB 'CC0*' OR f.license GLOB 'CC-BY*' OR f.license = 'public-domain')" : want ? "f.license IS NOT NULL" : "f.license IS NULL");

interface Row {
  id: number;
  work_id: number;
  file_id: number;
  section: string;
  page: number;
  page_to: number;
  para_from: number;
  para_to: number;
  text: string;
  title: string;
  file_name: string;
  source: string | null;
  fetched_at: string | null;
  license: string | null;
  license_url: string | null;
}

const SELECT = "SELECT c.id, c.work_id, c.file_id, c.section, c.page, c.page_to, c.para_from, c.para_to, c.text, w.title, f.name AS file_name, f.source, f.fetched_at, f.license, f.license_url FROM chunks c JOIN works w ON w.id = c.work_id JOIN files f ON f.id = c.file_id";

function filters(opts: ChunkSearchOptions): { sql: string; params: number[] } {
  const sql: string[] = [];
  const params: number[] = [];
  if (!opts.includeRemoved) sql.push("w.removed_at IS NULL");
  if (opts.workIds) {
    sql.push(opts.workIds.length ? `c.work_id IN (${opts.workIds.map(() => "?").join(",")})` : "0");
    params.push(...opts.workIds);
  }
  if (opts.licensed !== undefined) sql.push(licenseWhere(opts.licensed));
  return { sql: sql.map((s) => ` AND ${s}`).join(""), params };
}

const hitOf = (db: DatabaseSync, r: Row, query: string, extra: Pick<ChunkHit, "score"> & Partial<ChunkHit>): ChunkHit => {
  const passages = all<{ para: number; section: string; page: number; text: string }>(db, "SELECT para, section, page, text FROM texts WHERE file_id = ? AND para BETWEEN ? AND ? ORDER BY para", r.file_id, r.para_from, r.para_to).map((p) => ({ id: `P${p.para}`, section: p.section, page: p.page, text: p.text }));
  const best = passages.length > 1 ? (relevantPassages({ name: r.file_name, title: r.title, passages }, query, 1)[0] ?? passages[0]!) : passages[0]!;
  return {
    chunkId: r.id,
    workId: r.work_id,
    title: r.title,
    fileId: r.file_id,
    fileName: r.file_name,
    section: r.section,
    page: r.page,
    pageTo: r.page_to,
    passageIds: passages.map((p) => p.id),
    passages,
    bestPassage: best,
    text: r.text,
    source: r.source ?? "",
    fetchedAt: r.fetched_at ?? "",
    license: r.license ?? "",
    licenseUrl: r.license_url ?? "",
    ...extra,
  };
};

/** Chunks ranked by BM25 (best first), as { row, bm25 }. */
function lexical(db: DatabaseSync, match: string, opts: ChunkSearchOptions, n: number) {
  const f = filters(opts);
  return all<Row & { bm: number }>(db, `${SELECT.replace("SELECT c.id,", "SELECT bm25(chunks_fts, 1.0, 0.3) AS bm, c.id,")} JOIN chunks_fts ON chunks_fts.rowid = c.id WHERE chunks_fts MATCH ?${f.sql} ORDER BY bm LIMIT ?`, match, ...f.params, n);
}

const FUSE_K = 60;

/** Searches every indexed chunk of the library. The query is turned into a safe FTS5 expression (see ftsQuery). */
export function searchChunks(db: DatabaseSync, query: string, opts: ChunkSearchOptions = {}): ChunkHit[] {
  ensureIndexed(db);
  const limit = Math.max(0, Math.trunc(opts.limit ?? 10));
  const match = ftsQuery(query);
  if (!limit) return [];
  if (!opts.vector) {
    if (!match) return [];
    return lexical(db, match, opts, limit).map((r, i) => hitOf(db, r, query, { score: -r.bm, lexicalRank: i + 1 }));
  }
  // Both rankings, fused: a chunk that both rank high beats one that only one of them likes.
  const pool = Math.max(limit * 4, 50);
  const lex = match ? lexical(db, match, opts, pool) : [];
  const vec = vectorRanking(db, opts, pool);
  const fused = new Map<number, { score: number; lexicalRank?: number; vectorRank?: number; similarity?: number }>();
  lex.forEach((r, i) => fused.set(r.id, { score: 1 / (FUSE_K + i + 1), lexicalRank: i + 1 }));
  vec.forEach((v, i) => {
    const cur = fused.get(v.id) ?? { score: 0 };
    fused.set(v.id, { ...cur, score: cur.score + 1 / (FUSE_K + i + 1), vectorRank: i + 1, similarity: v.similarity });
  });
  const top = [...fused.entries()].sort((a, b) => b[1].score - a[1].score || a[0] - b[0]).slice(0, limit);
  const rows = new Map<number, Row>(lex.map((r) => [r.id, r]));
  return top.map(([id, x]) => hitOf(db, rows.get(id) ?? get<Row>(db, `${SELECT} WHERE c.id = ?`, id)!, query, x));
}

/** One chunk as a hit (for example to show a chunk named in a run log). */
export function getChunk(db: DatabaseSync, chunkId: number, query = ""): ChunkHit | undefined {
  const r = get<Row>(db, `${SELECT} WHERE c.id = ?`, chunkId);
  return r && hitOf(db, r, query, { score: 0 });
}

// ---------- vectors ----------

const toBlob = (v: number[]) => new Uint8Array(new Float32Array(v).buffer);
const fromBlob = (b: Uint8Array) => new Float32Array(b.slice().buffer);

function unit(v: number[]): number[] {
  const len = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return len ? v.map((x) => x / len) : v;
}

function vectorRanking(db: DatabaseSync, opts: ChunkSearchOptions, n: number): { id: number; similarity: number }[] {
  const q = unit(opts.vector!.vector);
  const f = filters(opts);
  const out: { id: number; similarity: number }[] = [];
  const rows = db.prepare(`SELECT v.chunk_id AS id, v.vector, v.dims FROM chunk_vectors v JOIN chunks c ON c.id = v.chunk_id JOIN works w ON w.id = c.work_id JOIN files f ON f.id = c.file_id WHERE v.model = ?${f.sql}`).iterate(opts.vector!.model, ...f.params) as Iterable<{ id: number; vector: Uint8Array; dims: number }>;
  for (const r of rows) {
    if (r.dims !== q.length) continue;
    const v = fromBlob(r.vector);
    let dot = 0;
    for (let i = 0; i < v.length; i++) dot += v[i]! * q[i]!;
    out.push({ id: r.id, similarity: dot });
  }
  return out.sort((a, b) => b.similarity - a.similarity || a.id - b.id).slice(0, n);
}

export interface EmbedOptions {
  /** Texts sent per request (default 16). */
  batchSize?: number;
  /** Only chunks of these works. */
  workIds?: number[];
  /** Stop after this many chunks. */
  limit?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Chunks that have no vector from this embedder yet. */
export function missingVectors(db: DatabaseSync, model: string, opts: Pick<EmbedOptions, "workIds"> = {}): number[] {
  const f = filters({ workIds: opts.workIds });
  return all<{ id: number }>(db, `SELECT c.id FROM chunks c JOIN works w ON w.id = c.work_id JOIN files f ON f.id = c.file_id WHERE NOT EXISTS (SELECT 1 FROM chunk_vectors v WHERE v.chunk_id = c.id AND v.model = ?)${f.sql} ORDER BY c.id`, model, ...f.params).map((r) => r.id);
}

/** Embeds the chunks that have no vector from this embedder and stores the vectors. Never runs unless called. */
export async function embedChunks(db: DatabaseSync, embedder: Embedder, opts: EmbedOptions = {}): Promise<{ embedded: number; remaining: number }> {
  ensureIndexed(db);
  const todo = missingVectors(db, embedder.id, opts);
  const wanted = opts.limit === undefined ? todo : todo.slice(0, Math.max(0, opts.limit));
  const size = Math.max(1, opts.batchSize ?? 16);
  const insert = db.prepare("INSERT OR REPLACE INTO chunk_vectors (chunk_id, model, dims, vector) VALUES (?, ?, ?, ?)");
  let done = 0;
  for (let i = 0; i < wanted.length; i += size) {
    const ids = wanted.slice(i, i + size);
    const texts = ids.map((id) => get<{ text: string }>(db, "SELECT text FROM chunks WHERE id = ?", id)!.text);
    const vectors = await embedder.embed(texts);
    if (vectors.length !== ids.length) throw new Error("The embedder returned a different number of vectors than texts.");
    transaction(db, () => ids.forEach((id, k) => insert.run(id, embedder.id, vectors[k]!.length, toBlob(unit(vectors[k]!)))));
    done += ids.length;
    opts.onProgress?.(done, wanted.length);
  }
  return { embedded: done, remaining: todo.length - done };
}

/** A query vector from the embedder, in the form `search` takes. */
export async function queryVector(embedder: Embedder, query: string): Promise<{ model: string; vector: number[] }> {
  const [vector] = await embedder.embed([query]);
  if (!vector) throw new Error("The embedder returned no vector for the query.");
  return { model: embedder.id, vector };
}

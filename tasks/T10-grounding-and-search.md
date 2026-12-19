# T10: Grounding service and library-wide search (chunking, BM25, optional embeddings)

**Suggested tool:** Claude Code Sonnet or Codex (other tools build on this API, so the shape matters). Fallback: Puku AI with Opus 4.8.
**Branch:** `task/T10` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/src/grounding/` (new), `packages/core/src/library/search.ts` (new), `packages/core/src/library/db.ts` (one new migration only), `packages/core/src/library/index.ts` (only the lines that call the new index when texts are added or removed, and the new search method), `packages/core/src/reader.ts` (moves only), the `export *` line in `packages/core/src/index.ts`, `packages/core/test/grounding/` and `packages/core/test/library/search.test.ts` (new), `docs/tools/grounding.md` (new). **Does not touch** `packages/cli/**` or any other file.

## Why
Ask your library (T13), the extraction matrix (T14), the reader's explain and compare (T16), the evidence answer and the citation check all need the same two things. The first is finding the right passages across hundreds of papers. The second is checking that every sentence a model writes is backed by a stored quote. Today both live only inside `reader.ts` and work on one document at a time.

## Read first
- `docs/PLATFORM-PLAN.md`, section 9: "All tools" and "Ask your library". The failure to prevent is **attribution drift**: a true sentence cited to the wrong paper or passage.
- `reader.ts`: `findQuote`, `ground`, `keySentences`, `relevantPassages` (a BM25 over one document), `askDocument`.
- `library/index.ts`: `searchText` (a LIKE search), `getDocument`, `documentsOf`, `TextHit`, the licence filter, and `library/db.ts` (migrations).
- `node:sqlite` in this Node version has **FTS5 with `bm25()`**. The coordinator checked it: `CREATE VIRTUAL TABLE ... USING fts5` works without a flag.

## Do
1. **Move, don't change**: move `findQuote`, `ground` and `relevantPassages` (and their helpers) into `grounding/`. `reader.ts` re-exports them, so every caller and test keeps working unchanged.
2. **Chunks**: the `texts` rows are paragraphs. Add `grounding/chunk.ts`: chunks of about 150-400 words built from consecutive paragraphs of one section, never crossing a section. Each chunk keeps the list of paragraph ids it covers, so a hit always resolves to a quotable passage (work, file, `P<n>`, page, section).
3. **Index**: one migration adds an FTS5 table over chunks with the work and file ids. It is kept in step when a file is attached, removed or re-parsed, and when a work is removed (soft-deleted works are left out of results, as `searchText` does). Add `Library.search(query, { limit, workIds, licensed })`, which returns ranked chunks with their passages, score and provenance (`source`, `license`, `licenseUrl`). It must handle FTS5 syntax characters in the user's query safely: quote the terms, and never pass raw input to `MATCH`. Add a `rebuildSearchIndex()` for existing libraries.
4. **Optional embeddings**: an `Embedder` interface (`embed(texts) -> number[][]`), plus one implementation that calls the user's **local Ollama** `/api/embed` through the existing model settings (no new key, no new dependency, off by default). Vectors are stored in a table, and `search` can mix both rankings with reciprocal rank fusion when vectors exist. If this does not fit in the task, ship only the interface and the storage, and say so in the report.
5. **Library grounding** (`grounding/index.ts`):
   - `groundClaims(library, claims)`: each claim is `{ sentence, workId, quote, passage? }`. It returns, for each claim, the resolved passage, or a reason it was dropped: quote not found; quote found in a different work (attribution drift: report which work); or a number in the sentence that is not in the quote's passage.
   - `checkNumbers(sentence, passageText)`: a sentence may only carry numbers that its passage has (allow the usual reformatting, such as 0.5 and 50%, or 1,000 and 1000). This is pure code, with no model.
6. **Run log**: `grounding/runlog.ts` appends one JSON line per model run to `<workspace>/library/runs.jsonl`: time, tool, provider and model, temperature, prompt hash, query, the chunks retrieved (ids), the claims kept and dropped with reasons. The run gets an id that tools can show. This is how the ask-library and matrix answers become reproducible (§9).
7. **Tests**: on a temporary library with hand-written texts (no third-party text):
   - chunking keeps section borders;
   - search ranking, and the index staying in step after a removal and a restore;
   - FTS5 special characters in the query;
   - grounding: kept, quote not found, wrong work, invented number;
   - the number check's allowed reformatting;
   - the run log line;
   - the Ollama embedder with a mocked `fetcher`.

   Every existing reader test passes unchanged.
8. `docs/tools/grounding.md`: what the service guarantees, what is stored, and that nothing leaves the computer unless the user turns on Ollama embeddings (which is local too).

## Done when
- `Library.search` ranks chunks across the whole library, and every hit resolves to a quotable passage with its provenance;
- `groundClaims` drops wrong-work quotes and invented numbers, with a stated reason for each;
- existing reader behaviour is unchanged (its tests pass without edits);
- `pnpm test` and `pnpm typecheck` pass; the report says whether embeddings shipped fully or as the interface only.

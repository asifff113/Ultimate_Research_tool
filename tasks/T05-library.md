# T05: Library service on node:sqlite, with Zotero, BibTeX, RIS and CSL-JSON import

**Suggested tool:** Claude Code Sonnet (the data model must be right; many tools will build on it). Fallback: Puku AI with Opus 4.8.
**Branch:** `task/T05` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/src/library/` (new), `packages/core/test/library/` (new), `docs/tools/library.md` (new). **Does not touch** `literature.ts`, `sources/` (T04) or `packages/cli/**` (T09). The screen and command come in T11.

## Why
Ask your library, the extraction matrix, screening, the citation check and the systematic review workflow all work on one shared library per workspace: works, their files and full text, and what the user decided about them.

## Read first
`literature.ts` (the `Work` type, reading list), `bib.ts` (BibTeX parser), `reader.ts` (`openDocument`, pages and passages), `project.ts` (workspace paths, `appendLog`), `scholar.ts` (`normalizeDoi`, `titleSimilarity`). Node's `node:sqlite` docs (`DatabaseSync`).

## Do
1. `library/db.ts`: open or create `<workspace>/library/library.db` with `node:sqlite` (no new dependency). Schema with a `schema_version` table and migrations. Starting tables (adjust if you find a better shape, and explain why in the report):
   - `works` (id, doi, arxiv, pmid, pmcid, s2, title, authors JSON, year, venue, abstract, type, retracted, oa_url, json of the full `Work`, added, updated)
   - `files` (id, work_id, path relative to `library/files/`, kind pdf|xml|html|txt, sha256, pages, added)
   - `texts` (work_id, source file id, section, page, paragraph index, text): the parsed full text, one row per paragraph
   - `collections` (id, name, parent_id), `work_collections`, `tags`, `work_tags`, `notes` (work_id, text, created)
   - `decisions` (work_id, stage e.g. "title-abstract", reviewer e.g. "owner" or "provider:model", decision include|exclude|maybe, reason, quote, created): screening uses it later
   - `events` (time, action, detail): an append-only record of what changed
2. `library/index.ts`: a typed API: add or merge works (dedupe on DOI, arXiv, PMID, then title similarity + year, as `mergeWorks` does), attach a file (copied into `library/files/`, hashed, parsed into `texts` with `openDocument`), list and filter (collection, tag, year, text in title or abstract), notes, tags, collections, record a decision, export to BibTeX, RIS and CSV.
3. **Import** (`library/import.ts`): BibTeX (reuse `bib.ts`, keep `file =` paths so Zotero exports bring their PDFs), RIS, CSL-JSON, and **Zotero's local API** when Zotero is running (`http://localhost:23119/api/users/0/items`, read-only; detect and skip when absent). Report counts: added, merged, skipped, files attached.
4. Reading lists from the current literature tool can be imported (a `reading-list.json` → works with a "reading list" tag).
5. Tests in `packages/core/test/library/` on a temporary folder: schema creation and migration, dedupe, file attach with a small PDF fixture already in the repo's test fixtures (or a text file), each import format with hand-written fixtures, export round trip, Zotero absent.
6. `docs/tools/library.md`: what is stored where; nothing leaves the computer.

## Done when
- the library can be created, filled from each format, searched by text and exported;
- `node:sqlite` works under the repo's Node version without a flag (note any experimental warning in the report);
- `pnpm test` and `pnpm typecheck` pass; report written with the final schema.

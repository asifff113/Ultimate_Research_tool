# T04: Sources service: Semantic Scholar, PubMed, Europe PMC, Unpaywall, and a search log

**Suggested tool:** Puku AI 2.8. Fallback: Codex.
**Branch:** `task/T04` from `origin/dev`, in its own worktree (see [README](README.md)).
**Owns:** `packages/core/src/sources/` (new), `packages/core/src/literature.ts`, `packages/core/src/scholar.ts`, `packages/core/test/sources/` (new), `packages/core/test/literature.test.ts`, `docs/tools/sources.md` (new). **Does not touch** `packages/cli/**` (T09 is reorganising it); the screen comes in T12.

## Why
Literature search today asks OpenAlex and arXiv. Every later tool (library, evidence answer, citation map, citation check, screening) needs more databases behind one `Work` type, and the systematic review workflow needs a record of every search for its Methods section.

## Read first
`literature.ts` (the `Work` type, `searchOpenAlex`, `searchArxiv`, `mergeWorks`, `searchLiterature`), `scholar.ts` (`getText`, `getJson`, `Fetcher`, `normalizeDoi`, `titleSimilarity`), `refcheck.ts` (how Crossref is called), `llm.ts` (`resolveKey`, keys file), `packages/core/test/literature.test.ts` (mocked fetcher).

## Do
1. **Adapters** in `packages/core/src/sources/`, one file each, all returning `Work[]` and taking `RequestOptions` so tests can pass a fetcher:
   - `openalex.ts`, `arxiv.ts`: move the existing code here; `literature.ts` re-exports so nothing else breaks.
   - `semanticscholar.ts`: search (`/graph/v1/paper/search`), paper by DOI/arXiv id, `references`, `citations` **with `contexts`, `intents`, `isInfluential`** (return these in a separate `Citation` type: citing work, contexts, intents), recommendations from seed papers (`/recommendations/v1/papers`). Optional key `SEMANTIC_SCHOLAR_API_KEY` via `resolveKey`; without it, pause about 1 s between requests and back off on 429.
   - `pubmed.ts`: E-utilities `esearch` + `esummary` (+ `efetch` for abstracts). Optional `NCBI_API_KEY`. Return PMID and PMCID in the work.
   - `europepmc.ts`: REST search; for open-access records, a function that fetches **full-text XML** and returns plain sections (title, heading, paragraphs). Do not keep the XML.
   - `unpaywall.ts`: best open-access location (PDF URL, licence, version) for a DOI. Unpaywall requires an email: read it from the key store as `UNPAYWALL_EMAIL`; without it the adapter is skipped with a clear note. Never hard-code an email.
   - `index.ts`: `SOURCES` registry (id, name, host, what it needs), so the UI and CLI can list them.
2. **Work type:** add optional fields without breaking existing JSON: `pmid`, `pmcid`, `s2`, `fieldsOfStudy`, `oaUrl`, `oaLicence`. Extend `mergeWorks` to merge on DOI, then arXiv id, PMID, then title similarity + year, keeping every source in `sources`.
3. **Search log** (`sources/log.ts`): each `searchLiterature` call appends one record to `<folder>/search-log.jsonl`: time, source, exact query sent, filters, result count, records after merge. A function renders the log as a PRISMA-S style Markdown table. Searches without a folder are not logged.
4. `searchLiterature` accepts the new sources; default stays OpenAlex + arXiv + Semantic Scholar. A failing source adds a note and the others continue (as today).
5. Tests in `packages/core/test/sources/`: one per adapter on saved sample responses (write small fixtures by hand from the public API docs; no network), merge across sources, the log, Unpaywall skipped without an email.
6. `docs/tools/sources.md`: each source, what is sent, keys, rate limits, terms link.

## Done when
- all adapters tested with mocked responses; old literature tests still pass unchanged;
- `pnpm test` and `pnpm typecheck` pass;
- report written. List in it the exact endpoints and parameters you used, so the coordinator can check them against the live APIs.

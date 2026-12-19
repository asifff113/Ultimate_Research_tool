# Wave 2: taking over a paused task

On 2026-12-19 seven Claude sessions started T11-T17 and all hit their usage limit before finishing. Every task's work so far is **committed on its branch `task/T<nn>`** in its worktree `D:\projects\urt-wt\T<nn>`. None is pushed and none is handed over. The claims were released so another agent can continue.

**To continue one:** claim it as usual (`node scripts/task.ts claim T13 --agent "<name>"`). The claim reuses the existing branch and worktree. Then read the brief, this file's section for the task, and `git log origin/dev..HEAD` and the code already written. Continue from there, don't start over. Finish as the README says: tests, typecheck, report, commit, `done`.

The previous commits say "work in progress" in their messages. Leave them as they are; the coordinator merges the branch as a whole.

## Shared notes for every task

- **Two shared tests will fail when a tool adds a command or MCP tools.** `packages/cli/test/layout.test.ts` lists the existing commands (`review, respond, search, read`) and says "no tool adds MCP tools yet", and `packages/cli/test/mcp.test.ts` lists the exact MCP tools. A task that adds a command or MCP tool **may edit those assertions** (only them) to include its own. Expect small merge conflicts there; the coordinator resolves them.
- **Models in routes and commands** are built with `temperature: 0` for grounded tools (`ChatModel` has no per-call temperature).
- **Own files versus fetched files:** the library records `source: "file"` for files the user attaches. Imports record their own source, and `fetchOpenFullText` (T11) records `europepmc`, `unpaywall` or `arxiv`. Only fetched files need a recorded licence before they are quoted. A file the user supplied is the user's own copy.

## T11: Library tool. Commit `d27de9f`

**Done:** `library/fetch.ts`, `getBytes` in `scholar.ts`, routes, command, MCP tools, screen, the `tools.ts` status and the export line. None of it has been run yet.
**Left:**
1. Run `pnpm typecheck` and fix what it finds.
2. Tests: `packages/cli/test/library.test.ts` (routes on a temporary workspace: list, tag, import a hand-written `.bib`, export, remove and restore; command parsing), and `packages/core/test/library/fetch.test.ts` (mocked: Europe PMC hit, Unpaywall skipped without an email, nothing found). Update the shared test assertions (above).
3. Extend `docs/tools/library.md` (screen, command, MCP, what leaves the computer).
4. A hand check of the screen in `pnpm urt serve` with a temporary workspace, then the report and `done`.

## T12: Literature screen. Commit `a753efb`

**Done:** `getOpenAlexReferences`, `getOpenAlexCitedBy`, `getOpenAlexRelated` and `openAlexRef`; in `literature.ts`: `findRelated`, `snowball`, `searchCoverage`, `addWorksToLibrary`, `libraryAddSummary`; routes `related`, `snowball`, `unpaywall`, `library`, `search-log.md`; 11 tests in `packages/core/test/literature-related.test.ts`.
**Left:**
1. **Screen** (`web/tools/literature.js`):
   - a source picker, with Semantic Scholar disabled until a key is saved;
   - "found by" and the coverage line;
   - the open-access badge and the Unpaywall button;
   - related and snowball views;
   - add to library;
   - a search log panel with export.
2. **Command**: `--library 1,3`, a coverage line after a search, and searches logged with their folder.
3. **MCP** (`mcp-tools/literature.ts`): `literature_search` and `literature_related`, plus the shared test assertions.
4. Tests for the routes and the new flag. `docs/tools/literature.md`.
5. A live check: one search with PubMed and Europe PMC, and one related-papers load. Then the report and `done`.

The `tools.ts` description of literature still says "OpenAlex and arXiv": update it (allowed for this task).

## T13: Ask your library. Commit `fe6ef00`

**Done:** the engine in `packages/core/src/ask-library/` (`askLibrary`, `askInThread`, `answerMarkdown`, `answerReport`), the run log with the full prompt, the `tools.ts` status and export, and 12 passing tests.
**Left:**
1. **Fix the own-files rule**: it treats only `source === "user"` as the user's own. It must treat every file that was **not fetched** (source not `europepmc`, `unpaywall` or `arxiv`) as the user's own. Update its test.
2. `routes/ask-library.ts`, `commands/ask-library.ts` (`urt ask`), `mcp-tools/ask-library.ts` (`library_ask`), `web/tools/ask-library.js`, plus the shared test assertions.
3. `docs/tools/ask-library.md`, a hand check with a stub model, then the report and `done`.

## T14: Extraction matrix. Commit `e0cf772`

**Done (not yet run or tested):** `matrix/model.ts` (columns, cells, 10 presets), `store.ts` (`<workspace>/library/matrices/<id>.json`; `updateMatrix` re-reads before writing, so a user's edits during a run survive), `cells.ts` (check, edit, hand back), `table.ts` (the "from a table or figure" flag).
**Left:**
1. `extract.ts` (per work and column group, at temperature 0, `Library.search({ workIds })`, then `groundClaims` and `checkNumbers`), `export.ts` (CSV and Markdown), `score.ts` (counts by error type), `index.ts`.
2. The export line, and `tools.ts` status `beta`.
3. Routes, command `urt matrix`, MCP `matrix_get`, and the screen.
4. Tests (the brief's list), `docs/tools/matrix.md`, a hand check with a stub model, then the report and `done`.

## T15: Venue gate. Commit `c83785d` (saved by the coordinator)

**Done (not yet run or tested):** `gate.ts` (320 lines), new optional venue fields in `packs.ts`, the export line.
**Left:**
1. Run `pnpm typecheck`.
2. Venue data, **from each venue's own guidelines page with its URL and the date read**.
3. `urt gate` in `main.ts`, `/api/gate` in `serve.ts`, and the "Before you submit" panel in `index.html`.
4. Tests (the brief's list), `docs/tools/gate.md` and the section in `docs/CHECKS.md`, then the report and `done`.

## T16: Reader explain and compare. Commit `4ccd08c`

**Done:**
- `reader-explain.ts`, with 8 passing tests;
- `reader-compare.ts` (table, the "where they differ" list, Markdown and CSV, the wrong-work check, library works through `groundClaims` and `recordRun`);
- both are exported.

**Left:**
1. `packages/core/test/reader-compare.test.ts`: wrong-work rejection, not-found cells, the differences list, the export, and a library case using `test/grounding/corpus.ts`.
2. Routes (explain, compare, two downloads, and a shelf of open papers plus a library picker).
3. The command (`--explain P12 --level`, `--compare a.pdf b.pdf --aspects`).
4. MCP `reader_explain` and `reader_compare` (local Ollama only), plus the shared test assertions.
5. The screen.
6. `docs/tools/reader.md`, a hand check with a stub model, then the report and `done`.

## T17: Test corpus. Commit `d1e2442` (saved by the coordinator)

**Done:** twelve fictional papers and `check.ts`.
**Left:**
1. Papers 10-12 are too short (467-553 words): extend them to 600-1200, and check the others.
2. Write `gold-matrix.csv` and `gold-questions.json`.
3. Write `README.md` (with the list of traps).
4. Run `node packages/core/test/fixtures/corpus/check.ts` until it prints `all good`, then write the report and run `done`.

A light task: DeepSeek Flash or Haiku is enough.

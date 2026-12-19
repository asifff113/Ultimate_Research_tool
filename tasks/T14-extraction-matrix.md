# T14: Extraction matrix

**Suggested tool:** Codex or Claude Code Sonnet. Fallback: Puku AI with Opus 4.8.
**Branch:** `task/T14` from `origin/dev` **after T10 is merged**, in its own worktree.
**Owns:**
- `packages/core/src/matrix/` (new), `packages/core/test/matrix/` (new);
- `packages/cli/web/tools/matrix.js`, `packages/cli/src/routes/matrix.ts`, `packages/cli/src/commands/matrix.ts`, `packages/cli/src/mcp-tools/matrix.ts` (all new);
- the `matrix` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/matrix.md` (new).

## Why
Elicit's table is the feature researchers pay for. Independent tests found most of its errors in values taken from figures and tables, and they found its confident cells hard to check. Ours is checkable cell by cell, says "not found" instead of guessing, and is scored by error type.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Extraction matrix", and section 7 (the extraction gold set).
- `docs/tools/grounding.md` and `packages/core/src/grounding/` (T10): `Library.search` scoped to one work, `groundClaims`, `checkNumbers`, the run log.
- `reader.ts` (`askDocument`), `library/index.ts` (`documentsOf`, `listWorks`), `llm.ts`.
- If T17 is merged, use its corpus and gold matrix in `packages/core/test/fixtures/corpus/` for the tests and the score.

## Do
1. **Columns**: each column has a name, an instruction ("sample size of the main analysis"), a type (text, number, number with unit, yes/no, one of a list), and optional allowed values. Offer presets (study design, population, N, intervention, comparator, outcome, effect size with CI, follow-up, funding, limitations stated by the authors), editable.
2. **Extraction**, one call per work and column group at temperature 0: retrieve the work's top chunks per column with `Library.search({ workIds: [id] })` and ask for `{ value, quote, passage }` or `not found`. Every cell is grounded with `groundClaims`, and numbers with `checkNumbers`. A cell that fails becomes "not found (dropped: <reason>)", never a guess. When the quote comes from a table caption or a passage that looks like a table or figure (rows of numbers, "Table 2", "Fig."), flag the cell **"check: from a table or figure"**.
3. **A cell** stores: the value, the quote, the page and section, the work, the status (`extracted`, `not found`, `dropped`, `checked by you`, `edited by you`), the run id, and a history of edits. The user can tick a cell as checked or overwrite it; the model never overwrites a user's value.
4. **Storage**: `<workspace>/library/matrices/<id>.json`, with a zod schema. Do not add tables to the library database (T10 owns its migrations).
5. **Screen**: pick works (from the library, by collection or tag), pick or edit columns, run (with progress, one row at a time, restartable), and see the table. A click on a cell shows its quote and passage. Filters: unchecked, flagged, not found. Export to CSV (value plus a quote column per column) and to Markdown.
6. **Scoring** (`matrix/score.ts`): compare a matrix with a gold matrix and count per cell **equal, more, partially equal, deviating, missed (not found when the gold has a value), and invented (a value when the gold says not found)**. Report the counts per column, never one accuracy number. `urt matrix score <matrix> <gold.csv>`.
7. **Command** `urt matrix new|run|show|export|score`, **MCP** `matrix_get` (read only).
8. **Tests** with a fake `ChatModel` on a temporary library with hand-written texts:
   - a grounded cell is kept;
   - an ungrounded cell becomes dropped;
   - an invented number is dropped;
   - a table-looking passage is flagged;
   - a user edit survives a re-run;
   - the CSV export;
   - every scoring category.
9. `docs/tools/matrix.md`: how cells are checked, what the flags mean, and what leaves the computer.

## Done when
- every non-empty cell has a quote that exists in that work, or it is shown as not found or dropped;
- user edits are never overwritten;
- scoring gives counts by error type;
- the screen works by hand with a stub or local model; `pnpm test` and `pnpm typecheck` pass.

# T23: Gap finder

**Suggested tool:** Puku AI 2.8 or Codex. Fallback: Claude Code Sonnet.
**Branch:** `task/T23` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/gaps/` (new), `packages/core/test/gaps/` (new);
- `packages/cli/web/tools/gaps.js`, `packages/cli/src/routes/gaps.ts`, `packages/cli/src/commands/gaps.ts` (all new);
- the `gaps` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/gaps.md` (new).

Shared test lists: add only your own names; the coordinator resolves conflicts.

## Why
"Find research gaps" in other tools is a model's guess with no basis shown. Ours builds a coverage grid from a checked extraction matrix, lists what authors themselves said is missing (with quotes) apart from the empty cells the grid shows, and never mixes the two.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools".
- `packages/core/src/matrix/` and `docs/tools/matrix.md` (the matrix file, cell statuses, the "limitations" preset column).
- `packages/core/test/fixtures/corpus/` (T17's fictional papers and gold matrix): use it in the tests.

## Do
1. **Coverage grid** from a matrix: the user picks two or three columns as axes (for example population × method × outcome; year binned). Values are normalised (case, plurals, a user-editable synonym list) and counted. Cells with zero or one study are listed as candidate gaps, each with the works on its row and column so the user sees why it is empty. Only cells with status `extracted`, `checked by you` or `edited by you` count; `not found` and `dropped` are counted apart as "unknown".
2. **Stated by authors**: limitations and future work from the matrix (or a quoted extraction of them when the column is missing, grounded with `groundClaims`), grouped by theme, each with its quote and paper. Shown in its own list, labelled "stated by the authors".
3. **Contradictions**: for the same population and outcome, papers whose effect points in opposite directions, with their quotes. Rule-based from the matrix; a model may only suggest groupings, each shown with its quotes.
4. **Wording**: "no study in your matrix of N papers", never "no study in the literature".
5. **Screen**: pick a matrix and axes, see the grid as a heat map (counts, click a cell for its papers), the stated-by-authors list, contradictions; export CSV and Markdown. **Command** `urt gaps grid|stated|contradictions`.
6. **Tests** on T17's corpus and gold matrix: counts per cell; unknown counted apart; stated items keep their quotes; a contradiction found; the wording.
7. `docs/tools/gaps.md`: what a gap here means and does not mean, and what leaves the computer.

## Done when
- the grid counts match hand counts on the corpus;
- stated and inferred gaps never appear in the same list;
- `pnpm test` and `pnpm typecheck` pass.

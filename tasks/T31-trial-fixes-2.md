# T31: Second round of trial fixes

**Suggested tool:** Codex (ChatGPT). Fallback: Claude Code Sonnet.
**Branch:** `task/T31` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/ask-library/`, `packages/core/src/matrix/`, `packages/core/src/reader-explain.ts`, `packages/core/src/grounding/numbers.ts` and `quotes.ts`, and their tests;
- `benchmarks/research/trial-wave2/results-T31/` (new);
- `docs/tools/ask-library.md`, `matrix.md`, `reader.md`, `grounding.md`.

## Why
T29 fixed part of what the real-model trial found. Still open with `gemma4:12b`:
- Ask: q22, q23 and q25 get no answer and q21 is partial. q23 was correct and q25 partial before T29, so both got worse.
- Matrix: Follow-up is missed in 5 of 12 papers.
- Reader: `b` and `e_i` in paper-12 are called "not defined", though the paper defines them.

## Read first
`tasks/reports/T28.md`, `tasks/reports/T29.md`, `benchmarks/research/trial-wave2/README.md`, and the answers in `results-T29/ask/`.

T29's worktree still holds uncommitted work. If the folder exists, look at it with `git -C ../T29 diff`; do not commit there or copy it whole. Its symbol fix is right. Its follow-up column changes are worth weighing. Its `twoPaperCount` in `multi.ts` is **not wanted**: it matches the wording of q22 only.

## The rule for this task
**Fix the cause, never the question.** No code, pattern or prompt may be shaped to one corpus question, title or answer. T32 writes a second corpus that you must not read (`packages/core/test/fixtures/corpus-heldout/`, or the branch `task/T32`). The coordinator runs your work on it before merging.

## Do
1. **Ask, more than one paper.** The per-paper prompt passes on the whole question, and the model says one paper cannot answer it. Turn the question into what is needed *from each paper* first: one model call that returns a sub-question a single paper can answer and the papers it concerns. Then ask that of each paper, and combine as now. Keep every check: each sentence cites a found quote, and code does the sums. If the split fails, fall back to today's path.
2. **Metadata questions.** q23 asks about authors and titles, which are in the library record and not in the passages. Give the model each work's title, authors, year and venue, and let a sentence rest on that record, cited as "library record" and checked in code against it.
3. **Why did q23 and q25 get worse?** Find the cause and say it in your report. q25 also needs a number from a table.
4. **Follow-up column.** Accept a stated period without a number ("one academic year", "enrolment to final exams") when it is copied from the quote. A single survey with no follow-up may say so. Keep digits-and-unit values as they are.
5. **Symbol check.** In `definitionAfter`, the "where ..." clause of the equation's own sentence is skipped whenever the model gave a quote, even a wrong one. Always try it.
6. **Re-run the trial** with the existing scripts, `TRIAL_RESULTS` set to `results-T31`, and a fresh workspace. If Ollama is not running, stop and ask the owner to start it.

## Done when
- at least 4 of the 5 two-paper questions are correct and none is worse than in T28;
- the 20 single-paper questions have at least 18 correct, and the 5 unanswerable ones are still refused;
- Follow-up is missed in at most 2 of 12 papers;
- `a`, `b` and `e_i` are defined and `k` is not;
- each fix has a test whose wording is not from the corpus;
- your report has a T28 / T29 / T31 table, including any target you missed;
- `pnpm test` and `pnpm typecheck` pass.

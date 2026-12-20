# T29: Fixes from the real-model trial

**Suggested tool:** Antigravity with Claude Sonnet. Fallback: Codex, Claude Code Sonnet.
**Branch:** `task/T29` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/ask-library/` and its tests;
- `packages/core/src/matrix/` and its tests;
- `packages/core/src/grounding/` (`numbers.ts`, `quotes.ts`, `index.ts`) and its tests;
- `packages/core/src/reader-explain.ts` and its tests;
- `benchmarks/research/trial-wave2/` (re-run results go in a new `results-T29/` folder beside `results/`);
- the matching `docs/tools/*.md` pages (ask-library, matrix, grounding, reader).

## Why
T28 ran the wave-2 tools on the fictional corpus with `gemma4:12b`. Read `tasks/reports/T28.md` and `benchmarks/research/trial-wave2/README.md` first. Its ranked problems are the work list here.

## Do
1. **Multi-paper questions** (Ask your library): when a question names or needs more than one paper (two titles, "which papers", "combined", "compare", "both"), retrieve and answer per paper in scope, then combine the per-paper answers in a final step whose sentences still cite each paper's quote. Say "not in your library" only when no paper's passages answer. Fixes q22 and q24.
2. **Durations and sizes in words** (matrix): a "number with unit" cell accepts number words ("six weeks", "twelve months") and normalises them to a number and unit, keeping the quote as written. Widen the sample-size retrieval terms (participants, students, pupils, respondents, enrolled, patients, sample of). Fixes 9 of the 15 matrix misses in T28.
3. **Overclaim flag** (grounding): after a quote is found, compare the sentence's main content words (nouns, numbers, named things; a simple stop-word list, no dependency) with its quote and passage. A sentence whose key words are mostly absent is kept but flagged **"check: says more than its quote"**, and the flag is shown wherever kept sentences are shown (ask, matrix cell, reader compare). Write tests from T28's examples (the paper-08 limitation, the paper-04 funding sentence).
4. **Number check skips labels**: "Paper 01", "Table 2", "Figure 3", "Study 4" and similar labels are not numbers to verify.
5. **Symbol check** (reader explain): a symbol counts as defined when the sentence after the equation (or a "where …" clause) defines it, not only text before it. Fixes the paper-12 false "not defined" marks.
6. **Matrix design column**: for a review, "Study design" asks for the design of the paper itself, not of the studies it includes; add that to the column instruction and a test.
7. **Re-run the trial** with the T28 scripts and `gemma4:12b` (if `embeddinggemma` is installed, run the embedding half of search too; do not pull it yourself). Put the results in `benchmarks/research/trial-wave2/results-T29/` and a before/after table in your report.

## Done when
- q22 and q24 are answered; follow-up misses fall from 9 of 12 to at most 2; the overclaim flag fires on T28's two examples and not on correct sentences in the tests;
- the before/after table is in `tasks/reports/T29.md`;
- `pnpm test` and `pnpm typecheck` pass.

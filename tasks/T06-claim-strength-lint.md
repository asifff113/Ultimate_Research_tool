# T06: Claim-strength and statistics lint

**Suggested tool:** Codex. Fallback: Puku AI 2.8.
**Branch:** `task/T06` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/src/claims-lint.ts` (new), `check.ts` (register rules, call the lint), `style.ts` (shared patterns only), `project.ts` (only to add an optional `design` setting), `docs/CHECKS.md`, `packages/core/test/claims-lint.test.ts` (new). **Does not touch** `writer.ts`; the writer's repair pass will reuse the lint in a later task.

## Why
After invented numbers and citations (already prevented), the top reviewer complaints are wrong or incomplete statistics and results stated more strongly than the data allow. One evaluation of AI research agents found 85.5% of data-analysis statements supported but only 57.9% of interpretation statements, with overly strong claims the main weakness (Kosmos, arXiv:2511.02824).

## Read first
`check.ts` (the `RULES` table, `checkDraft`, `Flag`), `style.ts`, `refs.ts` (`significanceConflicts`, `statisticMismatches`: how statistics are already parsed), `writer.ts` (the `Ledger` type: claim types background / method / observation / interpretation / limitation, and their evidence), `docs/CHECKS.md`, `packages/core/test/writing.test.ts` for how drafts are built in tests.

## Do
Add four rules in a new range **URT501-URT5xx**, all deterministic and precision-first (fire on a pattern plus missing evidence, never on a single word):
1. **Verb stronger than the design.** A study design comes from `design:` in `urt.yaml` (new optional setting: `rct`, `experiment`, `quasi-experiment`, `cohort`, `case-control`, `cross-sectional`, `qualitative`, `simulation`, `review`; absent = unknown and the rule stays quiet). Causal verbs ("causes", "leads to", "results in", "drives", "determines", "the effect of X on Y", "X improves Y" on people) in a sentence tied to an observation or interpretation claim, under an observational design, are flagged with a suggested associative rewording ("is associated with", "was linked to"). The design-to-verb map is a table in code, easy to edit; document it in `docs/CHECKS.md` as a tool choice.
2. **"Trend towards significance"** and relatives ("approached significance", "marginally significant", "borderline significant", "nearly significant", "a trend toward", "failed to reach significance but") are flagged. Source: Wood et al., BMJ 2014 (https://pmc.ncbi.nlm.nih.gov/articles/PMC4015863).
3. **A test without its effect size and interval.** A sentence reporting an inferential test (t, F, χ², z, U, p-value) with no effect size (d, g, r, η², OR, RR, HR, mean difference, β) and no 95% CI in the sentence or its table row is flagged; when the table has the interval, the fix offers it as a `{{table.row.col}}` link, as the specificity coach does. "p < .05"-style thresholds where an exact p is available in the table are flagged too. Sources: APA JARS; CONSORT 2010 item 17a.
4. **Limitations missing.** No limitations paragraph in a research genre, or a ledger limitation claim that never reaches the Discussion, is flagged.

For each rule: an entry in `RULES`, a row in `docs/CHECKS.md`, tests with at least three sentences that must fire and three near-misses that must not.

## Done when
- the four rules work in `urt check` output with no change outside the owned files;
- existing tests unchanged and passing; `pnpm test`, `pnpm typecheck` pass;
- report lists the false-positive cases you considered.

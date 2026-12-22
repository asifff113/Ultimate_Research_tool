# T38: The missing common tests in Statistics

**Suggested tool:** Codex (ChatGPT). Fallback: Claude Code Sonnet.
**Branch:** `task/T38` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/src/statistics/`, `packages/core/test/statistics/`, the `statistics` files in `packages/cli/`, `docs/tools/statistics.md`.

## Why
When a paired t test's assumption fails, the tool recommends the Wilcoxon signed-rank test and then says it does not have it. After an ANOVA it says the groups differ but not which ones.

## Read first
`docs/tools/statistics.md`, `tests.ts` (how Mann-Whitney does its exact and approximate p, and how a result carries its assumptions, effect size and warnings), `dist.ts`, `tasks/reports/T19.md`.

## Do
1. **Wilcoxon signed-rank test** for paired data. Exact p for small samples with no ties or zeros; otherwise the normal approximation with tie and continuity corrections. State which was used and how zeros were handled. Effect size: matched-pairs rank-biserial correlation. Also the Hodges-Lehmann estimate with its interval. The paired t test's warning now points to it.
2. **Comparisons after a group test:**
   - after one-way ANOVA: Tukey HSD (Tukey-Kramer for unequal groups);
   - after Welch's ANOVA: Games-Howell;
   - after Kruskal-Wallis: Dunn's test.
   Each pair shows its difference, interval where the method has one, and adjusted p.
3. **Correcting for many tests:** Holm (the default) and Benjamini-Hochberg, for Dunn's test and for a list of p-values the user pastes. Say in plain words what each one controls.
4. **Say how many tests were run.** Post-hoc results always show the number of comparisons and the correction. Never offer the comparisons that happened to be significant on their own.
5. Command, screen, saved results and the plain-language summary, in the same form as the existing tests.

No new dependency: the studentized range distribution is written in `dist.ts`.

## Tests
Pin each method to at least one published worked example or table value, naming the source in the test. For the studentized range, check at least 12 table values over several group counts and degrees of freedom. If you compare with R or SciPy on your own machine, say so; no test may need them.

## Done when
- the published values match to the digits printed;
- identical pairs, all-zero differences, two groups and very small groups each give a clear message, not a wrong number;
- `pnpm test` and `pnpm typecheck` pass.

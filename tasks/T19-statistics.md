# T19: Statistics and meta-analysis

**Suggested tool:** Claude Code Sonnet or Codex. Fallback: Puku Opus 4.8.
**Branch:** `task/T19` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/statistics/` (new), `packages/core/test/statistics/` (new);
- `packages/cli/web/tools/statistics.js`, `packages/cli/src/routes/statistics.ts`, `packages/cli/src/commands/statistics.ts` (all new);
- the `statistics` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/statistics.md` (new).

Shared test lists: add only your own names; the coordinator resolves conflicts.

## Why
Julius runs tests on uploaded data, but it does not show which method it used or check assumptions in a way a reviewer can audit. Ours names every method, checks assumptions, is pinned to published reference values, and writes its results where the writer can cite them as `{{table.row.col}}`.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "Statistics and meta-analysis".
- `packages/core/src/project.ts` and `tables.ts`: how `results/*.csv` become tables the writer cites.
- `figure-*.ts`: how the app already draws figures to SVG (use it for the forest and funnel plots).

## Do
No new dependency. All maths is written here and tested against published values.
1. **Distributions** (`statistics/dist.ts`): normal, t, chi-square and F (CDF and quantile), via the regularised incomplete beta and gamma functions. Test against values from standard tables to at least 1e-6.
2. **Descriptives and tests** on a CSV: mean, SD, median, IQR, n, missing; Welch t-test (default) and Student's t, paired t, Mann-Whitney U, chi-square and Fisher's exact test (2x2), Pearson and Spearman correlation, one-way ANOVA. Each result names the test, the statistic, df, p, an effect size with its CI, and the assumption checks run (normality: Shapiro-Wilk; equal variances: Levene or Brown-Forsythe), with a plain warning when one fails and the alternative test suggested. Never pick a test silently.
3. **Effect sizes for meta-analysis**: log odds ratio, log risk ratio, risk difference, mean difference, standardised mean difference (Hedges' g). The variance form used is named in the API (for example `"MD", variance: "unequal"`). Conversions from median and IQR or range record their method (Wan 2014, Luo 2018 for means, Shi 2020 for SDs).
4. **Meta-analysis**: fixed effect and random effects; tau² by REML (default), DL, PM, ML, SJ, HE; CI method explicit: Wald, HKSJ, or modified HKSJ, and HKSJ is refused for one study. Q, I², H², tau² and its CI (Q-profile), and a prediction interval whose df (k-1 or k-2) is an option. Subgroups and leave-one-out.
5. **Reference tests**: the BCG vaccine data (13 trials, log risk ratio): REML results must match metafor's published output to 1e-4 (estimate, SE, tau², I²). Look up the exact numbers in metafor's documentation for `dat.bcg` and cite where they came from; do not trust remembered numbers. Add a second published example (for example the stroke-unit data) the same way.
6. **Plots**: forest plot (with the pooled diamond and prediction interval) and funnel plot. The funnel plot and Egger's test are refused with fewer than 10 studies, with the reason.
7. **Results for the writer**: each analysis writes a CSV to the project's `results/` (one row per estimate, columns named so `{{metaanalysis.pooled.estimate}}` style references work) and its figure to the figures folder, with a JSON record of the method and options.
8. **Screen**: pick a CSV, pick columns and a test or a meta-analysis, see the result, the assumption checks, and the plot. **Command** `urt statistics describe|test|meta`.
9. **Tests** for every function above, with hand-written data and published values only.
10. `docs/tools/statistics.md`: each method, its default and why, the reference values, and that nothing leaves the computer.

## Done when
- BCG REML matches metafor to 1e-4;
- every result names its method and its assumption checks;
- results land in `results/` and the writer can cite them;
- `pnpm test` and `pnpm typecheck` pass.

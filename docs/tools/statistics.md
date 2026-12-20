# Statistics and meta-analysis

Descriptive statistics and the common tests on a CSV, and a meta-analysis with a forest plot and a funnel plot. You name the method; every result says which method it used, runs the checks that method needs, and says in plain words when a check fails and which test to use instead. Results are saved where the writer can cite them (`{{table.row.column}}`), with the figure and a record of the method and options.

**What leaves your computer:** nothing. All the maths is written in this repository (no statistics package, no model, no website) and runs offline. The only files touched are the ones you tell it to save into a paper's folder.

## Using it

**Screen** (Statistics): choose a paper's `results/` CSV or paste one, read the columns, then pick Describe, Test or Meta-analysis, fill in the columns and run. The result shows the numbers, the assumption checks, the plot and the table that will be saved. "Save to the paper" writes it.

**Command:**

```
urt statistics describe data.csv --columns score,age --by group
urt statistics test data.csv --test welch --value score --group arm --save papers/my-paper
urt statistics meta bcg.csv --measure RR --map a=tpos,b=tneg,c=cpos,d=cneg --label trial --save papers/my-paper
urt statistics convert --n 100 --min 2 --q1 8 --median 12 --q3 17 --max 30
```

`--save <paper folder>` writes `results/<name>.csv`, `results/<name>.json` (the method record), and the figures to `out/figures/`. `--out file.csv` writes the table and figures to a place you choose. The test is never chosen for you: leaving out `--test` lists the tests and what each needs.

## What it writes for the writer

`results/<name>.csv` has one row per estimate; the first column is the row name. The meta-analysis (default name `metaanalysis`) has these rows: `pooled`, `prediction`, `heterogeneity`, `egger` (10 or more studies), `subgroup <name>` and `subgroup difference`, `study <label>`, `without <label>` (leave-one-out). Columns: `estimate`, `se`, `ci_lower`, `ci_upper`, `statistic`, `df`, `p`, `tau2`, `tau2_lower`, `tau2_upper`, `i2`, `h2`, `q`, `q_df`, `q_p`, `k`, `weight`, and for odds and risk ratios `ratio`, `ratio_lower`, `ratio_upper` (the estimate and its interval back on the ratio scale). So `{{metaanalysis.pooled.estimate}}` is the pooled log risk ratio and `{{metaanalysis.pooled.ratio}}` the risk ratio itself; `{{metaanalysis.heterogeneity.i2}}` is I².

A test writes `results/<test>_<value>_by_<group>.csv` (or the name you give) with the row `test` (columns `statistic`, `df`, `df2`, `p`, `estimate`, `estimate_lower`, `estimate_upper`, `effect`, `effect_lower`, `effect_upper`, `n`) and one row per assumption check (for example `shapiro_wilk_a`). Descriptives write one row per variable.

The JSON record next to the table holds the method, every option, the rows left out and why, the assumption checks, the warnings, and where the figures are.

## Descriptives

n, missing (empty or non-numeric cells), mean, SD, standard error, median, quartiles, IQR, minimum and maximum for each numeric column, optionally within the levels of another column. Quartiles use linear interpolation (Hyndman and Fan type 7, the default of R, Excel and NumPy). Text columns get counts and percentages.

## Tests

| Test | Default for | Assumption checks run | If a check fails |
|---|---|---|---|
| **Welch's t test** | two independent groups | Shapiro-Wilk in each group | warning; suggests Mann-Whitney |
| Student's t test | (on request) | Shapiro-Wilk; Brown-Forsythe | suggests Welch (variances) or Mann-Whitney (normality) |
| Paired t test | | Shapiro-Wilk on the differences | warning; notes the Wilcoxon signed-rank test, which is not offered yet |
| Mann-Whitney U | | none needed; says to read it as a median shift only for similar shapes | |
| Pearson correlation | | Shapiro-Wilk on both columns | suggests Spearman |
| Spearman correlation | | | |
| One-way ANOVA | three or more groups | Shapiro-Wilk per group; Brown-Forsythe | suggests Welch's ANOVA or Kruskal-Wallis |
| Welch's ANOVA, Kruskal-Wallis | | Shapiro-Wilk (Welch's) | |
| Chi-square | two categorical variables | all expected counts at least 5 | suggests Fisher (2 x 2) |
| Fisher's exact (2 x 2) | | none needed | |

Why these defaults: Welch's test loses almost nothing when the variances are equal and is right when they are not, so it is the safe default for two groups. The variance check is Brown-Forsythe (Levene's test centred on the median) because it holds up when the data are skewed. A failed check is a warning with the alternative, never a silent switch: the result you asked for is still shown. With small groups the normality check has little power, and the note says so.

Each result gives the test, the statistic, the degrees of freedom, p, an **effect size with its confidence interval**, and for tests of a difference or an association the raw estimate too:

- t tests: Hedges' g (pooled SD, small-sample corrected, large-sample interval of Hedges and Olkin) and the mean difference with a t interval; paired: the same on the differences.
- Mann-Whitney: the rank-biserial correlation, from the probability of superiority with the Hanley-McNeil (1982) interval. The p value is exact when there are no ties and both groups have fewer than 50 values, and a normal approximation with continuity and tie corrections otherwise (the result says which).
- Pearson: r with the Fisher z interval. Spearman: rho with the Bonett-Wright interval; p by the t approximation (rough below 10 pairs, with a warning).
- ANOVA: eta squared with an interval by inverting the non-central F distribution (Steiger and Fouladi); omega squared is in the details. Welch's ANOVA shows the same eta squared from the ordinary sums of squares. Kruskal-Wallis: epsilon squared with a percentile bootstrap interval (2000 resamples, fixed seed, so it is the same every run).
- Chi-square: Cramér's V with an interval from the non-central chi-square; for a 2 x 2 table also the odds ratio with Woolf's interval. Yates' correction is off unless you ask. Fisher: the sample odds ratio with Woolf's interval (R reports the conditional maximum likelihood estimate instead, so the numbers differ slightly); an empty cell adds 0.5 to every cell for the interval only, and the result says so.

The distributions (normal, t, chi-square, F, and the non-central chi-square and F) and the Shapiro-Wilk test (Royston's algorithm AS R94, 3 to 5000 values) are written from the incomplete gamma and beta functions in `packages/core/src/statistics/`. Tests of the distributions use standard table values to 1e-6.

## Meta-analysis

**Effect sizes** (one estimate and sampling variance per study). The variance form is named in the call and the record.

| Measure | Analysed as | Variance |
|---|---|---|
| OR, RR | log odds ratio, log risk ratio (the results also show the ratio) | OR: 1/a + 1/b + 1/c + 1/d. RR: 1/a - 1/n1 + 1/c - 1/n2 |
| RD | risk difference | a b / n1³ + c d / n2³ |
| MD | mean difference, group 1 - group 2 | `unequal` (default): sd1²/n1 + sd2²/n2. `pooled`: pooled variance times (1/n1 + 1/n2) |
| SMD | Hedges' g | large-sample: 1/n1 + 1/n2 + g²/(2(n1 + n2)) (metafor's "LS") |
| GEN | effects you already have | your variance or standard error |

A study with an empty cell in a 2 x 2 table gets 0.5 added to each of its cells (OR and RR; RD only when its variance would be 0), and the result lists which studies. `add` and `addTo` change or switch this off.

**Medians and ranges to means and SDs** (`urt statistics convert`, `meanSdFromSummary`): from the median with the range (S1), the quartiles (S2) or all five numbers (S3). Means by Luo et al. (2018) by default (optimal weights between the median and the mid-range or mid-quartile range), or Wan et al. (2014); SDs by Wan et al. (2014) for S1 and S2 and by Shi et al. (2020) for S3 (or Wan's). The method is recorded with every converted value. These methods assume roughly normal data; a median far from the middle of the quartiles gets a warning.

**Model.** Fixed effect (inverse variance) or random effects. Between-study variance tau² by **REML (default)**, DL, PM, ML, SJ or HE. REML is metafor's default and the one the plan fixes; the others are offered because reviewers ask for them. All six are written out and tested: REML and ML by solving the likelihood equations to machine precision, PM by solving Q = k - 1, DL and HE in closed form, SJ by Sidik and Jonkman's two-step formula (as metafor computes it).

**Confidence interval for the pooled effect** (explicit, default Wald): Wald (normal); **hksj**, the Hartung-Knapp-Sidik-Jonkman interval (t distribution with k - 1 df, variance rescaled by the observed spread of the studies); **hksj-modified**, the same with the rescaling factor never below 1 (so it is never narrower than Wald). HKSJ is refused for one study, and for the fixed-effect model, with the reason. A subgroup of one study falls back to Wald and says so.

**Heterogeneity.** Q with its p value, I² and H² as metafor defines them (from tau² and the typical sampling variance; for the fixed-effect model from Q), I² from Q alone (Higgins and Thompson), tau² with its Q-profile confidence interval (Viechtbauer 2007), and the intervals of tau² carried to I².

**Prediction interval** (random effects): pooled estimate ± t·sqrt(tau² + SE²). The degrees of freedom are an option: **k - 2** (the default, Higgins, Thompson and Spiegelhalter 2009), k - 1 (what metafor uses with the HKSJ interval), or the normal distribution (what metafor uses with the Wald interval). With two studies k - 2 leaves nothing to estimate from; the result says so instead of giving a number. This default is open: the plan says the choice stays an option until it is settled.

**Subgroups**: each subgroup is pooled on its own (its own tau²), with a Q test for the difference between subgroup estimates (G - 1 df, Wald standard errors). **Leave-one-out**: the pooled result with each study left out. **Egger's test** (Egger et al. 1997; regress the standardised effect on precision, t test of the intercept with k - 2 df) and the **funnel plot** need at least 10 studies; with fewer they are refused and the reason is shown.

**Plots.** The forest plot has one row per study (square sized by weight, line = interval), the pooled diamond and the prediction interval as a bar; the funnel plot shows effect against standard error with the 95% limits expected from sampling error alone. Both are plain SVG drawn with the same toolkit as the figures; ratio measures are shown on the ratio scale.

## Reference values

The meta-analysis is pinned, to 1e-4 (the numbers are printed to four decimals), to the output of R's metafor package as published in its documentation. The reference numbers in `packages/core/test/statistics/meta.test.ts` come from these pages, copied from the page and not from memory:

- **BCG vaccine** (`dat.bcg`, 13 trials), log risk ratios, REML: the metadat reference page for `dat.bcg` (https://wviechtb.github.io/metadat/reference/dat.bcg.html). Estimate -0.7145, SE 0.1798, 95% CI -1.0669 to -0.3622, tau² 0.3132, tau 0.5597, I² 92.22%, H² 12.86, Q(12) = 152.2330; back-transformed risk ratio 0.4894 (0.3441 to 0.6962) with prediction interval 0.1546 to 1.5490. The same page's table of effects and variances pins the effect-size code.
- **BCG**, log odds ratios (https://www.metafor-project.org/doku.php/analyses:vanhouwelingen2002, the analysis of van Houwelingen, Arends and Stijnen 2002): equal-effects estimate -0.4361 (SE 0.0423), Q = 163.1649, I² 92.65%; ML tau² 0.3025, estimate -0.7420 (SE 0.1780, CI -1.0907 to -0.3932), I² 91.23%, H² 11.40, prediction interval 0.153 to 1.478; with the Knapp-Hartung interval 0.318 to 0.714 and prediction interval 0.134 to 1.687; the Q-profile interval for tau², 0.1302 to 1.1812.
- **Stroke units** (`dat.normand1999`, 9 studies, length of hospital stay, Normand 1999), https://wviechtb.github.io/metadat/reference/dat.normand1999.html: mean differences, REML: estimate -15.1060 (SE 8.9466), tau² 684.6462, I² 98.97%, H² 97.21, Q(8) = 238.9158; standardised mean differences (Hedges' g), REML: estimate -0.5371 (SE 0.3087), tau² 0.7908, I² 95.49%, H² 22.20, Q(8) = 123.7293.

The conversion formulas are checked against the printed formulas of Wan et al. (2014), Luo et al. (2018) and Shi et al. (2020), and the Shapiro-Wilk code against the 1965 example of Shapiro and Wilk (W = 0.79 for 11 men's weights) and the exact n = 3 case. Tests and distributions use hand-calculated examples and published table values (Fisher's tea-tasting table, p = 34/70, among them). The test data in the repository are numbers only; no third-party text is copied.

## Limits

- Not offered yet: meta-regression, trim-and-fill, multivariate and network meta-analysis, the Wilcoxon signed-rank test, post-hoc comparisons after ANOVA, multiple-testing corrections. Say which you need.
- The Q-profile interval for tau² needs 3 or more studies; the prediction interval needs 3 with k - 2 degrees of freedom.
- tau² is imprecise with few studies. The result warns when there are fewer than 5, and points to the Hartung-Knapp interval.
- p values are shown as 4 decimals, or in exponent form below 0.0001, in the saved table; the writer rounds them.

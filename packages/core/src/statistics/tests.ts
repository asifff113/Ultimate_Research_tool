// Hypothesis tests on plain number arrays. Every result names its test and method, gives the statistic, df, p, an effect
// size with its confidence interval, the assumption checks that were run and, when one failed, a plain warning with the
// alternative test. Nothing here picks a test silently: the caller names the test, and the result says what it did.

import { mean, median, quantile, rank, sd, sum, variance } from "./basic.ts";
import { chiSqSf, fSf, lgamma, ncChiSqCdf, ncFCdf, ncInterval, normalQuantile, normalSf, tQuantile, tTwoSided } from "./dist.ts";
import { shapiroWilk } from "./shapiro.ts";

export interface Interval {
  name: string;
  value: number;
  lower: number | null;
  upper: number | null;
  level: number;
  /** How the interval was made. */
  method: string;
}

export interface AssumptionCheck {
  name: string;
  test: string;
  group?: string;
  statistic: number | null;
  p: number | null;
  /** True when the check did not find a problem, false when it did, null when it could not be run. */
  passed: boolean | null;
  note: string;
}

export interface TestResult {
  test: string;
  /** What exactly was computed, in one or two sentences. */
  method: string;
  statisticName: string;
  /** Null for an exact test that has no test statistic. */
  statistic: number | null;
  df: number | [number, number] | null;
  p: number;
  alpha: number;
  n: number[];
  /** The raw estimate (a mean difference, a correlation, an odds ratio), when it is not the effect size itself. */
  estimate: Interval | null;
  effect: Interval | null;
  assumptions: AssumptionCheck[];
  warnings: string[];
  /** The alternative test to use when an assumption failed. */
  suggestion: string | null;
  details: Record<string, number | string>;
}

export const DEFAULT_ALPHA = 0.05;
const levelOf = (alpha: number) => 1 - alpha;
const zCrit = (alpha: number) => normalQuantile(1 - alpha / 2);
const fmtP = (p: number) => (p < 0.001 ? "< 0.001" : p.toFixed(3));

/** Hedges' small-sample correction J(m), exact form with the gamma function. */
export const hedgesJ = (m: number): number => Math.exp(lgamma(m / 2) - Math.log(Math.sqrt(m / 2)) - lgamma((m - 1) / 2));

const tooFew = (what: string, need: number): never => {
  throw new Error(`${what} needs at least ${need} values in each group.`);
};

// ---------- assumption checks ----------

export interface Group {
  name: string;
  values: number[];
}

/** Shapiro-Wilk on each group. A group of fewer than 3 values, or with all values equal, is reported as not checked. */
export function checkNormality(groups: Group[], alpha = DEFAULT_ALPHA, what = "values"): AssumptionCheck[] {
  return groups.map((g) => {
    const base = { name: "Normality", test: "Shapiro-Wilk", group: g.name };
    if (g.values.length < 3) return { ...base, statistic: null, p: null, passed: null, note: `Only ${g.values.length} value(s): too few to check.` };
    if (g.values.length > 5000) return { ...base, statistic: null, p: null, passed: null, note: "More than 5000 values: the test is not defined." };
    try {
      const r = shapiroWilk(g.values);
      const bad = r.p < alpha;
      return { ...base, statistic: r.w, p: r.p, passed: !bad, note: bad ? `The ${what} do not look normal (p = ${fmtP(r.p)}).` : `No sign of non-normality (p = ${fmtP(r.p)}); with few values this check has little power.` };
    } catch (e) {
      return { ...base, statistic: null, p: null, passed: null, note: (e as Error).message };
    }
  });
}

/** Levene's test of equal variances; with `center: "median"` it is the Brown-Forsythe version (the default, robust to skew). */
export function leveneTest(groups: Group[], center: "median" | "mean" = "median"): { statistic: number; df: [number, number]; p: number; method: string } {
  const z = groups.map((g) => {
    const c = center === "median" ? median(g.values) : mean(g.values);
    return g.values.map((v) => Math.abs(v - c));
  });
  const a = anovaCore(z);
  return { statistic: a.f, df: [a.dfBetween, a.dfWithin], p: a.p, method: center === "median" ? "Brown-Forsythe (Levene's test centred on the median)" : "Levene (centred on the mean)" };
}

export function checkEqualVariance(groups: Group[], alpha = DEFAULT_ALPHA, center: "median" | "mean" = "median"): AssumptionCheck {
  const usable = groups.filter((g) => g.values.length >= 2);
  const base = { name: "Equal variances", test: center === "median" ? "Brown-Forsythe" : "Levene" };
  if (usable.length < 2) return { ...base, statistic: null, p: null, passed: null, note: "Not enough values to compare variances." };
  const r = leveneTest(usable, center);
  const bad = r.p < alpha;
  return { ...base, statistic: r.statistic, p: r.p, passed: !bad, note: bad ? `The groups' variances differ (p = ${fmtP(r.p)}).` : `No sign that the variances differ (p = ${fmtP(r.p)}).` };
}

function warnFrom(checks: AssumptionCheck[]): string[] {
  return checks.filter((c) => c.passed === false).map((c) => `${c.name}${c.group ? ` (${c.group})` : ""}: ${c.note}`);
}

// ---------- t tests ----------

function twoSampleEffect(x: number[], y: number[], alpha: number): Interval {
  const n1 = x.length;
  const n2 = y.length;
  const m = n1 + n2 - 2;
  const sp = Math.sqrt(((n1 - 1) * variance(x) + (n2 - 1) * variance(y)) / m);
  const g = hedgesJ(m) * ((mean(x) - mean(y)) / sp);
  const se = Math.sqrt((n1 + n2) / (n1 * n2) + (g * g) / (2 * (n1 + n2)));
  const z = zCrit(alpha);
  return { name: "Hedges' g", value: g, lower: g - z * se, upper: g + z * se, level: levelOf(alpha), method: "mean difference over the pooled SD, small-sample corrected; large-sample normal interval (Hedges & Olkin)" };
}

export interface TwoGroupOptions {
  alpha?: number;
}

/** Welch's t test (unequal variances): the default for two independent groups. */
export function welchT(x: number[], y: number[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  if (x.length < 2 || y.length < 2) tooFew("The t test", 2);
  const v1 = variance(x) / x.length;
  const v2 = variance(y) / y.length;
  const se = Math.sqrt(v1 + v2);
  const diff = mean(x) - mean(y);
  const t = diff / se;
  const df = (v1 + v2) ** 2 / (v1 ** 2 / (x.length - 1) + v2 ** 2 / (y.length - 1));
  const crit = tQuantile(1 - alpha / 2, df);
  const assumptions = checkNormality([{ name: "group 1", values: x }, { name: "group 2", values: y }], alpha);
  const warnings = warnFrom(assumptions);
  const small = Math.min(x.length, y.length) < 30;
  return {
    test: "Welch's t test",
    method: "Two-sided t test for two independent groups that does not assume equal variances; degrees of freedom by the Welch-Satterthwaite formula.",
    statisticName: "t",
    statistic: t,
    df,
    p: tTwoSided(t, df),
    alpha,
    n: [x.length, y.length],
    estimate: { name: "Mean difference (group 1 - group 2)", value: diff, lower: diff - crit * se, upper: diff + crit * se, level: levelOf(alpha), method: "t interval with the Welch degrees of freedom" },
    effect: twoSampleEffect(x, y, alpha),
    assumptions,
    warnings,
    suggestion: warnings.length ? `The Mann-Whitney U test does not assume normal data.${small ? "" : " (Both groups have 30 or more values, where the t test is usually robust: look at the data before switching.)"}` : null,
    details: { meanGroup1: mean(x), meanGroup2: mean(y), sdGroup1: sd(x), sdGroup2: sd(y) },
  };
}

/** Student's t test (equal variances assumed), with the Brown-Forsythe check on the assumption. */
export function studentT(x: number[], y: number[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  if (x.length < 2 || y.length < 2) tooFew("The t test", 2);
  const df = x.length + y.length - 2;
  const sp2 = ((x.length - 1) * variance(x) + (y.length - 1) * variance(y)) / df;
  const se = Math.sqrt(sp2 * (1 / x.length + 1 / y.length));
  const diff = mean(x) - mean(y);
  const t = diff / se;
  const crit = tQuantile(1 - alpha / 2, df);
  const groups = [{ name: "group 1", values: x }, { name: "group 2", values: y }];
  const assumptions = [...checkNormality(groups, alpha), checkEqualVariance(groups, alpha)];
  const warnings = warnFrom(assumptions);
  const varFailed = assumptions.some((a) => a.name === "Equal variances" && a.passed === false);
  const normFailed = assumptions.some((a) => a.name === "Normality" && a.passed === false);
  return {
    test: "Student's t test",
    method: "Two-sided t test for two independent groups assuming equal variances (pooled variance).",
    statisticName: "t",
    statistic: t,
    df,
    p: tTwoSided(t, df),
    alpha,
    n: [x.length, y.length],
    estimate: { name: "Mean difference (group 1 - group 2)", value: diff, lower: diff - crit * se, upper: diff + crit * se, level: levelOf(alpha), method: "t interval with the pooled variance" },
    effect: twoSampleEffect(x, y, alpha),
    assumptions,
    warnings,
    suggestion: varFailed ? "Welch's t test does not assume equal variances." + (normFailed ? " If the data are also not normal, use the Mann-Whitney U test." : "") : normFailed ? "The Mann-Whitney U test does not assume normal data." : null,
    details: { pooledSd: Math.sqrt(sp2) },
  };
}

/** Paired t test on the differences x - y (equal length, matched by position). */
export function pairedT(x: number[], y: number[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  if (x.length !== y.length) throw new Error("A paired test needs the same number of values in both columns (one pair per row).");
  const n = x.length;
  if (n < 2) tooFew("The paired t test", 2);
  const d = x.map((v, i) => v - y[i]!);
  const md = mean(d);
  const sdd = sd(d);
  const se = sdd / Math.sqrt(n);
  const t = md / se;
  const df = n - 1;
  const crit = tQuantile(1 - alpha / 2, df);
  const assumptions = checkNormality([{ name: "differences", values: d }], alpha, "differences");
  const warnings = warnFrom(assumptions);
  const g = hedgesJ(df) * (md / sdd);
  const seg = Math.sqrt(1 / n + (g * g) / (2 * n));
  const z = zCrit(alpha);
  return {
    test: "Paired t test",
    method: "Two-sided t test on the within-pair differences (first column minus second).",
    statisticName: "t",
    statistic: t,
    df,
    p: tTwoSided(t, df),
    alpha,
    n: [n],
    estimate: { name: "Mean difference", value: md, lower: md - crit * se, upper: md + crit * se, level: levelOf(alpha), method: "t interval" },
    effect: { name: "Hedges' g (paired, standardised by the SD of the differences)", value: g, lower: g - z * seg, upper: g + z * seg, level: levelOf(alpha), method: "small-sample corrected d_z; large-sample normal interval" },
    assumptions,
    warnings,
    suggestion: warnings.length ? "A rank-based paired test (the Wilcoxon signed-rank test) does not assume normal differences; this tool does not offer it yet." : null,
    details: { sdDifferences: sdd },
  };
}

// ---------- Mann-Whitney ----------

/** Counts of the Mann-Whitney U statistic for sample sizes m, n with no ties: counts[u] = number of arrangements. */
function mannWhitneyCounts(m: number, n: number): number[] {
  // f(m, n)[u] = f(m - 1, n)[u - n] + f(m, n - 1)[u]; rolled over m.
  let prev: number[][] = Array.from({ length: n + 1 }, () => [1]); // m = 0
  for (let i = 1; i <= m; i++) {
    const cur: number[][] = [[1]]; // n = 0
    for (let j = 1; j <= n; j++) {
      const size = i * j + 1;
      const row = new Array<number>(size).fill(0);
      const a = prev[j]!;
      const b = cur[j - 1]!;
      for (let u = 0; u < size; u++) row[u] = (u >= j ? (a[u - j] ?? 0) : 0) + (b[u] ?? 0);
      cur.push(row);
    }
    prev = cur;
  }
  return prev[n]!;
}

export interface MannWhitneyOptions extends TwoGroupOptions {
  /** Force the normal approximation even when the exact distribution could be used. */
  approximate?: boolean;
}

export function mannWhitney(x: number[], y: number[], o: MannWhitneyOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  const n1 = x.length;
  const n2 = y.length;
  if (n1 < 1 || n2 < 1) tooFew("The Mann-Whitney U test", 1);
  const { ranks, ties } = rank([...x, ...y]);
  const r1 = sum(ranks.slice(0, n1));
  const u = r1 - (n1 * (n1 + 1)) / 2;
  const N = n1 + n2;
  const exact = !o.approximate && ties.length === 0 && n1 < 50 && n2 < 50;
  let p: number;
  let method: string;
  let z: number | null = null;
  if (exact) {
    const counts = mannWhitneyCounts(n1, n2);
    const total = sum(counts);
    let lower = 0;
    for (let k = 0; k <= u; k++) lower += counts[k] ?? 0;
    let upper = 0;
    for (let k = u; k < counts.length; k++) upper += counts[k] ?? 0;
    p = Math.min(1, (2 * Math.min(lower, upper)) / total);
    method = "Mann-Whitney U test (Wilcoxon rank-sum), exact two-sided p from the permutation distribution (no ties).";
  } else {
    const tieTerm = sum(ties.map((t) => t ** 3 - t)) / (N * (N - 1));
    const sigma = Math.sqrt((n1 * n2 / 12) * (N + 1 - tieTerm));
    const centred = u - (n1 * n2) / 2;
    z = (centred - Math.sign(centred) * 0.5) / sigma;
    p = Math.min(1, 2 * normalSf(Math.abs(z)));
    method = `Mann-Whitney U test (Wilcoxon rank-sum), normal approximation with continuity correction${ties.length ? " and tie correction" : ""}.`;
  }
  // Effect: probability of superiority A = U / (n1 n2), shown as the rank-biserial correlation 2A - 1.
  const A = u / (n1 * n2);
  const q1 = A / (2 - A);
  const q2 = (2 * A * A) / (1 + A);
  const se = Math.sqrt(Math.max(0, (A * (1 - A) + (n1 - 1) * (q1 - A * A) + (n2 - 1) * (q2 - A * A)) / (n1 * n2)));
  const zc = zCrit(alpha);
  const clip = (v: number) => Math.max(-1, Math.min(1, v));
  const assumptions: AssumptionCheck[] = [
    { name: "Shape", test: "none run", statistic: null, p: null, passed: null, note: "The test compares whole distributions. Read it as a difference in medians only if the two groups have a similar shape." },
  ];
  return {
    test: "Mann-Whitney U test",
    method,
    statisticName: "U (group 1)",
    statistic: u,
    df: null,
    p,
    alpha,
    n: [n1, n2],
    estimate: { name: "Probability that a value of group 1 exceeds one of group 2", value: A, lower: Math.max(0, A - zc * se), upper: Math.min(1, A + zc * se), level: levelOf(alpha), method: "Hanley-McNeil (1982) standard error of the area under the curve, normal interval" },
    effect: { name: "Rank-biserial correlation", value: clip(2 * A - 1), lower: clip(2 * (A - zc * se) - 1), upper: clip(2 * (A + zc * se) - 1), level: levelOf(alpha), method: "2A - 1 from the probability of superiority A, Hanley-McNeil interval" },
    assumptions,
    warnings: ties.length && n1 < 50 && n2 < 50 && !o.approximate ? ["Ties in the data: the exact p value is not defined, so the normal approximation was used."] : [],
    suggestion: null,
    details: { medianGroup1: median(x), medianGroup2: median(y), ...(z === null ? {} : { z }) },
  };
}

// ---------- correlation ----------

function fisherInterval(r: number, n: number, se: number, alpha: number, name: string, method: string): Interval {
  if (n <= 3 || Math.abs(r) >= 1) return { name, value: r, lower: null, upper: null, level: levelOf(alpha), method: `${method} (not defined for this case)` };
  const z = Math.atanh(r);
  const c = zCrit(alpha);
  return { name, value: r, lower: Math.tanh(z - c * se), upper: Math.tanh(z + c * se), level: levelOf(alpha), method };
}

function correlationP(r: number, n: number): { t: number; p: number } {
  const t = r * Math.sqrt((n - 2) / Math.max(1e-300, 1 - r * r));
  return { t, p: Math.abs(r) >= 1 ? 0 : tTwoSided(t, n - 2) };
}

function pearsonR(x: number[], y: number[]): number {
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i]! - mx) * (y[i]! - my);
    sxx += (x[i]! - mx) ** 2;
    syy += (y[i]! - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

export function pearson(x: number[], y: number[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  if (x.length !== y.length) throw new Error("Correlation needs the same number of values in both columns (one pair per row).");
  const n = x.length;
  if (n < 3) tooFew("A correlation", 3);
  const r = pearsonR(x, y);
  if (!Number.isFinite(r)) throw new Error("A column is constant, so the correlation is not defined.");
  const { t, p } = correlationP(r, n);
  const assumptions = checkNormality([{ name: "column 1", values: x }, { name: "column 2", values: y }], alpha);
  const warnings = warnFrom(assumptions);
  return {
    test: "Pearson correlation",
    method: "Pearson product-moment correlation; two-sided t test with n - 2 degrees of freedom; Fisher z interval. Measures a straight-line relationship only.",
    statisticName: "t",
    statistic: t,
    df: n - 2,
    p,
    alpha,
    n: [n],
    estimate: null,
    effect: fisherInterval(r, n, 1 / Math.sqrt(n - 3), alpha, "Pearson r", "Fisher z transformation, standard error 1/sqrt(n - 3)"),
    assumptions,
    warnings,
    suggestion: warnings.length ? "The Spearman rank correlation does not assume normal data and also picks up curved but steadily rising relationships." : null,
    details: { rSquared: r * r },
  };
}

export function spearman(x: number[], y: number[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  if (x.length !== y.length) throw new Error("Correlation needs the same number of values in both columns (one pair per row).");
  const n = x.length;
  if (n < 3) tooFew("A correlation", 3);
  const rho = pearsonR(rank(x).ranks, rank(y).ranks);
  if (!Number.isFinite(rho)) throw new Error("A column is constant, so the correlation is not defined.");
  const { t, p } = correlationP(rho, n);
  const tied = rank(x).ties.length > 0 || rank(y).ties.length > 0;
  return {
    test: "Spearman rank correlation",
    method: "Pearson correlation of the average ranks (ties share the mean rank); two-sided p by the t approximation with n - 2 degrees of freedom; Bonett-Wright (2000) interval.",
    statisticName: "t",
    statistic: t,
    df: n - 2,
    p,
    alpha,
    n: [n],
    estimate: null,
    effect: fisherInterval(rho, n, Math.sqrt((1 + (rho * rho) / 2) / (n - 3)), alpha, "Spearman rho", "Fisher z with the Bonett-Wright standard error sqrt((1 + rho^2/2)/(n - 3))"),
    assumptions: [{ name: "Monotone relationship", test: "none run", statistic: null, p: null, passed: null, note: "Look at a scatter plot: Spearman's rho describes a steadily rising or falling relationship." }],
    warnings: n < 10 ? ["Fewer than 10 pairs: the t approximation for the p value is rough."] : tied ? [] : [],
    suggestion: null,
    details: {},
  };
}

// ---------- one-way ANOVA, Welch's ANOVA, Kruskal-Wallis ----------

function anovaCore(groups: number[][]): { f: number; dfBetween: number; dfWithin: number; p: number; ssBetween: number; ssWithin: number; N: number } {
  const k = groups.length;
  const N = sum(groups.map((g) => g.length));
  const grand = sum(groups.map((g) => sum(g))) / N;
  const ssBetween = sum(groups.map((g) => g.length * (mean(g) - grand) ** 2));
  const ssWithin = sum(groups.map((g) => sum(g.map((v) => (v - mean(g)) ** 2))));
  const dfBetween = k - 1;
  const dfWithin = N - k;
  const f = ssBetween / dfBetween / (ssWithin / dfWithin);
  return { f, dfBetween, dfWithin, p: Number.isFinite(f) ? fSf(f, dfBetween, dfWithin) : ssBetween === 0 ? 1 : 0, ssBetween, ssWithin, N };
}

function needGroups(groups: Group[], minEach: number, what: string) {
  if (groups.length < 2) throw new Error(`${what} needs at least 2 groups.`);
  for (const g of groups) if (g.values.length < minEach) throw new Error(`${what} needs at least ${minEach} values in each group; "${g.name}" has ${g.values.length}.`);
}

/** Eta squared and its confidence interval from the non-central F distribution (Steiger & Fouladi 1997). */
function etaSquared(f: number, df1: number, df2: number, N: number, alpha: number): Interval {
  const value = (f * df1) / (f * df1 + df2);
  const { lower, upper } = ncInterval((lambda) => ncFCdf(f, df1, df2, lambda), levelOf(alpha));
  const eta = (l: number) => l / (l + N);
  return { name: "Eta squared", value, lower: eta(lower), upper: eta(upper), level: levelOf(alpha), method: "inversion of the non-central F distribution (Steiger & Fouladi); eta squared tends to overstate the population effect, omega squared is in the details" };
}

export function oneWayAnova(groups: Group[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  needGroups(groups, 2, "One-way ANOVA");
  const a = anovaCore(groups.map((g) => g.values));
  const assumptions = [...checkNormality(groups, alpha), checkEqualVariance(groups, alpha)];
  const warnings = warnFrom(assumptions);
  const varFailed = assumptions.some((c) => c.name === "Equal variances" && c.passed === false);
  const normFailed = assumptions.some((c) => c.name === "Normality" && c.passed === false);
  const msw = a.ssWithin / a.dfWithin;
  return {
    test: "One-way ANOVA",
    method: "F test that all group means are equal, assuming equal variances (ordinary sums of squares). A significant result says some group differs, not which.",
    statisticName: "F",
    statistic: a.f,
    df: [a.dfBetween, a.dfWithin],
    p: a.p,
    alpha,
    n: groups.map((g) => g.values.length),
    estimate: null,
    effect: etaSquared(a.f, a.dfBetween, a.dfWithin, a.N, alpha),
    assumptions,
    warnings,
    suggestion: varFailed ? "Welch's ANOVA does not assume equal variances." + (normFailed ? " If the data are also not normal, use the Kruskal-Wallis test." : "") : normFailed ? "The Kruskal-Wallis test does not assume normal data." : null,
    details: { omegaSquared: Math.max(0, (a.ssBetween - a.dfBetween * msw) / (a.ssBetween + a.ssWithin + msw)) },
  };
}

export function welchAnova(groups: Group[], o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  needGroups(groups, 2, "Welch's ANOVA");
  const k = groups.length;
  const w = groups.map((g) => g.values.length / variance(g.values));
  const W = sum(w);
  const mw = sum(groups.map((g, i) => w[i]! * mean(g.values))) / W;
  const A = sum(groups.map((g, i) => w[i]! * (mean(g.values) - mw) ** 2)) / (k - 1);
  const lam = sum(groups.map((g, i) => (1 - w[i]! / W) ** 2 / (g.values.length - 1)));
  const f = A / (1 + (2 * (k - 2) * lam) / (k * k - 1));
  const df2 = (k * k - 1) / (3 * lam);
  const classic = anovaCore(groups.map((g) => g.values));
  const assumptions = checkNormality(groups, alpha);
  const warnings = warnFrom(assumptions);
  return {
    test: "Welch's ANOVA",
    method: "Welch (1951) F test of equal means that does not assume equal variances. A significant result says some group differs, not which.",
    statisticName: "F",
    statistic: f,
    df: [k - 1, df2],
    p: fSf(f, k - 1, df2),
    alpha,
    n: groups.map((g) => g.values.length),
    estimate: null,
    effect: { ...etaSquared(classic.f, classic.dfBetween, classic.dfWithin, classic.N, alpha), name: "Eta squared (from the ordinary sums of squares)" },
    assumptions,
    warnings,
    suggestion: warnings.length ? "The Kruskal-Wallis test does not assume normal data." : null,
    details: {},
  };
}

/** A small deterministic random generator (mulberry32), so a bootstrap interval is the same on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function kruskalH(groups: number[][]): { h: number; df: number; tieCorrected: boolean } {
  const all = groups.flat();
  const N = all.length;
  const { ranks, ties } = rank(all);
  let pos = 0;
  let s = 0;
  for (const g of groups) {
    s += sum(ranks.slice(pos, pos + g.length)) ** 2 / g.length;
    pos += g.length;
  }
  const h0 = (12 / (N * (N + 1))) * s - 3 * (N + 1);
  const c = 1 - sum(ties.map((t) => t ** 3 - t)) / (N ** 3 - N);
  return { h: c > 0 ? h0 / c : 0, df: groups.length - 1, tieCorrected: ties.length > 0 };
}

export function kruskalWallis(groups: Group[], o: TwoGroupOptions & { bootstrap?: number } = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  needGroups(groups, 1, "The Kruskal-Wallis test");
  const data = groups.map((g) => g.values);
  const N = sum(data.map((g) => g.length));
  const { h, df, tieCorrected } = kruskalH(data);
  const epsilon = (hv: number) => Math.max(0, Math.min(1, hv / (N - 1)));
  // Epsilon squared (Tomczak & Tomczak 2014) has no closed-form interval: use a percentile bootstrap with a fixed seed.
  const B = o.bootstrap ?? 2000;
  const rnd = prng(20240101);
  const boots: number[] = [];
  for (let b = 0; b < B; b++) {
    const res = data.map((g) => g.map(() => g[Math.floor(rnd() * g.length)]!));
    boots.push(epsilon(kruskalH(res).h));
  }
  boots.sort((a, b) => a - b);
  const assumptions: AssumptionCheck[] = [{ name: "Shape", test: "none run", statistic: null, p: null, passed: null, note: "The test compares whole distributions. Read it as a difference in medians only if the groups have a similar shape." }];
  return {
    test: "Kruskal-Wallis test",
    method: `Rank-based test that the groups come from the same distribution${tieCorrected ? ", with tie correction" : ""}; p from the chi-square approximation with k - 1 degrees of freedom (rough when groups have fewer than 5 values).`,
    statisticName: "H",
    statistic: h,
    df,
    p: chiSqSf(h, df),
    alpha,
    n: data.map((g) => g.length),
    estimate: null,
    effect: { name: "Epsilon squared", value: epsilon(h), lower: quantile(boots, alpha / 2), upper: quantile(boots, 1 - alpha / 2), level: levelOf(alpha), method: `H / (N - 1); percentile bootstrap interval, ${B} resamples, fixed seed` },
    assumptions,
    warnings: data.some((g) => g.length < 5) ? ["A group has fewer than 5 values: the chi-square approximation for the p value is rough."] : [],
    suggestion: null,
    details: Object.fromEntries(groups.map((g) => [`median ${g.name}`, median(g.values)])),
  };
}

// ---------- tables: chi-square and Fisher ----------

export interface CrossTab {
  rows: string[];
  cols: string[];
  /** counts[row][col] */
  counts: number[][];
}

/** Counts of each pair of categories; empty values must already be removed. */
export function crossTab(a: string[], b: string[]): CrossTab {
  const rows = [...new Set(a)].sort();
  const cols = [...new Set(b)].sort();
  const counts = rows.map(() => cols.map(() => 0));
  a.forEach((v, i) => {
    counts[rows.indexOf(v)]![cols.indexOf(b[i]!)]!++;
  });
  return { rows, cols, counts };
}

function woolf(a: number, b: number, c: number, d: number, alpha: number): Interval {
  const zero = a === 0 || b === 0 || c === 0 || d === 0;
  const [A, B, C, D] = zero ? [a + 0.5, b + 0.5, c + 0.5, d + 0.5] : [a, b, c, d];
  const lor = Math.log((A * D) / (B * C));
  const se = Math.sqrt(1 / A + 1 / B + 1 / C + 1 / D);
  const z = zCrit(alpha);
  return { name: "Odds ratio", value: (A * D) / (B * C), lower: Math.exp(lor - z * se), upper: Math.exp(lor + z * se), level: levelOf(alpha), method: `sample odds ratio with Woolf's logit interval${zero ? "; 0.5 added to every cell because a cell is empty" : ""}` };
}

export interface ChiSquareOptions extends TwoGroupOptions {
  /** Yates' continuity correction, for 2 x 2 tables only. Off by default. */
  yates?: boolean;
}

export function chiSquare(table: CrossTab, o: ChiSquareOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  const r = table.rows.length;
  const c = table.cols.length;
  if (r < 2 || c < 2) throw new Error("A chi-square test needs at least 2 categories in each variable.");
  const rowSum = table.counts.map((row) => sum(row));
  const colSum = table.cols.map((_, j) => sum(table.counts.map((row) => row[j]!)));
  const N = sum(rowSum);
  const expected = table.counts.map((row, i) => row.map((_, j) => (rowSum[i]! * colSum[j]!) / N));
  const is22 = r === 2 && c === 2;
  const yates = !!o.yates && is22;
  let chi = 0;
  let chiPlain = 0;
  table.counts.forEach((row, i) =>
    row.forEach((obs, j) => {
      const e = expected[i]![j]!;
      const dev = Math.abs(obs - e);
      chiPlain += (obs - e) ** 2 / e;
      chi += (yates ? Math.max(0, dev - Math.min(0.5, dev)) ** 2 : dev ** 2) / e;
    }),
  );
  const df = (r - 1) * (c - 1);
  const m = Math.min(r - 1, c - 1);
  const { lower, upper } = ncInterval((lambda) => ncChiSqCdf(chiPlain, df, lambda), levelOf(alpha));
  const v = (l: number) => Math.min(1, Math.sqrt(l / (N * m)));
  const flat = expected.flat();
  const low = flat.filter((e) => e < 5).length;
  const assumptions: AssumptionCheck[] = [
    { name: "Expected counts", test: "all expected counts at least 5", statistic: Math.min(...flat), p: null, passed: low === 0, note: low === 0 ? "Every expected count is at least 5." : `${low} of ${flat.length} expected counts are below 5 (smallest ${Math.min(...flat).toFixed(2)}): the chi-square approximation is unreliable.` },
  ];
  return {
    test: "Chi-square test of independence",
    method: `Pearson chi-square test of independence${yates ? " with Yates' continuity correction" : ""}; p from the chi-square distribution with (rows - 1)(columns - 1) degrees of freedom.`,
    statisticName: "chi-square",
    statistic: chi,
    df,
    p: chiSqSf(chi, df),
    alpha,
    n: [N],
    estimate: is22 ? woolf(table.counts[0]![0]!, table.counts[0]![1]!, table.counts[1]![0]!, table.counts[1]![1]!, alpha) : null,
    effect: { name: "Cramer's V", value: Math.sqrt(chiPlain / (N * m)), lower: v(lower), upper: v(upper), level: levelOf(alpha), method: "from the uncorrected chi-square; interval by inversion of the non-central chi-square (V squared = lambda / (N min(r - 1, c - 1)))" },
    assumptions,
    warnings: warnFrom(assumptions),
    suggestion: low ? (is22 ? "Fisher's exact test does not rely on large expected counts." : "Combine sparse categories, or collect more data; Fisher's exact test is offered for 2 x 2 tables only.") : null,
    details: { smallestExpected: Math.min(...flat) },
  };
}

const lchoose = (n: number, k: number): number => lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1);

/** Fisher's exact test for a 2 x 2 table [[a, b], [c, d]]: two-sided p sums every table at most as likely as the observed one. */
export function fisherExact(a: number, b: number, c: number, d: number, o: TwoGroupOptions = {}): TestResult {
  const alpha = o.alpha ?? DEFAULT_ALPHA;
  if ([a, b, c, d].some((v) => !Number.isInteger(v) || v < 0)) throw new Error("Fisher's exact test needs whole-number counts.");
  const r1 = a + b;
  const r2 = c + d;
  const c1 = a + c;
  const N = r1 + r2;
  if (N === 0) throw new Error("The table is empty.");
  const logP = (x: number) => lchoose(r1, x) + lchoose(r2, c1 - x) - lchoose(N, c1);
  const lo = Math.max(0, c1 - r2);
  const hi = Math.min(r1, c1);
  const pObs = Math.exp(logP(a));
  let p = 0;
  for (let x = lo; x <= hi; x++) {
    const px = Math.exp(logP(x));
    if (px <= pObs * (1 + 1e-7)) p += px;
  }
  return {
    test: "Fisher's exact test",
    method: "Exact two-sided test on a 2 x 2 table (hypergeometric distribution); the p value adds every table at most as likely as the observed one. The odds ratio shown is the sample odds ratio, not the conditional maximum likelihood estimate that R reports.",
    statisticName: "none (exact test)",
    statistic: null,
    df: null,
    p: Math.min(1, p),
    alpha,
    n: [N],
    estimate: null,
    effect: woolf(a, b, c, d, alpha),
    assumptions: [{ name: "Counts", test: "none needed", statistic: null, p: null, passed: null, note: "An exact test: it does not need large expected counts." }],
    warnings: [],
    suggestion: null,
    details: {},
  };
}

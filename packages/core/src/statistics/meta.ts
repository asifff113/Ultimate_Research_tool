// Meta-analysis of one effect size per study: fixed-effect and random-effects models, six estimators of the
// between-study variance tau^2, three ways to build the confidence interval, heterogeneity, a prediction interval,
// subgroups, leave-one-out and Egger's test. The definitions follow Viechtbauer's metafor package (J Stat Softw 2010) and
// are pinned to its published output in test/statistics/meta.test.ts.

import { chiSqQuantile, chiSqSf, normalQuantile, tQuantile, tTwoSided, normalSf } from "./dist.ts";

export type TauMethod = "REML" | "DL" | "PM" | "ML" | "SJ" | "HE";
export const TAU_METHODS: TauMethod[] = ["REML", "DL", "PM", "ML", "SJ", "HE"];
/** wald: normal interval. hksj: Hartung-Knapp-Sidik-Jonkman, t interval with a rescaled variance. hksj-modified: the same, but the rescaling factor is never below 1. */
export type CiMethod = "wald" | "hksj" | "hksj-modified";
export const CI_METHODS: CiMethod[] = ["wald", "hksj", "hksj-modified"];
/** Degrees of freedom of the prediction interval: k - 2 (Higgins et al. 2009), k - 1 (what metafor uses with the HKSJ interval), or "z" for the normal distribution (what metafor uses with the Wald interval). */
export type PredictionDf = "k-2" | "k-1" | "z";

export interface MetaStudy {
  label: string;
  yi: number;
  vi: number;
  subgroup?: string;
}

export interface MetaOptions {
  model: "fixed" | "random";
  /** Estimator of tau^2 for the random-effects model. Default REML. */
  tauMethod?: TauMethod;
  /** Default wald. */
  ci?: CiMethod;
  /** Default 0.95. */
  level?: number;
  /** Default k-2. */
  predictionDf?: PredictionDf;
}

export interface StudyRow {
  label: string;
  subgroup?: string;
  yi: number;
  vi: number;
  se: number;
  ciLower: number;
  ciUpper: number;
  /** Share of the total weight in this model, in percent. */
  weight: number;
}

export interface MetaResult {
  model: "fixed" | "random";
  tauMethod: TauMethod | null;
  ciMethod: CiMethod;
  level: number;
  k: number;
  studies: StudyRow[];
  estimate: number;
  se: number;
  ciLower: number;
  ciUpper: number;
  statisticName: "z" | "t";
  statistic: number;
  df: number | null;
  p: number;
  /** Heterogeneity. */
  q: number;
  qDf: number;
  qP: number;
  tau2: number;
  tau2Lower: number | null;
  tau2Upper: number | null;
  tau: number;
  /** I-squared in percent, as metafor defines it: tau^2 over tau^2 plus the typical sampling variance (for the fixed-effect model, from Q). */
  i2: number;
  i2Lower: number | null;
  i2Upper: number | null;
  h2: number;
  /** Higgins & Thompson's I-squared from Q alone, in percent. */
  i2Q: number;
  predictionInterval: { lower: number; upper: number; df: number | null; method: string } | null;
  warnings: string[];
  /** The methods used, in words. */
  method: string;
}

const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);

function validate(studies: MetaStudy[]) {
  if (!studies.length) throw new Error("A meta-analysis needs at least one study.");
  studies.forEach((s, i) => {
    if (!Number.isFinite(s.yi)) throw new Error(`Study ${i + 1} (${s.label}): the effect is not a number.`);
    if (!(s.vi > 0) || !Number.isFinite(s.vi)) throw new Error(`Study ${i + 1} (${s.label}): the sampling variance must be a positive number.`);
  });
}

/** Weighted mean and Q for the weights 1/(v + tau2). */
function pooled(y: number[], v: number[], tau2: number) {
  const w = v.map((x) => 1 / (x + tau2));
  const sw = sum(w);
  const mu = sum(w.map((wi, i) => wi * y[i]!)) / sw;
  const q = sum(w.map((wi, i) => wi * (y[i]! - mu) ** 2));
  return { w, sw, mu, q };
}

/** Finds the root of a decreasing function f on [0, inf) by bisection; returns 0 when f(0) <= 0. */
function rootDecreasing(f: (t: number) => number): number {
  if (f(0) <= 0) return 0;
  let hi = 1;
  while (f(hi) > 0 && hi < 1e12) hi *= 2;
  let lo = 0;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-15 * Math.max(1, hi)) break;
  }
  return (lo + hi) / 2;
}

/** The six estimators of tau^2 (truncated at 0). */
export function estimateTau2(y: number[], v: number[], method: TauMethod): number {
  const k = y.length;
  if (k < 2) return 0;
  const ybar = sum(y) / k;
  const ss = sum(y.map((x) => (x - ybar) ** 2));
  const vbar = sum(v) / k;
  switch (method) {
    case "HE":
      return Math.max(0, ss / (k - 1) - vbar);
    case "DL": {
      const { sw, q } = pooled(y, v, 0);
      const sw2 = sum(v.map((x) => 1 / (x * x)));
      return Math.max(0, (q - (k - 1)) / (sw - sw2 / sw));
    }
    case "SJ": {
      const t0 = ss / k;
      if (t0 === 0) return 0;
      return (t0 * pooled(y, v, t0).q) / (k - 1);
    }
    case "PM":
      return rootDecreasing((t) => pooled(y, v, t).q - (k - 1));
    case "ML":
    case "REML": {
      const f = (t: number) => {
        const { w, sw, mu } = pooled(y, v, t);
        const sw2 = sum(w.map((x) => x * x));
        const score = sum(w.map((wi, i) => wi * wi * (y[i]! - mu) ** 2)) - sw;
        return method === "REML" ? score + sw2 / sw : score;
      };
      return rootDecreasing(f);
    }
  }
}

/** Q-profile confidence interval for tau^2 (Viechtbauer 2007). Returns null bounds when the data cannot support one. */
export function tau2Interval(y: number[], v: number[], level = 0.95): { lower: number; upper: number } {
  const k = y.length;
  const a = (1 - level) / 2;
  const qLow = chiSqQuantile(a, k - 1); // Q at the upper tau^2 bound
  const qHigh = chiSqQuantile(1 - a, k - 1); // Q at the lower tau^2 bound
  const lower = rootDecreasing((t) => pooled(y, v, t).q - qHigh);
  const upper = rootDecreasing((t) => pooled(y, v, t).q - qLow);
  return { lower, upper };
}

export function metaAnalysis(studies: MetaStudy[], o: MetaOptions): MetaResult {
  validate(studies);
  const level = o.level ?? 0.95;
  if (!(level > 0 && level < 1)) throw new Error("The confidence level must be between 0 and 1.");
  const model = o.model;
  const ciMethod = o.ci ?? "wald";
  const tauMethod = model === "random" ? (o.tauMethod ?? "REML") : null;
  const k = studies.length;
  const y = studies.map((s) => s.yi);
  const v = studies.map((s) => s.vi);
  const warnings: string[] = [];

  if (ciMethod !== "wald" && model === "fixed") throw new Error("The Hartung-Knapp-Sidik-Jonkman interval is a random-effects method: choose the random-effects model, or use the Wald interval.");
  if (ciMethod !== "wald" && k < 2) throw new Error("The Hartung-Knapp-Sidik-Jonkman interval needs at least 2 studies: it estimates the spread of the studies, which one study cannot show.");

  const tau2 = model === "random" && tauMethod ? estimateTau2(y, v, tauMethod) : 0;
  const p0 = pooled(y, v, 0); // fixed-effect weights, for Q
  const { w, sw, mu, q } = pooled(y, v, tau2);
  const seWald = Math.sqrt(1 / sw);
  let se = seWald;
  let statisticName: "z" | "t" = "z";
  let df: number | null = null;
  if (ciMethod !== "wald") {
    let s2 = q / (k - 1);
    if (ciMethod === "hksj-modified") s2 = Math.max(1, s2);
    se = Math.sqrt(s2 / sw);
    statisticName = "t";
    df = k - 1;
  }
  const crit = df === null ? normalQuantile(1 - (1 - level) / 2) : tQuantile(1 - (1 - level) / 2, df);
  const statistic = mu / se;
  const p = df === null ? 2 * normalSf(Math.abs(statistic)) : tTwoSided(statistic, df);

  // Heterogeneity.
  const qDf = k - 1;
  const qP = k > 1 ? chiSqSf(p0.q, qDf) : 1;
  const swFixed = p0.sw;
  const sampling = k > 1 ? (k - 1) / (swFixed - sum(v.map((x) => 1 / (x * x))) / swFixed) : NaN; // typical sampling variance
  const i2Q = k > 1 && p0.q > 0 ? Math.max(0, ((p0.q - qDf) / p0.q) * 100) : 0;
  let i2: number;
  let h2: number;
  if (model === "random" && k > 1) {
    i2 = (tau2 / (tau2 + sampling)) * 100;
    h2 = (tau2 + sampling) / sampling;
  } else {
    i2 = i2Q;
    h2 = k > 1 ? Math.max(1, p0.q / qDf) : 1;
  }
  let tau2Lower: number | null = null;
  let tau2Upper: number | null = null;
  let i2Lower: number | null = null;
  let i2Upper: number | null = null;
  if (model === "random" && k > 2) {
    const ci = tau2Interval(y, v, level);
    tau2Lower = ci.lower;
    tau2Upper = ci.upper;
    i2Lower = (ci.lower / (ci.lower + sampling)) * 100;
    i2Upper = (ci.upper / (ci.upper + sampling)) * 100;
    if (ci.upper === 0) warnings.push("The data are more homogeneous than chance alone allows, so the interval for tau squared collapsed to 0.");
  } else if (model === "random") warnings.push("With fewer than 3 studies the interval for tau squared is not computed.");
  if (model === "random" && k < 5) warnings.push(`Only ${k} studies: tau squared is estimated very imprecisely, and the pooled interval may be too narrow with the Wald method.${ciMethod === "wald" && k >= 2 ? " The Hartung-Knapp (hksj) interval is usually safer with few studies." : ""}`);

  // Prediction interval (random effects only).
  let predictionInterval: MetaResult["predictionInterval"] = null;
  if (model === "random") {
    const choice = o.predictionDf ?? "k-2";
    const pdf = choice === "k-2" ? k - 2 : choice === "k-1" ? k - 1 : null;
    if (pdf !== null && pdf < 1) warnings.push(`No prediction interval: the degrees of freedom ${choice} = ${pdf} leaves nothing to estimate from. ${choice === "k-2" ? "Use k-1 or the normal distribution with so few studies, or add studies." : ""}`.trim());
    else {
      const c = pdf === null ? normalQuantile(1 - (1 - level) / 2) : tQuantile(1 - (1 - level) / 2, pdf);
      const half = c * Math.sqrt(tau2 + se * se);
      predictionInterval = { lower: mu - half, upper: mu + half, df: pdf, method: pdf === null ? "normal distribution, sqrt(tau^2 + SE^2)" : `t distribution with ${choice} = ${pdf} degrees of freedom, sqrt(tau^2 + SE^2)` };
    }
  }

  const zc = normalQuantile(1 - (1 - level) / 2);
  const rows: StudyRow[] = studies.map((s, i) => ({
    label: s.label,
    ...(s.subgroup !== undefined ? { subgroup: s.subgroup } : {}),
    yi: s.yi,
    vi: s.vi,
    se: Math.sqrt(s.vi),
    ciLower: s.yi - zc * Math.sqrt(s.vi),
    ciUpper: s.yi + zc * Math.sqrt(s.vi),
    weight: (w[i]! / sw) * 100,
  }));

  const modelName = model === "fixed" ? "Fixed-effect model (inverse-variance weights)" : `Random-effects model, tau^2 by ${tauMethod}`;
  const ciName = ciMethod === "wald" ? "Wald (normal) interval" : ciMethod === "hksj" ? "Hartung-Knapp-Sidik-Jonkman interval (t distribution, k - 1 df)" : "modified Hartung-Knapp interval (rescaling factor at least 1, t distribution, k - 1 df)";
  return {
    model,
    tauMethod,
    ciMethod,
    level,
    k,
    studies: rows,
    estimate: mu,
    se,
    ciLower: mu - crit * se,
    ciUpper: mu + crit * se,
    statisticName,
    statistic,
    df,
    p,
    q: p0.q,
    qDf,
    qP,
    tau2,
    tau2Lower,
    tau2Upper,
    tau: Math.sqrt(tau2),
    i2,
    i2Lower,
    i2Upper,
    h2,
    i2Q,
    predictionInterval,
    warnings,
    method: `${modelName}; ${ciName}; heterogeneity: Q test, I^2 and H^2 as defined in metafor${model === "random" && k > 2 ? "; tau^2 interval by the Q-profile method (Viechtbauer 2007)" : ""}`,
  };
}

// ---------- subgroups ----------

export interface SubgroupResult {
  groups: { name: string; k: number; result: MetaResult }[];
  between: { q: number; df: number; p: number; method: string } | null;
  warnings: string[];
  method: string;
}

/** Pools each subgroup separately (own tau^2) and tests whether the subgroup estimates differ. */
export function subgroupAnalysis(studies: MetaStudy[], o: MetaOptions): SubgroupResult {
  const names = [...new Set(studies.map((s) => s.subgroup ?? "(none)"))];
  if (names.length < 2) throw new Error("Subgroups need at least 2 different values in the subgroup column.");
  const warnings: string[] = [];
  const groups = names.map((name) => {
    const members = studies.filter((s) => (s.subgroup ?? "(none)") === name);
    let opts = o;
    if (members.length < 2 && o.ci && o.ci !== "wald") {
      warnings.push(`Subgroup "${name}" has one study: the Hartung-Knapp interval is not defined, so the Wald interval is used for it.`);
      opts = { ...o, ci: "wald" };
    }
    return { name, k: members.length, result: metaAnalysis(members, opts) };
  });
  // The test uses each subgroup's Wald standard error.
  const waldSe = groups.map((g) => Math.sqrt(1 / sum(g.result.studies.map((s) => 1 / (s.vi + g.result.tau2)))));
  const wb = waldSe.map((s) => 1 / (s * s));
  const swb = sum(wb);
  const grand = sum(groups.map((g, i) => wb[i]! * g.result.estimate)) / swb;
  const qB = sum(groups.map((g, i) => wb[i]! * (g.result.estimate - grand) ** 2));
  const dfB = groups.length - 1;
  return {
    groups,
    between: { q: qB, df: dfB, p: chiSqSf(qB, dfB), method: "Q test for differences between subgroup estimates (chi-square, G - 1 df), using each subgroup's own tau^2 and Wald standard error" },
    warnings,
    method: `Each subgroup is pooled on its own (separate tau^2). ${groups[0]!.result.method.split(";")[0]}.`,
  };
}

// ---------- leave one out ----------

export interface LeaveOneOutRow {
  omitted: string;
  k: number;
  estimate: number;
  ciLower: number;
  ciUpper: number;
  p: number;
  tau2: number;
  i2: number;
}

export function leaveOneOut(studies: MetaStudy[], o: MetaOptions): LeaveOneOutRow[] {
  const need = o.ci && o.ci !== "wald" ? 3 : 2;
  if (studies.length < need) throw new Error(`Leave-one-out needs at least ${need} studies with these options.`);
  return studies.map((s, i) => {
    const r = metaAnalysis(studies.filter((_, j) => j !== i), o);
    return { omitted: s.label, k: r.k, estimate: r.estimate, ciLower: r.ciLower, ciUpper: r.ciUpper, p: r.p, tau2: r.tau2, i2: r.i2 };
  });
}

// ---------- small-study effects ----------

export const MIN_STUDIES_FUNNEL = 10;

export type EggerResult =
  | { ok: true; intercept: number; se: number; t: number; df: number; p: number; slope: number; method: string }
  | { ok: false; reason: string };

/** Egger's regression test for funnel-plot asymmetry (Egger et al. 1997): regress y/se on 1/se; the intercept measures asymmetry. */
export function eggerTest(studies: MetaStudy[]): EggerResult {
  const k = studies.length;
  if (k < MIN_STUDIES_FUNNEL) return { ok: false, reason: `Egger's test needs at least ${MIN_STUDIES_FUNNEL} studies (you have ${k}): with fewer, the test cannot tell asymmetry from chance.` };
  const x = studies.map((s) => 1 / Math.sqrt(s.vi));
  const z = studies.map((s) => s.yi / Math.sqrt(s.vi));
  const mx = sum(x) / k;
  const mz = sum(z) / k;
  const sxx = sum(x.map((v) => (v - mx) ** 2));
  const slope = sum(x.map((v, i) => (v - mx) * (z[i]! - mz))) / sxx;
  const intercept = mz - slope * mx;
  const rss = sum(x.map((v, i) => (z[i]! - intercept - slope * v) ** 2));
  const df = k - 2;
  const se = Math.sqrt((rss / df) * (1 / k + (mx * mx) / sxx));
  const t = intercept / se;
  return { ok: true, intercept, se, t, df, p: Number.isFinite(t) ? tTwoSided(t, df) : 1, slope, method: "Egger's regression test: standardised effect on precision, t test of the intercept with k - 2 degrees of freedom" };
}

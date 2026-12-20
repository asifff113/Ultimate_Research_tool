// Effect sizes for meta-analysis: one estimate yi and its sampling variance vi per study, plus the conversion of
// medians and quartiles to means and SDs. Formulas follow the usual large-sample forms (as in metafor's escalc) and the
// variance form used is always named.

import { normalQuantile } from "./dist.ts";
import { hedgesJ } from "./tests.ts";

export type BinaryMeasure = "OR" | "RR" | "RD";
export type ContinuousMeasure = "MD" | "SMD";

export interface Effect {
  yi: number;
  vi: number;
  /** Things the reader should know about this study's numbers, for example a continuity correction. */
  notes: string[];
}

export interface Binary2x2 {
  /** Events in the treatment (first) group. */
  a: number;
  /** Non-events in the treatment group. */
  b: number;
  /** Events in the control (second) group. */
  c: number;
  /** Non-events in the control group. */
  d: number;
}

export interface BinaryOptions {
  /** The amount added to each cell. Default 0.5. */
  add?: number;
  /** When to add it: to the studies that have an empty cell ("only0", the default), to every study ("all"), or never ("none"). */
  to?: "only0" | "all" | "none";
}

/**
 * Log odds ratio, log risk ratio or risk difference with the usual variances:
 *  - OR: 1/a + 1/b + 1/c + 1/d
 *  - RR: 1/a - 1/n1 + 1/c - 1/n2
 *  - RD: a b / n1^3 + c d / n2^3
 */
export function binaryEffect(m: Binary2x2, measure: BinaryMeasure, o: BinaryOptions = {}): Effect {
  const add = o.add ?? 0.5;
  const to = o.to ?? "only0";
  const notes: string[] = [];
  let { a, b, c, d } = m;
  for (const [k, v] of Object.entries({ a, b, c, d })) if (!(v >= 0) || !Number.isFinite(v)) throw new Error(`The count ${k} must be a number of at least 0.`);
  const hasZero = a === 0 || b === 0 || c === 0 || d === 0;
  // A risk difference needs no correction unless it would have variance 0.
  const needs = measure === "RD" ? (a === 0 && c === 0) || (b === 0 && d === 0) : hasZero;
  if (to === "all" || (to === "only0" && needs)) {
    a += add;
    b += add;
    c += add;
    d += add;
    notes.push(`${add} added to each cell`);
  }
  const n1 = a + b;
  const n2 = c + d;
  if (measure === "OR") return { yi: Math.log((a * d) / (b * c)), vi: 1 / a + 1 / b + 1 / c + 1 / d, notes };
  if (measure === "RR") return { yi: Math.log(a / n1 / (c / n2)), vi: 1 / a - 1 / n1 + 1 / c - 1 / n2, notes };
  return { yi: a / n1 - c / n2, vi: (a * b) / n1 ** 3 + (c * d) / n2 ** 3, notes };
}

export interface ContinuousGroups {
  m1: number;
  sd1: number;
  n1: number;
  m2: number;
  sd2: number;
  n2: number;
}

/** "unequal": sd1^2/n1 + sd2^2/n2 (no common SD assumed). "pooled": the pooled variance times (1/n1 + 1/n2). */
export type MdVariance = "unequal" | "pooled";

/** Mean difference (group 1 - group 2). The variance form is part of the call because the two forms give different weights. */
export function meanDifference(g: ContinuousGroups, variance: MdVariance): Effect {
  const yi = g.m1 - g.m2;
  if (variance === "unequal") return { yi, vi: g.sd1 ** 2 / g.n1 + g.sd2 ** 2 / g.n2, notes: [] };
  const sp2 = ((g.n1 - 1) * g.sd1 ** 2 + (g.n2 - 1) * g.sd2 ** 2) / (g.n1 + g.n2 - 2);
  return { yi, vi: sp2 * (1 / g.n1 + 1 / g.n2), notes: [] };
}

/**
 * Standardised mean difference as Hedges' g: (m1 - m2) / pooled SD times the small-sample correction J. The variance is the
 * large-sample form 1/n1 + 1/n2 + g^2 / (2 (n1 + n2)) (called "LS" in metafor), the only form offered.
 */
export function standardisedMeanDifference(g: ContinuousGroups): Effect {
  const df = g.n1 + g.n2 - 2;
  const sp = Math.sqrt(((g.n1 - 1) * g.sd1 ** 2 + (g.n2 - 1) * g.sd2 ** 2) / df);
  const yi = hedgesJ(df) * ((g.m1 - g.m2) / sp);
  return { yi, vi: 1 / g.n1 + 1 / g.n2 + (yi * yi) / (2 * (g.n1 + g.n2)), notes: [] };
}

// ---------- from medians and quartiles to means and SDs ----------

export interface FiveNumber {
  n: number;
  median: number;
  min?: number;
  q1?: number;
  q3?: number;
  max?: number;
}

export type MeanMethod = "luo" | "wan";
export type SdMethod = "shi" | "wan";

export interface Converted {
  mean: number;
  sd: number;
  /** "S1" min, median, max; "S2" q1, median, q3; "S3" all five (the scenario names of Luo et al. and Shi et al.). */
  scenario: "S1" | "S2" | "S3";
  /** The published methods used, in words. */
  method: string;
  warnings: string[];
}

/** xi(n) = 2 Phi^-1((n - 0.375)/(n + 0.25)) and eta(n) = 2 Phi^-1((0.75 n - 0.125)/(n + 0.25)) from Wan et al. (2014). */
const xi = (n: number) => 2 * normalQuantile((n - 0.375) / (n + 0.25));
const eta = (n: number) => 2 * normalQuantile((0.75 * n - 0.125) / (n + 0.25));

/**
 * Estimates a mean and SD from the median and either the range, the quartiles, or both.
 *  - Mean: Luo et al. (2018, Stat Methods Med Res 27:1785), optimal weights between the median and the mid-range or mid-quartile range;
 *    or Wan et al. (2014, BMC Med Res Methodol 14:135) fixed weights.
 *  - SD: Shi et al. (2020, Res Synth Methods 11:641) for the five-number summary, which weights the range and IQR estimates by n;
 *    Wan et al. (2014) for the range alone or the IQR alone (Shi's weighting needs both).
 * All of these assume the data are roughly normal; the result warns when the quartiles look skewed.
 */
export function meanSdFromSummary(s: FiveNumber, o: { mean?: MeanMethod; sd?: SdMethod } = {}): Converted {
  const meanMethod = o.mean ?? "luo";
  const sdMethod = o.sd ?? "shi";
  const { n, median: m } = s;
  if (!(n >= 2)) throw new Error("The sample size must be at least 2.");
  const hasRange = s.min !== undefined && s.max !== undefined;
  const hasQ = s.q1 !== undefined && s.q3 !== undefined;
  if (!hasRange && !hasQ) throw new Error("Give the minimum and maximum, the quartiles, or all four, together with the median.");
  const a = s.min!;
  const b = s.max!;
  const q1 = s.q1!;
  const q3 = s.q3!;
  if (hasRange && !(a <= m && m <= b)) throw new Error("The median must lie between the minimum and the maximum.");
  if (hasQ && !(q1 <= m && m <= q3)) throw new Error("The median must lie between the first and third quartile.");
  const scenario = hasRange && hasQ ? "S3" : hasRange ? "S1" : "S2";
  const warnings: string[] = [];
  if (hasQ && q3 > q1 && Math.abs(q1 + q3 - 2 * m) / (q3 - q1) > 0.5) warnings.push("The median sits far from the middle of the quartiles, so the data look skewed. These estimates assume roughly normal data and can be far off for skewed data.");
  if (n < 5) warnings.push("With fewer than 5 observations the conversion is very rough.");

  let mean: number;
  let meanName: string;
  if (meanMethod === "wan") {
    meanName = "Wan et al. 2014";
    mean = scenario === "S1" ? (a + 2 * m + b) / 4 : scenario === "S2" ? (q1 + m + q3) / 3 : (a + 2 * q1 + 2 * m + 2 * q3 + b) / 8;
  } else {
    meanName = "Luo et al. 2018";
    if (scenario === "S1") {
      const w = 4 / (4 + n ** 0.75);
      mean = w * ((a + b) / 2) + (1 - w) * m;
    } else if (scenario === "S2") {
      const w = 0.7 + 0.39 / n;
      mean = w * ((q1 + q3) / 2) + (1 - w) * m;
    } else {
      const w1 = 2.2 / (2.2 + n ** 0.75);
      const w2 = 0.7 - 0.72 / n ** 0.55;
      mean = w1 * ((a + b) / 2) + w2 * ((q1 + q3) / 2) + (1 - w1 - w2) * m;
    }
  }

  let sd: number;
  let sdName: string;
  if (scenario === "S1") {
    sd = (b - a) / xi(n);
    sdName = "Wan et al. 2014";
  } else if (scenario === "S2") {
    sd = (q3 - q1) / eta(n);
    sdName = "Wan et al. 2014";
  } else if (sdMethod === "wan") {
    sd = (b - a) / (2 * xi(n)) + (q3 - q1) / (2 * eta(n));
    sdName = "Wan et al. 2014";
  } else {
    const wr = 1 / (1 + 0.07 * n ** 0.6);
    sd = wr * ((b - a) / xi(n)) + (1 - wr) * ((q3 - q1) / eta(n));
    sdName = "Shi et al. 2020";
  }
  return { mean, sd, scenario, method: `mean: ${meanName}; SD: ${sdName}; scenario ${scenario} (${scenario === "S1" ? "min, median, max" : scenario === "S2" ? "quartiles and median" : "min, quartiles, median, max"})`, warnings };
}

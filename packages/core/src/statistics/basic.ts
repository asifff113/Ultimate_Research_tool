// Descriptive statistics and small helpers shared by the tests.

export const sum = (x: number[]): number => x.reduce((a, b) => a + b, 0);
export const mean = (x: number[]): number => sum(x) / x.length;

/** Sample variance (n - 1 in the denominator), computed in two passes. */
export function variance(x: number[]): number {
  if (x.length < 2) return NaN;
  const m = mean(x);
  return x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1);
}
export const sd = (x: number[]): number => Math.sqrt(variance(x));

/** Quantile by linear interpolation between order statistics (Hyndman & Fan type 7, the default of R, Excel and NumPy). */
export function quantile(x: number[], p: number): number {
  if (!x.length) return NaN;
  const s = [...x].sort((a, b) => a - b);
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return s[lo]! + (h - lo) * (s[hi]! - s[lo]!);
}
export const median = (x: number[]): number => quantile(x, 0.5);

/** Average ranks (ties share the mean of their ranks) and the sizes of the tie groups. */
export function rank(x: number[]): { ranks: number[]; ties: number[] } {
  const idx = x.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(x.length);
  const ties: number[] = [];
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1]![0] === idx[i]![0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[idx[k]![1]] = r;
    if (j > i) ties.push(j - i + 1);
    i = j + 1;
  }
  return { ranks, ties };
}

export interface Descriptives {
  /** Values that are numbers. */
  n: number;
  /** Empty or non-numeric cells. */
  missing: number;
  mean: number | null;
  sd: number | null;
  sem: number | null;
  median: number | null;
  q1: number | null;
  q3: number | null;
  iqr: number | null;
  min: number | null;
  max: number | null;
  /** How the quartiles were computed. */
  quantileMethod: string;
}

const nul = (v: number): number | null => (Number.isFinite(v) ? v : null);

/** Describes one variable. `total` is the number of rows, so that `missing` counts the cells that are not numbers. */
export function describe(values: number[], total = values.length): Descriptives {
  const n = values.length;
  const q1 = quantile(values, 0.25);
  const q3 = quantile(values, 0.75);
  const s = sd(values);
  return {
    n,
    missing: total - n,
    mean: nul(n ? mean(values) : NaN),
    sd: nul(s),
    sem: nul(s / Math.sqrt(n)),
    median: nul(median(values)),
    q1: nul(q1),
    q3: nul(q3),
    iqr: nul(q3 - q1),
    min: nul(n ? Math.min(...values) : NaN),
    max: nul(n ? Math.max(...values) : NaN),
    quantileMethod: "type 7 (linear interpolation)",
  };
}

/** Parses a cell as a plain number; anything else is missing. */
export function toNumber(raw: string): number | null {
  const s = raw.replace(/−/g, "-").trim();
  if (!s || !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

// The Shapiro-Wilk normality test, by Royston's algorithm AS R94 (Applied Statistics 44, 1995, 547-551), for 3 <= n <= 5000.
// The polynomial coefficients are those published with the algorithm (and used in R's swilk.c).

import { normalQuantile, normalSf } from "./dist.ts";

const G = [-2.273, 0.459];
const C1 = [0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056];
const C2 = [0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633];
const C3 = [0.544, -0.39978, 0.025054, -6.714e-4];
const C4 = [1.3822, -0.77857, 0.062767, -0.0020322];
const C5 = [-1.5861, -0.31082, -0.083751, 0.0038915];
const C6 = [-0.4803, -0.082676, 0.0030302];

const poly = (c: number[], x: number): number => c.reduceRight((acc, k) => acc * x + k, 0);

export interface ShapiroResult {
  w: number;
  p: number;
  n: number;
}

export function shapiroWilk(values: number[]): ShapiroResult {
  const n = values.length;
  if (n < 3) throw new Error("The Shapiro-Wilk test needs at least 3 values.");
  if (n > 5000) throw new Error("The Shapiro-Wilk test is defined for at most 5000 values.");
  const x = [...values].sort((a, b) => a - b);
  const range = x[n - 1]! - x[0]!;
  if (range < 1e-19) throw new Error("All values are equal, so normality cannot be tested.");

  const nn2 = Math.floor(n / 2);
  const a = new Array<number>(nn2 + 1).fill(0); // 1-based
  if (n === 3) a[1] = Math.SQRT1_2;
  else {
    const an25 = n + 0.25;
    let summ2 = 0;
    for (let i = 1; i <= nn2; i++) {
      a[i] = normalQuantile((i - 0.375) / an25);
      summ2 += a[i]! * a[i]!;
    }
    summ2 *= 2;
    const ssumm2 = Math.sqrt(summ2);
    const rsn = 1 / Math.sqrt(n);
    const a1 = poly(C1, rsn) - a[1]! / ssumm2;
    let i1: number;
    let fac: number;
    if (n > 5) {
      i1 = 3;
      const a2 = -a[2]! / ssumm2 + poly(C2, rsn);
      fac = Math.sqrt((summ2 - 2 * a[1]! ** 2 - 2 * a[2]! ** 2) / (1 - 2 * a1 * a1 - 2 * a2 * a2));
      a[2] = a2;
    } else {
      i1 = 2;
      fac = Math.sqrt((summ2 - 2 * a[1]! ** 2) / (1 - 2 * a1 * a1));
    }
    a[1] = a1;
    for (let i = i1; i <= nn2; i++) a[i] = a[i]! / -fac;
  }

  // W as the squared correlation between the ordered data and the coefficients.
  const coef = (i: number): number => {
    const j = n - 1 - i;
    return i === j ? 0 : Math.sign(i - j) * a[1 + Math.min(i, j)]!;
  };
  let sa = 0;
  let sx = 0;
  for (let i = 0; i < n; i++) {
    sa += coef(i);
    sx += x[i]! / range;
  }
  sa /= n;
  sx /= n;
  let ssa = 0;
  let ssx = 0;
  let sax = 0;
  for (let i = 0; i < n; i++) {
    const asa = coef(i) - sa;
    const xsx = x[i]! / range - sx;
    ssa += asa * asa;
    ssx += xsx * xsx;
    sax += asa * xsx;
  }
  const root = Math.sqrt(ssa * ssx);
  const w1 = ((root - sax) * (root + sax)) / (ssa * ssx); // 1 - W, kept apart to stay exact when W is near 1
  const w = 1 - w1;

  if (n === 3) {
    const p = (6 / Math.PI) * (Math.asin(Math.sqrt(w)) - Math.asin(Math.sqrt(0.75)));
    return { w, p: Math.max(0, p), n };
  }
  let y = Math.log(w1);
  const ln = Math.log(n);
  let m: number;
  let s: number;
  if (n <= 11) {
    const gamma = poly(G, n);
    if (y >= gamma) return { w, p: 1e-99, n };
    y = -Math.log(gamma - y);
    m = poly(C3, n);
    s = Math.exp(poly(C4, n));
  } else {
    m = poly(C5, ln);
    s = Math.exp(poly(C6, ln));
  }
  return { w, p: normalSf((y - m) / s), n };
}

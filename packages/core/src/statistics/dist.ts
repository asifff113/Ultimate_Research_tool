// Probability distributions written from first principles (no dependency): the log-gamma function, the
// regularised incomplete gamma and beta functions, and from them the normal, t, chi-square and F distributions
// (CDF, upper tail and quantile), plus the non-central chi-square and F used for effect-size intervals.
// Pinned to standard table values in test/statistics/dist.test.ts.

const EPS = 1e-16;
const TINY = 1e-300;

/** ln Γ(x) for x > 0: Lanczos approximation (g = 7, 9 terms), good to about 1e-15. */
export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  const z = x - 1;
  let a = c[0]!;
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += c[i]! / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularised lower incomplete gamma P(a, x). */
export function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (!Number.isFinite(x)) return 1;
  return x < a + 1 ? gammaSeries(a, x) : 1 - gammaFraction(a, x);
}

/** Regularised upper incomplete gamma Q(a, x) = 1 - P(a, x), accurate in the far tail. */
export function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  if (!Number.isFinite(x)) return 0;
  return x < a + 1 ? 1 - gammaSeries(a, x) : gammaFraction(a, x);
}

function gammaSeries(a: number, x: number): number {
  let ap = a;
  let del = 1 / a;
  let sum = del;
  for (let i = 0; i < 10000; i++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * EPS) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
}

/** Continued fraction for Q(a, x) (modified Lentz). */
function gammaFraction(a: number, x: number): number {
  let b = x + 1 - a;
  let c = 1 / TINY;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < TINY) d = TINY;
    c = b + an / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

/** Regularised incomplete beta I_x(a, b). */
export function betaI(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log1p(-x));
  // The continued fraction converges fast for x < (a+1)/(a+b+2); otherwise use the symmetry relation.
  return x < (a + 1) / (a + b + 2) ? (front * betaFraction(x, a, b)) / a : 1 - (front * betaFraction(1 - x, b, a)) / b;
}

function betaFraction(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m < 10000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

// ---------- normal ----------

/** Standard normal CDF. */
export function normalCdf(x: number): number {
  if (Number.isNaN(x)) return NaN;
  const tail = 0.5 * gammaQ(0.5, (x * x) / 2); // P(Z > |x|)
  return x >= 0 ? 1 - tail : tail;
}

/** Upper tail P(Z > x), accurate far out. */
export function normalSf(x: number): number {
  return normalCdf(-x);
}

/** Standard normal quantile: Abramowitz-Stegun 26.2.23 as the start, then Halley steps on the exact CDF. */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  if (p === 0.5) return 0;
  const q = p < 0.5 ? p : 1 - p;
  const t = Math.sqrt(-2 * Math.log(q));
  let x = -(t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t)); // lower-tail value for q
  for (let i = 0; i < 8; i++) {
    const err = normalCdf(x) - q;
    const pdf = Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
    const u = err / pdf;
    const step = u / (1 + (x * u) / 2);
    x -= step;
    if (Math.abs(step) < 1e-15 * Math.max(1, Math.abs(x))) break;
  }
  return p < 0.5 ? x : -x;
}

// ---------- t ----------

/** Two-sided tail P(|T| > |t|) for Student's t with df degrees of freedom. */
export function tTwoSided(t: number, df: number): number {
  if (!Number.isFinite(t)) return Number.isNaN(t) ? NaN : 0;
  return betaI(df / (df + t * t), df / 2, 0.5);
}

/** Student's t CDF. */
export function tCdf(t: number, df: number): number {
  const tail = 0.5 * tTwoSided(t, df);
  return t >= 0 ? 1 - tail : tail;
}

/** Upper tail P(T > t). */
export function tSf(t: number, df: number): number {
  return tCdf(-t, df);
}

/** Finds x in [lo, hi] with cdf(x) = p for an increasing cdf, widening hi when needed. */
function invert(cdf: (x: number) => number, p: number, lo: number, hi: number): number {
  let guard = 0;
  while (cdf(hi) < p && guard++ < 2000) hi *= 2;
  guard = 0;
  while (cdf(lo) > p && guard++ < 2000) lo = lo < 0 ? lo * 2 : lo - Math.max(1, hi);
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    if (cdf(mid) < p) lo = mid;
    else hi = mid;
    if (hi - lo <= 1e-15 * Math.max(1, Math.abs(mid))) break;
  }
  return (lo + hi) / 2;
}

/** Student's t quantile. */
export function tQuantile(p: number, df: number): number {
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  if (p === 0.5) return 0;
  if (p < 0.5) return -tQuantile(1 - p, df);
  // Solve on the upper tail so the answer stays accurate for p near 1.
  const target = 1 - p;
  let lo = 0;
  let hi = 8;
  while (tSf(hi, df) > target) hi *= 2;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    if (tSf(mid, df) > target) lo = mid;
    else hi = mid;
    if (hi - lo <= 1e-15 * Math.max(1, mid)) break;
  }
  return (lo + hi) / 2;
}

// ---------- chi-square ----------

export const chiSqCdf = (x: number, df: number): number => gammaP(df / 2, x / 2);
/** Upper tail P(X > x). */
export const chiSqSf = (x: number, df: number): number => gammaQ(df / 2, x / 2);
export const chiSqQuantile = (p: number, df: number): number => (p <= 0 ? 0 : p >= 1 ? Infinity : invert((x) => chiSqCdf(x, df), p, 0, Math.max(10, df * 3)));

// ---------- F ----------

export function fCdf(x: number, df1: number, df2: number): number {
  if (x <= 0) return 0;
  return betaI((df1 * x) / (df1 * x + df2), df1 / 2, df2 / 2);
}
/** Upper tail P(F > x). */
export function fSf(x: number, df1: number, df2: number): number {
  if (x <= 0) return 1;
  return betaI(df2 / (df2 + df1 * x), df2 / 2, df1 / 2);
}
export const fQuantile = (p: number, df1: number, df2: number): number => (p <= 0 ? 0 : p >= 1 ? Infinity : invert((x) => fCdf(x, df1, df2), p, 0, 10));

// ---------- non-central chi-square and F (for effect-size confidence intervals) ----------

/** Weights of a Poisson(lambda/2) mixture, from the centre outwards so that nothing underflows. */
function poissonMix(lambda: number, body: (j: number) => number): number {
  const half = lambda / 2;
  if (half === 0) return body(0);
  const mode = Math.floor(half);
  const logW = (j: number) => -half + j * Math.log(half) - lgamma(j + 1);
  let sum = 0;
  for (let j = mode; j < mode + 100000; j++) {
    const w = Math.exp(logW(j));
    sum += w * body(j);
    if (j > half && w < 1e-18) break;
  }
  for (let j = mode - 1; j >= 0; j--) {
    const w = Math.exp(logW(j));
    sum += w * body(j);
    if (w < 1e-18) break;
  }
  return sum;
}

/** CDF of the non-central chi-square with df degrees of freedom and non-centrality lambda. */
export function ncChiSqCdf(x: number, df: number, lambda: number): number {
  if (x <= 0) return 0;
  return Math.min(1, poissonMix(lambda, (j) => gammaP(df / 2 + j, x / 2)));
}

/** CDF of the non-central F. */
export function ncFCdf(x: number, df1: number, df2: number, lambda: number): number {
  if (x <= 0) return 0;
  const z = (df1 * x) / (df1 * x + df2);
  return Math.min(1, poissonMix(lambda, (j) => betaI(z, df1 / 2 + j, df2 / 2)));
}

/**
 * The confidence limits of a non-centrality parameter (Steiger & Fouladi): the values lambda at which the observed
 * statistic sits at the upper and lower (1 - level)/2 points of its distribution. `cdf(lambda)` must decrease in lambda.
 */
export function ncInterval(cdf: (lambda: number) => number, level = 0.95): { lower: number; upper: number } {
  const a = (1 - level) / 2;
  const solve = (target: number): number | null => {
    if (cdf(0) < target) return null; // even lambda = 0 puts the statistic below this point
    let lo = 0;
    let hi = 1;
    while (cdf(hi) > target && hi < 1e9) hi *= 2;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2;
      if (cdf(mid) > target) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  return { lower: solve(1 - a) ?? 0, upper: solve(a) ?? 0 };
}

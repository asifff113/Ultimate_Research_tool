// When can screening stop? The test is the one of Callaghan and Müller-Hansen (Systematic Reviews 2020, 9:273,
// doi 10.1186/s13643-020-01521-4): interrupt the active-learning order, draw a random sample from the records not
// yet screened, and test the null hypothesis "recall is below the target" with the hypergeometric distribution.
// Everything here is plain arithmetic; no model, no disk.
//
// Notation (the paper's): N records remain unscreened when the sample is drawn, n are drawn and k of them are
// relevant; rhoAL relevant records were found before the sample; K is the unknown number of relevant records among
// the N. Recall = rhoSeen / (rhoAL + K) with rhoSeen = rhoAL + k.
//   K_tar = floor(rhoSeen / target - rhoAL) + 1   the fewest remaining relevant records compatible with "recall < target"
//   p     = P(X <= k), X ~ Hypergeometric(N, K_tar, n)
// The null is rejected, and screening may stop, when p < 1 - confidence.

const lnFacts: number[] = [0];
function lnFact(n: number): number {
  for (let i = lnFacts.length; i <= n; i++) lnFacts.push(lnFacts[i - 1]! + Math.log(i));
  return lnFacts[n]!;
}
const lnChoose = (n: number, r: number) => (r < 0 || r > n ? -Infinity : lnFact(n) - lnFact(r) - lnFact(n - r));

/** P(X = i) for X ~ Hypergeometric(N, K, n): n drawn from N records of which K are relevant. */
export const hypergeometricPmf = (N: number, K: number, n: number, i: number) => Math.exp(lnChoose(K, i) + lnChoose(N - K, n - i) - lnChoose(N, n));

/** P(X <= k) for X ~ Hypergeometric(N, K, n). */
export function hypergeometricCdf(N: number, K: number, n: number, k: number): number {
  if (K < 0 || K > N || n < 0 || n > N) throw new Error("Not a valid hypergeometric distribution.");
  const lo = Math.max(0, n - (N - K));
  const hi = Math.min(k, n, K);
  let sum = 0;
  for (let i = lo; i <= hi; i++) sum += hypergeometricPmf(N, K, n, i);
  return Math.min(1, sum);
}

export interface StopTestInput {
  /** Records not yet screened when the sample was drawn. */
  N: number;
  /** Sample size. */
  n: number;
  /** Relevant records in the sample. */
  k: number;
  /** Relevant records found before the sample. */
  rhoAL: number;
  target: number;
  confidence: number;
}

export interface StopTestResult extends StopTestInput {
  rhoSeen: number;
  /** The fewest remaining relevant records that would still mean recall below the target. */
  kTar: number;
  p: number;
  /** p < 1 - confidence: recall of at least `target` is shown with `confidence`. */
  passed: boolean;
  /** The most relevant records that can be among the N records, at this confidence (the one-sided upper limit). */
  kUpper: number;
  /** The most relevant records that can still be unseen after the sample (kUpper - k). */
  unseenMax: number;
  /** The relevant records expected to be unseen after the sample: k/n of the N - n records not sampled. */
  unseenExpected: number;
  /** The lowest recall that fits the data at this confidence. */
  recallLower: number;
}

export function stopTest(input: StopTestInput): StopTestResult {
  const { N, n, k, rhoAL, target, confidence } = input;
  if (!(target > 0 && target < 1) || !(confidence > 0 && confidence < 1)) throw new Error("Target and confidence must be between 0 and 1.");
  if (![N, n, k, rhoAL].every((x) => Number.isInteger(x) && x >= 0) || n > N || k > n) throw new Error("The counts of the stopping test do not fit together.");
  const alpha = 1 - confidence;
  const rhoSeen = rhoAL + k;
  // The small tolerance keeps an exact division (95 / 0.95 = 100) from landing just below its integer.
  const kTar = Math.floor(rhoSeen / target - rhoAL + 1e-9) + 1;
  // More remaining relevant records than records remaining is impossible, so the null cannot hold.
  const p = kTar > N ? 0 : hypergeometricCdf(N, kTar, n, k);
  // The largest K that the data do not rule out: P(X <= k) falls as K grows, so a binary search finds it.
  let lo = k;
  let hi = N;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (hypergeometricCdf(N, mid, n, k) >= alpha) lo = mid;
    else hi = mid - 1;
  }
  const kUpper = lo;
  return {
    ...input,
    rhoSeen,
    kTar,
    p,
    passed: p < alpha,
    kUpper,
    unseenMax: kUpper - k,
    unseenExpected: n === 0 ? NaN : Math.round(((k / n) * (N - n)) * 10) / 10,
    recallLower: rhoSeen + (kUpper - k) === 0 ? 1 : rhoSeen / (rhoAL + kUpper),
  };
}

/** The smallest sample whose records are all irrelevant (k = 0) that passes the test; it is N when only screening everything would. */
export function sampleSizeFor(o: { N: number; rhoAL: number; target: number; confidence: number; k?: number }): number {
  const k = o.k ?? 0;
  if (o.N <= 0) return 0;
  const passes = (n: number) => k <= n && stopTest({ N: o.N, n, k, rhoAL: o.rhoAL, target: o.target, confidence: o.confidence }).passed;
  let lo = k;
  let hi = o.N; // at n = N every record is seen, so the test passes
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (passes(mid)) hi = mid;
    else lo = mid + 1;
  }
  return Math.max(1, lo);
}

export interface QuasiSampling {
  /** The lowest p over the points tried: how strongly the latest screening already points to the target. */
  pMin: number;
  /** Records screened at the point where it is lowest. */
  at: number;
}

/**
 * The paper's "ranked quasi-sampling": treat the latest part of the records screened so far as if it were a
 * random sample, for every possible starting point. The records were ranked, so this is not a random sample and
 * gives no guarantee; it only says when drawing the real sample is worth the work.
 * `relevant` holds one entry per screened record, in the order they were screened; `total` is all records.
 */
export function quasiSampling(relevant: boolean[], total: number, target: number, confidence: number, maxPoints = 400): QuasiSampling | null {
  const seen = relevant.length;
  if (seen < 2) return null;
  const prefix = new Int32Array(seen + 1);
  for (let i = 0; i < seen; i++) prefix[i + 1] = prefix[i]! + (relevant[i] ? 1 : 0);
  const stride = Math.max(1, Math.ceil((seen - 1) / maxPoints));
  let best: QuasiSampling | null = null;
  for (let i = seen - 1; i >= 1; i -= stride) {
    const r = stopTest({ N: total - i, n: seen - i, k: prefix[seen]! - prefix[i]!, rhoAL: prefix[i]!, target, confidence });
    if (!best || r.p < best.pMin) best = { pMin: r.p, at: i };
  }
  return best;
}

/** The p at which drawing the random sample starts to be worth it: a looser bar than the test itself (our reading of the paper). */
export const sampleStartThreshold = (confidence: number) => Math.min(1, 2 * (1 - confidence));

/** Irrelevant records at the end of the screened list. A warning only: it carries no guarantee about recall. */
export function irrelevantInARow(relevant: boolean[]): number {
  let n = 0;
  for (let i = relevant.length - 1; i >= 0 && !relevant[i]; i--) n++;
  return n;
}

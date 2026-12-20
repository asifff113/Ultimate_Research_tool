import { test } from "node:test";
import assert from "node:assert/strict";
import { hypergeometricCdf, hypergeometricPmf, irrelevantInARow, quasiSampling, sampleSizeFor, stopTest } from "../../src/screening/index.ts";

test("the hypergeometric distribution matches a hand count", () => {
  // 10 records, 4 relevant, 3 drawn: P(0) = C(6,3)/C(10,3) = 20/120, P(1) = C(4,1)C(6,2)/120 = 60/120.
  assert.ok(Math.abs(hypergeometricPmf(10, 4, 3, 0) - 20 / 120) < 1e-12);
  assert.ok(Math.abs(hypergeometricPmf(10, 4, 3, 1) - 60 / 120) < 1e-12);
  assert.ok(Math.abs(hypergeometricCdf(10, 4, 3, 1) - 80 / 120) < 1e-12);
  assert.ok(Math.abs(hypergeometricCdf(10, 4, 3, 3) - 1) < 1e-12);
});

test("the stopping test follows the paper's formulas", () => {
  // 1000 records remain, 95 relevant ones were found before the sample, target recall 95%.
  // K_tar = floor(95 / 0.95 - 95) + 1 = 6. A sample of 300 with no relevant record has
  // p = P(X <= 0) = C(994,300) / C(1000,300) = (700 * 699 * ... * 695) / (1000 * 999 * ... * 995).
  const t = stopTest({ N: 1000, n: 300, k: 0, rhoAL: 95, target: 0.95, confidence: 0.95 });
  assert.equal(t.kTar, 6);
  let hand = 1;
  for (let i = 0; i < 6; i++) hand *= (700 - i) / (1000 - i);
  assert.ok(Math.abs(t.p - hand) < 1e-12);
  assert.ok(Math.abs(t.p - 0.116892) < 1e-5, String(t.p)); // about 11.7%: not below 5%
  assert.equal(t.passed, false);
  // A sample of 500 gives p = (500 * 499 * ... * 495) / (1000 * ... * 995), about 1.5%: the null is rejected.
  const big = stopTest({ N: 1000, n: 500, k: 0, rhoAL: 95, target: 0.95, confidence: 0.95 });
  assert.ok(Math.abs(big.p - 0.015391) < 1e-5, String(big.p));
  assert.equal(big.passed, true);
});

test("a relevant record in the sample raises K_tar (rhoSeen counts it)", () => {
  // rhoAL = 90, k = 2: rhoSeen = 92, 92 / 0.95 - 90 = 6.84, so K_tar = 6 + 1 = 7.
  assert.equal(stopTest({ N: 500, n: 100, k: 2, rhoAL: 90, target: 0.95, confidence: 0.95 }).kTar, 7);
});

test("the residual risk is the upper limit the data allow, and agrees with the test", () => {
  const t = stopTest({ N: 1000, n: 500, k: 0, rhoAL: 95, target: 0.95, confidence: 0.95 });
  // The largest K with P(X <= 0) >= 5%: (1 - 500/1000)^K is about 5% at K = 4 (C(996,500)/C(1000,500) = 0.0615), 5 gives 0.0307.
  assert.equal(t.kUpper, 4);
  assert.equal(t.unseenMax, 4);
  assert.ok(Math.abs(t.recallLower - 95 / 99) < 1e-12);
  assert.ok(t.recallLower >= 0.95);
  // A failing test never claims the target.
  const bad = stopTest({ N: 1000, n: 100, k: 0, rhoAL: 95, target: 0.95, confidence: 0.95 });
  assert.equal(bad.passed, false);
  assert.ok(bad.recallLower < 0.95);
});

test("the smallest sample that passes is found, and one fewer does not pass", () => {
  const o = { N: 1000, rhoAL: 95, target: 0.95, confidence: 0.95 };
  const n = sampleSizeFor(o);
  assert.equal(stopTest({ ...o, n, k: 0 }).passed, true);
  assert.equal(stopTest({ ...o, n: n - 1, k: 0 }).passed, false);
  // With few relevant records found, only screening almost everything can show the target.
  assert.ok(sampleSizeFor({ N: 100, rhoAL: 2, target: 0.95, confidence: 0.95 }) >= 95);
});

test("quasi-sampling and the irrelevant-in-a-row count are only hints", () => {
  const history = [...Array(30).fill(true), ...Array(170).fill(false)];
  const q = quasiSampling(history, 230, 0.95, 0.95)!;
  assert.ok(q.pMin < 0.05);
  assert.equal(irrelevantInARow(history), 170);
  assert.equal(irrelevantInARow([true, false, true]), 0);
});

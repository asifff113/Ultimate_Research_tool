import { test } from "node:test";
import assert from "node:assert/strict";
import { chiSqCdf, chiSqQuantile, chiSqSf, fCdf, fQuantile, fSf, lgamma, ncChiSqCdf, ncFCdf, ncInterval, normalCdf, normalQuantile, tCdf, tQuantile, tTwoSided } from "../../src/statistics/dist.ts";

// Reference values are the standard table values (NIST/SEMATECH e-Handbook of Statistical Methods, section 1.3.6.7 "Tables
// for probability distributions", and Abramowitz & Stegun), quoted to the digits those tables give.
const close = (a: number, b: number, tol: number, msg?: string) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} expected ${b}, got ${a}`);

test("log-gamma: ln Gamma(1/2) = ln sqrt(pi), Gamma(5) = 24", () => {
  close(lgamma(0.5), 0.5 * Math.log(Math.PI), 1e-12);
  close(Math.exp(lgamma(5)), 24, 1e-10);
});

test("normal: Phi(0) = 1/2, Phi(1.96) = 0.9750021, z(0.975) = 1.959964, z(0.995) = 2.575829", () => {
  close(normalCdf(0), 0.5, 1e-15);
  close(normalCdf(1.96), 0.9750021, 1e-7);
  close(normalCdf(1), 0.8413447, 1e-7);
  close(normalQuantile(0.975), 1.959964, 1e-6);
  close(normalQuantile(0.995), 2.575829, 1e-6);
  close(normalQuantile(0.025), -1.959964, 1e-6);
  close(normalCdf(normalQuantile(1e-9)), 1e-9, 1e-16);
});

test("t quantiles match the table: df 1, 10, 30 at 0.975 and 0.95", () => {
  close(tQuantile(0.975, 1), 12.7062, 1e-4);
  close(tQuantile(0.975, 10), 2.228139, 1e-6);
  close(tQuantile(0.975, 30), 2.042272, 1e-6);
  close(tQuantile(0.95, 5), 2.015048, 1e-6);
  close(tQuantile(0.025, 10), -2.228139, 1e-6);
  close(tQuantile(0.995, 3), 5.840909, 1e-6);
});

test("t distribution: CDF is symmetric, two-sided p at the critical value is 0.05", () => {
  close(tCdf(0, 7), 0.5, 1e-15);
  close(tCdf(1.5, 7) + tCdf(-1.5, 7), 1, 1e-14);
  close(tTwoSided(2.228139, 10), 0.05, 1e-6);
  // t with 1 df is the Cauchy distribution: CDF = 1/2 + atan(t)/pi.
  close(tCdf(2, 1), 0.5 + Math.atan(2) / Math.PI, 1e-12);
});

test("chi-square quantiles match the table", () => {
  close(chiSqQuantile(0.95, 1), 3.841459, 1e-6);
  close(chiSqQuantile(0.95, 2), 5.991465, 1e-6);
  close(chiSqQuantile(0.95, 10), 18.307038, 1e-6);
  close(chiSqQuantile(0.99, 5), 15.086272, 1e-6);
  close(chiSqQuantile(0.05, 12), 5.226029, 1e-6);
});

test("chi-square CDF and tail: df 2 is exponential, and the tail is accurate far out", () => {
  close(chiSqCdf(2, 2), 1 - Math.exp(-1), 1e-14);
  close(chiSqSf(152.233, 12) / 1.9967721e-26, 1, 1e-6);
  close(chiSqSf(3.841459, 1), 0.05, 1e-7);
});

test("F quantiles match the table", () => {
  close(fQuantile(0.95, 2, 10), 4.102821, 1e-6);
  close(fQuantile(0.95, 1, 10), 4.964603, 1e-6);
  close(fQuantile(0.95, 5, 20), 2.710890, 1e-6);
  close(fQuantile(0.99, 3, 12), 5.952545, 1e-6);
  close(fCdf(4.102821, 2, 10), 0.95, 1e-7);
  close(fSf(4.102821, 2, 10), 0.05, 1e-7);
});

test("F with 1 numerator df is a squared t", () => {
  close(fSf(2.228139 ** 2, 1, 10), 0.05, 1e-6);
});

test("non-central distributions reduce to the central ones when lambda = 0, and the interval brackets the true value", () => {
  close(ncChiSqCdf(3.84, 1, 0), chiSqCdf(3.84, 1), 1e-12);
  close(ncFCdf(3, 2, 20, 0), fCdf(3, 2, 20), 1e-12);
  // The mean of a non-central chi-square is df + lambda, so its CDF at that point is about one half.
  const mid = ncChiSqCdf(3 + 5, 3, 5);
  assert.ok(mid > 0.45 && mid < 0.65);
  const { lower, upper } = ncInterval((l) => ncChiSqCdf(10, 3, l), 0.95);
  assert.ok(lower < 7 && 7 < upper, `${lower} ${upper}`);
});

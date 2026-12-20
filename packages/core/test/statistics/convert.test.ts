import { test } from "node:test";
import assert from "node:assert/strict";
import { meanSdFromSummary } from "../../src/statistics/effect.ts";

// The formulas are those of Wan et al. 2014 (BMC Med Res Methodol 14:135), Luo et al. 2018 (Stat Methods Med Res 27:1785)
// and Shi et al. 2020 (Res Synth Methods 11:641). The expected numbers below were computed separately from the printed
// formulas, including the paper's own "shortcut" form of Shi's estimator, with SciPy's normal quantile function.
const close = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `expected ${b}, got ${a}`);

test("S1 (min, median, max), n = 16: Luo mean 5.5, Wan mean 5.75, Wan SD 2.5441", () => {
  const f = { n: 16, min: 2, median: 5, max: 11 };
  const luo = meanSdFromSummary(f);
  close(luo.mean, 5.5);
  close(luo.sd, 2.544061680497525);
  assert.equal(luo.scenario, "S1");
  close(meanSdFromSummary(f, { mean: "wan" }).mean, 5.75);
});

test("S2 (quartiles), n = 40: Luo mean 12.3549, Wan mean 12.3333, Wan SD 6.9204", () => {
  const f = { n: 40, q1: 8, median: 12, q3: 17 };
  const r = meanSdFromSummary(f);
  close(r.mean, 12.354875);
  close(r.sd, 6.92036911331479);
  close(meanSdFromSummary(f, { mean: "wan" }).mean, 12.333333333333334);
  assert.equal(r.scenario, "S2");
});

test("S3 (five numbers), n = 100: Luo mean, Wan mean, Shi SD and Wan SD", () => {
  const f = { n: 100, min: 2, q1: 8, median: 12, q3: 17, max: 30 };
  const r = meanSdFromSummary(f);
  close(r.mean, 12.581583887411433);
  close(r.sd, 6.216762220507259);
  close(meanSdFromSummary(f, { mean: "wan", sd: "wan" }).mean, 13.25);
  close(meanSdFromSummary(f, { sd: "wan" }).sd, 6.186501648363626);
  assert.equal(r.scenario, "S3");
});

test("every conversion records the published methods it used", () => {
  const r = meanSdFromSummary({ n: 100, min: 2, q1: 8, median: 12, q3: 17, max: 30 });
  assert.match(r.method, /Luo et al\. 2018/);
  assert.match(r.method, /Shi et al\. 2020/);
  assert.match(meanSdFromSummary({ n: 16, min: 2, median: 5, max: 11 }, { mean: "wan" }).method, /Wan et al\. 2014/);
});

test("idealised normal data (mean 50, SD 10, huge n) come back as 50 and 10", () => {
  const z = 0.6744897502;
  const r = meanSdFromSummary({ n: 1_000_000, q1: 50 - 10 * z, median: 50, q3: 50 + 10 * z });
  close(r.mean, 50, 1e-3);
  close(r.sd, 10, 1e-2);
});

test("skewed quartiles produce a warning, inconsistent input is refused", () => {
  const r = meanSdFromSummary({ n: 50, q1: 1, median: 2, q3: 30 });
  assert.ok(r.warnings.some((w) => w.includes("skewed")));
  assert.throws(() => meanSdFromSummary({ n: 50, q1: 5, median: 2, q3: 9 }), /between the first and third quartile/);
  assert.throws(() => meanSdFromSummary({ n: 50, median: 2 }), /minimum and maximum, the quartiles/);
  assert.throws(() => meanSdFromSummary({ n: 1, min: 1, median: 2, max: 3 }), /at least 2/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { shapiroWilk } from "../../src/statistics/shapiro.ts";
import { checkEqualVariance, checkNormality, chiSquare, crossTab, fisherExact, hedgesJ, kruskalWallis, leveneTest, mannWhitney, oneWayAnova, pairedT, pearson, spearman, studentT, welchAnova, welchT } from "../../src/statistics/tests.ts";
import { describeValues } from "../../src/statistics/index.ts";
import { fSf, tTwoSided } from "../../src/statistics/dist.ts";

// Hand-written data. Reference values are either worked by hand in the comments, or published: Fisher's tea-tasting
// table (Fisher 1935; p = 34/70), and the Shapiro & Wilk (1965) example of 11 men's weights, W = 0.79.
const close = (a: number | null, b: number, tol: number, msg?: string) => assert.ok(a !== null && Math.abs(a - b) <= tol, `${msg ?? ""} expected ${b}, got ${a}`);

test("descriptives: mean, SD, median and type-7 quartiles of 1..8, with missing counted", () => {
  const d = describeValues([1, 2, 3, 4, 5, 6, 7, 8], 10);
  assert.equal(d.n, 8);
  assert.equal(d.missing, 2);
  close(d.mean, 4.5, 1e-12);
  close(d.sd, Math.sqrt(6), 1e-12); // sum of squares 42 / 7
  close(d.median, 4.5, 1e-12);
  close(d.q1, 2.75, 1e-12);
  close(d.q3, 6.25, 1e-12);
  close(d.iqr, 3.5, 1e-12);
});

test("Shapiro-Wilk: n = 3 is exact, and the published 1965 example gives W = 0.79", () => {
  const r = shapiroWilk([1, 2, 4]);
  close(r.w, 4.5 / (14 / 3), 1e-12); // (0.7071 * (4 - 1))^2 / sum of squares 14/3
  close(r.p, (6 / Math.PI) * (Math.asin(Math.sqrt(r.w)) - Math.asin(Math.sqrt(0.75))), 1e-12);
  const weights = shapiroWilk([148, 154, 158, 160, 161, 162, 166, 170, 182, 195, 236]);
  close(weights.w, 0.79, 0.005);
  assert.ok(weights.p < 0.01);
  assert.throws(() => shapiroWilk([1, 2]));
  assert.throws(() => shapiroWilk([5, 5, 5, 5]));
});

test("normality check names the test, the group and a warning when it fails", () => {
  const c = checkNormality([{ name: "A", values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, { name: "B", values: [1, 1, 1, 1, 2, 2, 3, 40, 90, 200] }, { name: "C", values: [1, 2] }]);
  assert.equal(c[0]!.passed, true);
  assert.equal(c[1]!.passed, false);
  assert.equal(c[2]!.passed, null);
  assert.equal(c[1]!.test, "Shapiro-Wilk");
  assert.equal(c[1]!.group, "B");
});

test("Welch t test by hand: [1..5] against [2,4,..,10]", () => {
  const r = welchT([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]);
  // means 3 and 6; variances 2.5 and 10; SE = sqrt(2.5/5 + 10/5) = sqrt(2.5)
  close(r.statistic, -3 / Math.sqrt(2.5), 1e-12);
  close(r.df as number, 2.5 ** 2 / (0.25 / 4 + 4 / 4), 1e-12); // 5.88235...
  close(r.p, tTwoSided(r.statistic!, r.df as number), 1e-14);
  assert.equal(r.test, "Welch's t test");
  assert.ok(r.method.includes("Welch-Satterthwaite"));
  assert.equal(r.n.join(), "5,5");
  assert.ok(r.effect && r.effect.lower! < r.effect.value && r.effect.value < r.effect.upper!);
  assert.ok(r.assumptions.length >= 2);
});

test("Student t test by hand: pooled variance (2.5 + 10)/2 = 6.25", () => {
  const r = studentT([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]);
  close(r.statistic, -3 / Math.sqrt(6.25 * (2 / 5)), 1e-12);
  assert.equal(r.df, 8);
  assert.ok(r.assumptions.some((a) => a.name === "Equal variances"));
});

test("Student t test warns about unequal variances and suggests Welch", () => {
  const r = studentT([5, 5.1, 4.9, 5.05, 4.95, 5.02, 4.98, 5.01], [1, 9, 3, 12, 0, 15, 4, 20]);
  assert.ok(r.warnings.some((w) => w.startsWith("Equal variances")));
  assert.ok(r.suggestion?.includes("Welch"));
});

test("a non-normal group triggers a warning and the Mann-Whitney suggestion", () => {
  const r = welchT([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 1, 1, 1, 2, 2, 3, 40, 90, 200]);
  assert.ok(r.warnings.some((w) => w.startsWith("Normality")));
  assert.ok(r.suggestion?.includes("Mann-Whitney"));
});

test("paired t test by hand: differences 1,2,3,2 have mean 2 and SD sqrt(2/3)", () => {
  const r = pairedT([2, 4, 6, 6], [1, 2, 3, 4]);
  close(r.statistic, 2 / (Math.sqrt(2 / 3) / 2), 1e-12);
  assert.equal(r.df, 3);
  assert.throws(() => pairedT([1, 2, 3], [1, 2]), /same number/);
});

test("Mann-Whitney: complete separation of 3 and 3 gives U = 0 and the exact p = 2/20", () => {
  const r = mannWhitney([1, 2, 3], [4, 5, 6]);
  assert.equal(r.statistic, 0);
  close(r.p, 0.1, 1e-12);
  assert.ok(r.method.includes("exact"));
  close(r.effect!.value, -1, 1e-12);
});

test("Mann-Whitney with ties uses the normal approximation and says so", () => {
  const r = mannWhitney([1, 2, 2, 3, 5], [2, 4, 6, 7, 7, 9]);
  assert.ok(r.method.includes("normal approximation"));
  assert.ok(r.method.includes("tie correction"));
  assert.ok(r.warnings.length === 1);
  assert.equal(r.statistic, 4);
});

test("Pearson by hand: x = 1..5, y = 2,1,4,3,5 gives r = 0.8, t = 0.8 sqrt(3)/0.6", () => {
  const r = pearson([1, 2, 3, 4, 5], [2, 1, 4, 3, 5]);
  close(r.effect!.value, 0.8, 1e-12);
  close(r.statistic, (0.8 * Math.sqrt(3)) / 0.6, 1e-12);
  assert.equal(r.df, 3);
  const z = Math.atanh(0.8);
  close(r.effect!.lower, Math.tanh(z - 1.959964 / Math.sqrt(2)), 1e-5);
  assert.throws(() => pearson([1, 1, 1], [1, 2, 3]), /constant/);
});

test("Spearman equals Pearson on the ranks, and is 1 for any increasing relationship", () => {
  close(spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5]).effect!.value, 0.8, 1e-12);
  close(spearman([1, 2, 3, 4, 5, 6], [1, 8, 27, 64, 125, 216]).effect!.value, 1, 1e-12);
});

test("one-way ANOVA by hand: SSB = 26, SSW = 6, F(2,6) = 13", () => {
  const g = [{ name: "a", values: [1, 2, 3] }, { name: "b", values: [2, 3, 4] }, { name: "c", values: [5, 6, 7] }];
  const r = oneWayAnova(g);
  close(r.statistic, 13, 1e-12);
  assert.deepEqual(r.df, [2, 6]);
  close(r.p, fSf(13, 2, 6), 1e-14);
  close(r.effect!.value, 26 / 32, 1e-12); // eta squared = SSB / SST
  assert.ok(r.effect!.lower! < r.effect!.value && r.effect!.value < r.effect!.upper!);
});

test("Kruskal-Wallis by hand with ties: H = 6.0565", () => {
  const g = [{ name: "a", values: [1, 2, 3] }, { name: "b", values: [2, 3, 4] }, { name: "c", values: [5, 6, 7] }];
  const r = kruskalWallis(g);
  const h0 = (12 / 90) * (64 / 3 + 169 / 3 + 576 / 3) - 30;
  close(r.statistic, h0 / (1 - 12 / 720), 1e-12);
  assert.equal(r.df, 2);
  // The bootstrap interval is the same on every run.
  assert.deepEqual(kruskalWallis(g).effect, r.effect);
});

test("Welch's ANOVA by hand: equal sizes and variances give F = 13 / (1 + 2(k-2)/(k^2-1) * 2/3) = 11.143", () => {
  const g = [{ name: "a", values: [1, 2, 3] }, { name: "b", values: [2, 3, 4] }, { name: "c", values: [5, 6, 7] }];
  const r = welchAnova(g);
  close(r.statistic, 13 / (1 + ((2 * 1) / 8) * (2 / 3)), 1e-9);
  close((r.df as number[])[1]!, 8 / (3 * (2 / 3)), 1e-9);
});

test("ANOVA suggests Welch's ANOVA when variances differ", () => {
  const r = oneWayAnova([{ name: "a", values: [5, 5.1, 4.9, 5.05, 4.95, 5.02] }, { name: "b", values: [1, 9, 3, 12, 0, 15] }, { name: "c", values: [6, 6.1, 5.9, 6.05, 5.95, 6.02] }]);
  assert.ok(r.suggestion?.includes("Welch's ANOVA"));
});

test("Levene / Brown-Forsythe: identical spreads give statistic 0", () => {
  const r = leveneTest([{ name: "a", values: [1, 2, 3, 4, 5] }, { name: "b", values: [11, 12, 13, 14, 15] }]);
  close(r.statistic, 0, 1e-12);
  assert.ok(r.method.startsWith("Brown-Forsythe"));
  assert.equal(checkEqualVariance([{ name: "a", values: [1] }, { name: "b", values: [2] }]).passed, null);
});

test("chi-square by hand: [[10,20],[20,10]] has expected 15 and chi-square 6.667 on 1 df (p = 0.0098)", () => {
  const r = chiSquare({ rows: ["a", "b"], cols: ["x", "y"], counts: [[10, 20], [20, 10]] });
  close(r.statistic, (4 * 25) / 15, 1e-12);
  close(r.p, 0.0098, 5e-5);
  close(r.effect!.value, Math.sqrt(6.666667 / 60), 1e-6); // Cramer's V = phi
  assert.equal(r.estimate!.name, "Odds ratio");
  close(r.estimate!.value, 0.25, 1e-12);
  const y = chiSquare({ rows: ["a", "b"], cols: ["x", "y"], counts: [[10, 20], [20, 10]] }, { yates: true });
  close(y.statistic, (4 * (5 - 0.5) ** 2) / 15, 1e-12); // every |O - E| is 5
  assert.ok(y.method.includes("Yates"));
});

test("chi-square warns about small expected counts and offers Fisher's test for a 2 x 2 table", () => {
  const r = chiSquare({ rows: ["a", "b"], cols: ["x", "y"], counts: [[3, 1], [1, 3]] });
  assert.ok(r.warnings.some((w) => w.includes("expected counts")));
  assert.ok(r.suggestion?.includes("Fisher"));
});

test("Fisher's exact test: Fisher's tea-tasting table [[3,1],[1,3]] has p = 34/70 = 0.4857", () => {
  const r = fisherExact(3, 1, 1, 3);
  close(r.p, 34 / 70, 1e-12);
  assert.equal(r.statistic, null);
  close(r.effect!.value, 9, 1e-12);
  assert.throws(() => fisherExact(1.5, 1, 1, 1), /whole-number/);
});

test("crossTab counts each pair", () => {
  const t = crossTab(["a", "a", "b", "b", "b"], ["x", "y", "x", "x", "y"]);
  assert.deepEqual(t.counts, [[1, 1], [2, 1]]);
});

test("Hedges' J correction approaches 1 and equals 1 - 3/(4m - 1) closely", () => {
  close(hedgesJ(100), 1 - 3 / (4 * 100 - 1), 1e-5);
  assert.ok(hedgesJ(5) < 1);
});

test("a test needs enough values and says so", () => {
  assert.throws(() => welchT([1], [1, 2, 3]), /at least 2 values/);
});

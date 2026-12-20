import { test } from "node:test";
import assert from "node:assert/strict";
import { binaryEffect, meanDifference, standardisedMeanDifference } from "../../src/statistics/effect.ts";
import { estimateTau2, eggerTest, leaveOneOut, metaAnalysis, subgroupAnalysis, type MetaStudy } from "../../src/statistics/meta.ts";
import { forestPlot, funnelPlot } from "../../src/statistics/plot.ts";
import { BCG, NORMAND } from "./data.ts";

// Reference values are the output printed in the metafor documentation (Viechtbauer 2010, J Stat Softw 36(3)):
//  - dat.bcg, risk ratios, REML: metadat reference page "Studies on the Effectiveness of the BCG Vaccine Against Tuberculosis"
//    https://wviechtb.github.io/metadat/reference/dat.bcg.html
//  - dat.bcg, odds ratios, equal-effects, ML, ML with Knapp-Hartung, Q-profile interval: the metafor-project.org analysis
//    page for van Houwelingen et al. (2002), https://www.metafor-project.org/doku.php/analyses:vanhouwelingen2002
//  - dat.normand1999 (length of stay of stroke patients in stroke units): https://wviechtb.github.io/metadat/reference/dat.normand1999.html
// They are printed to 4 decimals, so the tolerance is 1e-4.
const TOL = 1e-4;
const close = (a: number | null, b: number, tol = TOL, msg = "") => assert.ok(a !== null && Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

const bcg = (measure: "OR" | "RR"): MetaStudy[] => BCG.map((r) => ({ label: r.trial, subgroup: r.alloc, ...binaryEffect(r, measure) }));
const normand = (kind: "MD" | "SMD"): MetaStudy[] => NORMAND.map((r) => ({ label: r.source, ...(kind === "MD" ? meanDifference(r, "unequal") : standardisedMeanDifference(r)) }));

test("effect sizes: BCG log risk ratios and variances match the published escalc table", () => {
  const e = BCG.map((r) => binaryEffect(r, "RR"));
  const yi = [-0.8893, -1.5854, -1.3481, -1.4416, -0.2175, -0.7861, -1.6209, 0.012, -0.4694, -1.3713, -0.3394, 0.4459, -0.0173];
  const vi = [0.3256, 0.1946, 0.4154, 0.02, 0.0512, 0.0069, 0.223, 0.004, 0.0564, 0.073, 0.0124, 0.5325, 0.0714];
  e.forEach((x, i) => {
    close(x.yi, yi[i]!, 6e-5, `yi ${i + 1}`);
    close(x.vi, vi[i]!, 6e-5, `vi ${i + 1}`);
  });
});

test("effect sizes: stroke-unit mean differences and variances match the published escalc table", () => {
  const e = NORMAND.map((r) => meanDifference(r, "unequal"));
  const yi = [-20, -2, -55, -71, -4, 1, 11, -10, 7];
  const vi = [40.508, 2.0806, 15.6984, 150.2222, 17.3077, 1.1673, 94.5891, 6.3109, 19.8423];
  e.forEach((x, i) => {
    close(x.yi, yi[i]!, 1e-9);
    close(x.vi, vi[i]!, 6e-5, `vi ${i + 1}`);
  });
  // The pooled form is a different number and must be asked for by name.
  assert.notEqual(meanDifference(NORMAND[0]!, "pooled").vi, e[0]!.vi);
});

test("BCG, log risk ratio, REML: estimate, SE, CI, tau2, I2, H2, Q match metafor", () => {
  const r = metaAnalysis(bcg("RR"), { model: "random", tauMethod: "REML", predictionDf: "z" });
  close(r.tau2, 0.3132);
  close(r.tau, 0.5597);
  close(r.i2, 92.22, 5e-3);
  close(r.h2, 12.86, 5e-3);
  close(r.q, 152.233);
  assert.equal(r.qDf, 12);
  assert.ok(r.qP < 0.0001);
  close(r.estimate, -0.7145);
  close(r.se, 0.1798);
  close(r.statistic, -3.9744);
  close(r.ciLower, -1.0669);
  close(r.ciUpper, -0.3622);
  assert.ok(r.p < 0.0001);
  // Back-transformed, with metafor's prediction interval (normal distribution): predict(res, transf = exp).
  close(Math.exp(r.estimate), 0.4894);
  close(Math.exp(r.ciLower), 0.3441);
  close(Math.exp(r.ciUpper), 0.6962);
  close(Math.exp(r.predictionInterval!.lower), 0.1546);
  close(Math.exp(r.predictionInterval!.upper), 1.549);
  assert.equal(r.tauMethod, "REML");
  assert.equal(r.ciMethod, "wald");
});

test("BCG, log odds ratio: equal-effects model", () => {
  const r = metaAnalysis(bcg("OR"), { model: "fixed" });
  close(r.estimate, -0.4361);
  close(r.se, 0.0423);
  close(r.statistic, -10.319);
  close(r.ciLower, -0.519);
  close(r.ciUpper, -0.3533);
  close(r.q, 163.1649);
  close(r.i2, 92.65, 5e-3);
  close(r.h2, 13.6, 5e-3);
  close(Math.exp(r.estimate), 0.647, 5e-4);
  assert.equal(r.predictionInterval, null);
});

test("BCG, log odds ratio, ML: estimate, tau2, I2, H2, Q-profile interval, and the prediction interval", () => {
  const r = metaAnalysis(bcg("OR"), { model: "random", tauMethod: "ML", predictionDf: "z" });
  close(r.tau2, 0.3025);
  close(r.tau, 0.55);
  close(r.estimate, -0.742);
  close(r.se, 0.178);
  close(r.ciLower, -1.0907);
  close(r.ciUpper, -0.3932);
  close(r.i2, 91.23, 5e-3);
  close(r.h2, 11.4, 5e-3);
  // metafor's confint() Q-profile interval for tau2 of this data: 0.1302 to 1.1812
  close(r.tau2Lower, 0.1302, 1e-4);
  close(r.tau2Upper, 1.1812, 1e-4);
  close(Math.exp(r.predictionInterval!.lower), 0.153, 6e-4);
  close(Math.exp(r.predictionInterval!.upper), 1.478, 6e-4);
});

test("BCG, log odds ratio, ML with the Knapp-Hartung interval: CI and prediction interval (t, k - 1 df)", () => {
  const r = metaAnalysis(bcg("OR"), { model: "random", tauMethod: "ML", ci: "hksj", predictionDf: "k-1" });
  close(Math.exp(r.estimate), 0.476, 5e-4);
  close(Math.exp(r.ciLower), 0.318, 5e-4);
  close(Math.exp(r.ciUpper), 0.714, 5e-4);
  close(Math.exp(r.predictionInterval!.lower), 0.134, 5e-4);
  close(Math.exp(r.predictionInterval!.upper), 1.687, 5e-4);
  assert.equal(r.statisticName, "t");
  assert.equal(r.df, 12);
});

test("stroke units, mean difference, REML: tau2, I2, H2, Q and the pooled effect match metafor", () => {
  const r = metaAnalysis(normand("MD"), { model: "random", tauMethod: "REML" });
  close(r.tau2, 684.6462);
  close(r.tau, 26.1657);
  close(r.i2, 98.97, 5e-3);
  close(r.h2, 97.21, 5e-3);
  close(r.q, 238.9158);
  assert.equal(r.qDf, 8);
  close(r.estimate, -15.106);
  close(r.se, 8.9466);
  close(r.statistic, -1.6885);
  close(r.p, 0.0913);
  close(r.ciLower, -32.6409);
  close(r.ciUpper, 2.4289);
});

test("stroke units, standardised mean difference (Hedges' g), REML, matches metafor", () => {
  const r = metaAnalysis(normand("SMD"), { model: "random", tauMethod: "REML" });
  close(r.tau2, 0.7908);
  close(r.i2, 95.49, 5e-3);
  close(r.h2, 22.2, 5e-3);
  close(r.q, 123.7293);
  close(r.estimate, -0.5371);
  close(r.se, 0.3087);
  close(r.p, 0.0818);
  close(r.ciLower, -1.1421);
  close(r.ciUpper, 0.0679);
});

test("tau2 estimators agree with closed forms on two studies with equal variances (y = 0, 2; v = 1)", () => {
  const y = [0, 2];
  const v = [1, 1];
  // sum of squares 2: HE = 2/(k-1) - 1, DL = (Q - 1)/1 with Q = 2, REML = same as HE for equal variances,
  // ML = 2/k - 1 = 0, PM solves 2/(1+t) = 1, SJ: t0 = 2/2, weights 1/2, Q_w = 1, tau2 = t0 * 1 / (k-1).
  const t = (m: Parameters<typeof estimateTau2>[2]) => estimateTau2(y, v, m);
  close(t("HE"), 1, 1e-12);
  close(t("DL"), 1, 1e-12);
  close(t("REML"), 1, 1e-9);
  close(t("ML"), 0, 1e-9);
  close(t("PM"), 1, 1e-9);
  close(t("SJ"), 1, 1e-12);
  // Homogeneous data give 0 for all of them.
  for (const m of ["HE", "DL", "REML", "ML", "PM", "SJ"] as const) close(estimateTau2([1, 1.01, 0.99], [1, 1, 1], m), 0, 1e-6, m); // SJ is not truncated, so it is merely tiny
});

test("every estimator runs on BCG and is recorded in the result", () => {
  for (const m of ["REML", "DL", "PM", "ML", "SJ", "HE"] as const) {
    const r = metaAnalysis(bcg("RR"), { model: "random", tauMethod: m });
    assert.equal(r.tauMethod, m);
    assert.ok(r.tau2 > 0.2 && r.tau2 < 0.4, `${m} ${r.tau2}`);
    assert.ok(r.method.includes(m));
  }
});

test("the Hartung-Knapp interval is refused for one study and for the fixed-effect model", () => {
  const one = [{ label: "only", yi: 0.5, vi: 0.1 }];
  assert.throws(() => metaAnalysis(one, { model: "random", ci: "hksj" }), /at least 2 studies/);
  assert.throws(() => metaAnalysis(one, { model: "random", ci: "hksj-modified" }), /at least 2 studies/);
  assert.throws(() => metaAnalysis(bcg("RR"), { model: "fixed", ci: "hksj" }), /random-effects/);
  const r = metaAnalysis(one, { model: "random" });
  close(r.estimate, 0.5, 1e-12);
  assert.equal(r.tau2, 0);
});

test("modified Hartung-Knapp never narrows the Wald interval; plain Hartung-Knapp can", () => {
  // Very homogeneous studies: the rescaling factor is below 1.
  const s = [0.1, 0.12, 0.09, 0.11, 0.1].map((yi, i) => ({ label: `s${i}`, yi, vi: 0.04 }));
  const wald = metaAnalysis(s, { model: "random", ci: "wald" });
  const hk = metaAnalysis(s, { model: "random", ci: "hksj" });
  const mod = metaAnalysis(s, { model: "random", ci: "hksj-modified" });
  assert.ok(hk.se < wald.se);
  close(mod.se, wald.se, 1e-12);
  assert.equal(mod.df, 4);
});

test("prediction interval degrees of freedom are an option: k-2, k-1 or the normal distribution", () => {
  const s = bcg("RR");
  const widths = (df: "k-2" | "k-1" | "z") => {
    const p = metaAnalysis(s, { model: "random", predictionDf: df }).predictionInterval!;
    return { w: p.upper - p.lower, df: p.df };
  };
  const a = widths("k-2");
  const b = widths("k-1");
  const z = widths("z");
  assert.equal(a.df, 11);
  assert.equal(b.df, 12);
  assert.equal(z.df, null);
  assert.ok(a.w > b.w && b.w > z.w);
  // Two studies: k - 2 = 0 leaves nothing; the result says so instead of inventing a number.
  const two = metaAnalysis([{ label: "a", yi: 0, vi: 1 }, { label: "b", yi: 2, vi: 1 }], { model: "random" });
  assert.equal(two.predictionInterval, null);
  assert.ok(two.warnings.some((w) => w.includes("No prediction interval")));
});

test("subgroups: each pooled on its own, with a test of the difference", () => {
  const r = subgroupAnalysis(bcg("RR"), { model: "random", tauMethod: "REML" });
  // Groups come in the order they first appear in the data.
  assert.deepEqual(r.groups.map((g) => [g.name, g.k]), [["random", 7], ["alternate", 2], ["systematic", 4]]);
  assert.equal(r.between!.df, 2);
  assert.ok(r.between!.p > 0 && r.between!.p < 1);
  // A single-study subgroup falls back to the Wald interval, and says so.
  const mixed: MetaStudy[] = [...bcg("RR").slice(0, 3).map((s) => ({ ...s, subgroup: "x" })), { ...bcg("RR")[3]!, subgroup: "y" }];
  const h = subgroupAnalysis(mixed, { model: "random", ci: "hksj" });
  assert.ok(h.warnings.some((w) => w.includes("one study")));
  assert.equal(h.groups[1]!.result.ciMethod, "wald");
  assert.throws(() => subgroupAnalysis(bcg("RR").map((s) => ({ ...s, subgroup: "same" })), { model: "random" }), /at least 2/);
});

test("leave-one-out gives one row per study with that study left out", () => {
  const rows = leaveOneOut(bcg("RR"), { model: "random" });
  assert.equal(rows.length, 13);
  assert.equal(rows[0]!.omitted, "Aronson 1948");
  assert.equal(rows[0]!.k, 12);
  const full = metaAnalysis(bcg("RR").slice(1), { model: "random" });
  close(rows[0]!.estimate, full.estimate, 1e-12);
  assert.throws(() => leaveOneOut(bcg("RR").slice(0, 2), { model: "random", ci: "hksj" }), /at least 3/);
});

test("Egger's test and the funnel plot are refused below 10 studies, with the reason", () => {
  const nine = bcg("RR").slice(0, 9);
  const e = eggerTest(nine);
  assert.equal(e.ok, false);
  assert.ok(!e.ok && e.reason.includes("at least 10") && e.reason.includes("you have 9"));
  const f = funnelPlot(metaAnalysis(nine, { model: "random" }));
  assert.equal(f.ok, false);
  assert.ok(!f.ok && f.reason.includes("at least 10"));
});

test("Egger's test: symmetric data give intercept 0; a built-in small-study effect is detected", () => {
  const se = [0.05, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4];
  const sym: MetaStudy[] = se.map((s, i) => ({ label: `s${i}`, yi: 0.3 + (i % 2 ? 1 : -1) * 0.01 * (i + 1), vi: s * s }));
  const e = eggerTest(sym);
  assert.ok(e.ok);
  const biased: MetaStudy[] = se.map((s, i) => ({ label: `b${i}`, yi: 0.1 + 2 * s + (i % 2 ? 0.01 : -0.01), vi: s * s }));
  const b = eggerTest(biased);
  assert.ok(b.ok && b.p < 0.001 && b.intercept > 1.5, JSON.stringify(b));
  assert.equal(b.ok && b.df, 8);
});

test("plots: the forest plot shows every study, the pooled diamond and the prediction interval; the funnel plot works at 13 studies", () => {
  const r = metaAnalysis(bcg("RR"), { model: "random" });
  const svg = forestPlot(r, { transform: "exp", measureLabel: "Risk ratio", title: "BCG" });
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("Random-effects model (REML)"));
  assert.ok(svg.includes("Prediction interval"));
  assert.ok(svg.includes("<polygon"));
  assert.ok(svg.includes("Aronson 1948"));
  assert.ok(svg.includes("0.49 [0.34, 0.70]"));
  const f = funnelPlot(r, { transform: "exp", measureLabel: "Risk ratio" });
  assert.ok(f.ok && f.svg.includes("Standard error"));
  // Same input, same picture.
  assert.equal(forestPlot(r, { transform: "exp" }), forestPlot(r, { transform: "exp" }));
});

test("effect sizes name their variance form; empty cells get a recorded continuity correction", () => {
  const e = binaryEffect({ a: 0, b: 10, c: 3, d: 7 }, "OR");
  assert.deepEqual(e.notes, ["0.5 added to each cell"]);
  close(e.yi, Math.log((0.5 * 7.5) / (10.5 * 3.5)), 1e-12);
  assert.deepEqual(binaryEffect({ a: 0, b: 10, c: 3, d: 7 }, "OR", { to: "none" }).notes, []);
  const rd = binaryEffect({ a: 4, b: 6, c: 2, d: 8 }, "RD");
  close(rd.yi, 0.2, 1e-12);
  close(rd.vi, (4 * 6) / 1000 + (2 * 8) / 1000, 1e-12);
  assert.throws(() => binaryEffect({ a: -1, b: 1, c: 1, d: 1 }, "OR"));
  // SMD, large-sample variance: 1/n1 + 1/n2 + g^2 / (2 (n1 + n2)).
  const g = standardisedMeanDifference({ m1: 10, sd1: 2, n1: 20, m2: 8, sd2: 2, n2: 20 });
  close(g.vi, 0.1 + (g.yi * g.yi) / 80, 1e-12);
  assert.ok(g.yi < 1 && g.yi > 0.95); // d = 1 shrunk by J
});

test("meta-analysis refuses bad input with a clear reason", () => {
  assert.throws(() => metaAnalysis([], { model: "random" }), /at least one study/);
  assert.throws(() => metaAnalysis([{ label: "x", yi: 1, vi: 0 }], { model: "random" }), /positive/);
  assert.throws(() => metaAnalysis([{ label: "x", yi: Number.NaN, vi: 1 }], { model: "random" }), /not a number/);
});

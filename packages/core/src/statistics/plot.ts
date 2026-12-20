// Forest and funnel plots, drawn as plain SVG with the same small toolkit (svg.ts) the figures use. Dimensions are in mm.

import { OKABE_ITO, el, line, linear, niceTicks, rect, svgDocument, text, tickLabel } from "../svg.ts";
import { MIN_STUDIES_FUNNEL, type MetaResult } from "./meta.ts";

export interface PlotOptions {
  /** "exp" draws a log-scale effect (log odds ratio, log risk ratio) on the ratio scale. Default "identity". */
  transform?: "identity" | "exp";
  /** Name of the effect measure, for the axis label, for example "Risk ratio". */
  measureLabel?: string;
  title?: string;
}

const RATIO_TICKS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
const fmt = (v: number): string => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 0.1 ? v.toFixed(2) : v.toPrecision(2));

/** Forest plot: one row per study (square sized by weight, line = confidence interval), the pooled diamond and the prediction interval. */
export function forestPlot(r: MetaResult, o: PlotOptions = {}): string {
  const tf = o.transform === "exp" ? Math.exp : (x: number) => x;
  const rows = r.studies;
  const W = 175;
  const rowH = 5.6;
  const fs = 2.7;
  const top = 12;
  const labelX = 3;
  const px0 = 68;
  const px1 = 128;
  const estX = 133;
  const lines = rows.length + 3 + (r.predictionInterval ? 1 : 0);
  const H = top + lines * rowH + 16;

  const all = [...rows.flatMap((s) => [s.ciLower, s.ciUpper]), r.ciLower, r.ciUpper, ...(r.predictionInterval ? [r.predictionInterval.lower, r.predictionInterval.upper] : [])];
  // The no-effect line (0, or 1 on the ratio scale) is always inside the plot.
  let lo = Math.min(...all, 0);
  let hi = Math.max(...all, 0);
  if (!(hi > lo)) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.05;
  lo -= pad;
  hi += pad;
  let ticks: number[];
  if (o.transform === "exp") {
    ticks = RATIO_TICKS.filter((t) => Math.log(t) >= lo - 1e-9 && Math.log(t) <= hi + 1e-9);
    if (ticks.length < 2) ticks = [1];
  } else ticks = niceTicks(lo, hi, 5).ticks.filter((t) => t >= lo && t <= hi);
  const x = linear(lo, hi, px0, px1);
  const clip = (v: number) => Math.max(lo, Math.min(hi, v));
  const out: string[] = [];
  const y = (i: number) => top + (i + 0.5) * rowH;
  const t = (xx: number, yy: number, s: string, extra: { anchor?: "start" | "middle" | "end"; weight?: "normal" | "bold"; size?: number } = {}) => text(xx, yy, s, { size: extra.size ?? fs, baseline: "middle", ...extra });

  out.push(rect(0, 0, W, H, { fill: "#FFFFFF" }));
  if (o.title) out.push(t(labelX, 5, o.title, { weight: "bold", size: fs * 1.15 }));
  const head = top - 1.5;
  out.push(t(labelX, head, "Study", { weight: "bold" }), t(estX, head, `${o.measureLabel ?? "Effect"} [${Math.round(r.level * 100)}% CI]`, { weight: "bold" }), t(W - 3, head, "Weight", { weight: "bold", anchor: "end" }));
  const nullX = x(0);
  const axisY = top + (rows.length + 2 + (r.predictionInterval ? 1 : 0)) * rowH + 1;
  out.push(line(nullX, top, nullX, axisY, "#666666", 0.2, "1 0.8"));

  rows.forEach((s, i) => {
    const yy = y(i);
    const size = 1 + 2.2 * Math.sqrt(s.weight / Math.max(...rows.map((q) => q.weight)));
    out.push(t(labelX, yy, s.label.length > 38 ? `${s.label.slice(0, 37)}…` : s.label));
    out.push(line(x(clip(s.ciLower)), yy, x(clip(s.ciUpper)), yy, "#000000", 0.25));
    out.push(rect(x(s.yi) - size / 2, yy - size / 2, size, size, { fill: OKABE_ITO.blue }));
    out.push(t(estX, yy, `${fmt(tf(s.yi))} [${fmt(tf(s.ciLower))}, ${fmt(tf(s.ciUpper))}]`));
    out.push(t(W - 3, yy, `${s.weight.toFixed(1)}%`, { anchor: "end" }));
  });

  const py = y(rows.length + 1);
  const label = r.model === "fixed" ? "Fixed-effect model" : `Random-effects model (${r.tauMethod}${r.ciMethod === "wald" ? "" : `, ${r.ciMethod.toUpperCase()}`})`;
  out.push(t(labelX, py, label, { weight: "bold" }));
  const d = 1.9;
  out.push(el("polygon", { points: `${x(clip(r.ciLower))},${py} ${x(r.estimate)},${py - d} ${x(clip(r.ciUpper))},${py} ${x(r.estimate)},${py + d}`, fill: "#000000" }));
  out.push(t(estX, py, `${fmt(tf(r.estimate))} [${fmt(tf(r.ciLower))}, ${fmt(tf(r.ciUpper))}]`, { weight: "bold" }));
  out.push(t(W - 3, py, "100%", { anchor: "end", weight: "bold" }));
  let next = rows.length + 2;
  if (r.predictionInterval) {
    const qy = y(next++);
    const pi = r.predictionInterval;
    out.push(t(labelX, qy, "Prediction interval"));
    out.push(line(x(clip(pi.lower)), qy, x(clip(pi.upper)), qy, OKABE_ITO.vermillion, 0.5));
    out.push(line(x(clip(pi.lower)), qy - 1, x(clip(pi.lower)), qy + 1, OKABE_ITO.vermillion, 0.4), line(x(clip(pi.upper)), qy - 1, x(clip(pi.upper)), qy + 1, OKABE_ITO.vermillion, 0.4));
    out.push(t(estX, qy, `[${fmt(tf(pi.lower))}, ${fmt(tf(pi.upper))}]`));
  }

  // Axis.
  out.push(line(px0, axisY, px1, axisY, "#000000", 0.25));
  const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : 1;
  for (const tk of ticks) {
    const pos = o.transform === "exp" ? x(Math.log(tk)) : x(tk);
    out.push(line(pos, axisY, pos, axisY + 1.2, "#000000", 0.25), t(pos, axisY + 3.6, o.transform === "exp" ? String(tk) : tickLabel(tk, step), { anchor: "middle", size: fs * 0.95 }));
  }
  out.push(t((px0 + px1) / 2, axisY + 7.4, o.measureLabel ?? "Effect", { anchor: "middle" }));
  const het = `Heterogeneity: Q = ${r.q.toFixed(2)} (df = ${r.qDf}, p ${r.qP < 0.001 ? "< 0.001" : `= ${r.qP.toFixed(3)}`}), I² = ${r.i2.toFixed(1)}%${r.model === "random" ? `, tau² = ${r.tau2.toPrecision(3)}` : ""}`;
  out.push(t(labelX, H - 3, het, { size: fs * 0.95 }));
  const desc = `Forest plot of ${r.k} studies. Pooled ${o.measureLabel ?? "effect"} ${fmt(tf(r.estimate))}, ${Math.round(r.level * 100)}% CI ${fmt(tf(r.ciLower))} to ${fmt(tf(r.ciUpper))}. ${r.method}.`;
  return svgDocument(W, H, out, { title: o.title ?? "Forest plot", desc, id: "forest" });
}

export type FunnelResult = { ok: true; svg: string } | { ok: false; reason: string };

/** Funnel plot: effect against standard error (large studies at the top), with the pooled estimate and the limits within which studies would fall without bias or heterogeneity. */
export function funnelPlot(r: MetaResult, o: PlotOptions = {}): FunnelResult {
  if (r.k < MIN_STUDIES_FUNNEL) return { ok: false, reason: `A funnel plot needs at least ${MIN_STUDIES_FUNNEL} studies (you have ${r.k}): with fewer, its shape says nothing reliable about bias.` };
  const tf = o.transform === "exp" ? Math.exp : (v: number) => v;
  const W = 110;
  const H = 95;
  const left = 16;
  const right = W - 6;
  const topY = 8;
  const botY = H - 18;
  const maxSe = Math.max(...r.studies.map((s) => s.se)) * 1.05;
  const zc = 1.959964;
  const spread = Math.max(zc * maxSe, ...r.studies.map((s) => Math.abs(s.yi - r.estimate)));
  const lo = r.estimate - spread * 1.1;
  const hi = r.estimate + spread * 1.1;
  const x = linear(lo, hi, left, right);
  const y = linear(0, maxSe, topY, botY);
  const out: string[] = [rect(0, 0, W, H, { fill: "#FFFFFF" })];
  const fs = 2.7;
  const label = (xx: number, yy: number, s: string, a: "start" | "middle" | "end" = "start", extra: { rotate?: number } = {}) => text(xx, yy, s, { size: fs, anchor: a, baseline: "middle", ...extra });
  // Pseudo confidence limits.
  out.push(el("polygon", { points: `${x(r.estimate)},${y(0)} ${x(r.estimate - zc * maxSe)},${y(maxSe)} ${x(r.estimate + zc * maxSe)},${y(maxSe)}`, fill: "#EEF3F8", stroke: "none" }));
  out.push(line(x(r.estimate), y(0), x(r.estimate - zc * maxSe), y(maxSe), "#888888", 0.2, "1.4 0.8"), line(x(r.estimate), y(0), x(r.estimate + zc * maxSe), y(maxSe), "#888888", 0.2, "1.4 0.8"));
  out.push(line(x(r.estimate), y(0), x(r.estimate), y(maxSe), "#000000", 0.25));
  for (const s of r.studies) out.push(el("circle", { cx: x(s.yi), cy: y(s.se), r: 1, fill: OKABE_ITO.blue, "fill-opacity": 0.85, stroke: "#FFFFFF", "stroke-width": 0.15 }));
  out.push(line(left, botY, right, botY, "#000000", 0.25), line(left, topY, left, botY, "#000000", 0.25));
  const xt = o.transform === "exp" ? RATIO_TICKS.filter((t) => Math.log(t) >= lo && Math.log(t) <= hi).map((t) => ({ pos: x(Math.log(t)), s: String(t) })) : (() => { const nt = niceTicks(lo, hi, 5); return nt.ticks.filter((t) => t >= lo && t <= hi).map((t) => ({ pos: x(t), s: tickLabel(t, nt.step) })); })();
  for (const t of xt) out.push(line(t.pos, botY, t.pos, botY + 1.2, "#000000", 0.25), label(t.pos, botY + 3.6, t.s, "middle"));
  const yt = niceTicks(0, maxSe, 4);
  for (const v of yt.ticks.filter((t) => t >= 0 && t <= maxSe)) out.push(line(left - 1.2, y(v), left, y(v), "#000000", 0.25), label(left - 2, y(v), tickLabel(v, yt.step), "end"));
  out.push(label((left + right) / 2, botY + 8, o.measureLabel ?? "Effect", "middle"), label(4, (topY + botY) / 2, "Standard error", "middle", { rotate: -90 }));
  if (o.title) out.push(text(left, 4, o.title, { size: fs * 1.15, weight: "bold", baseline: "middle" }));
  const desc = `Funnel plot of ${r.k} studies. Pooled ${o.measureLabel ?? "effect"} ${fmt(tf(r.estimate))}. Dashed lines are the 95% limits expected from sampling error alone.`;
  return { ok: true, svg: svgDocument(W, H, out, { title: o.title ?? "Funnel plot", desc, id: "funnel" }) };
}

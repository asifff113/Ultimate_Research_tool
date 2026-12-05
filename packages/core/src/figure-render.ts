// Draws a resolved figure as SVG, by hand, at its final physical size in millimetres.
// One unit in the SVG is one millimetre, so a font size of 2.1 is 6 pt on the page.
// Shapes, dashes and hatches differ between series so the figure still reads in greyscale.

import { type Resolved, dataExtent } from "./figure-data.ts";
import { type MarkerShape, DASHES, MARKER_SHAPES, PATTERN_KINDS, PT, SERIES_COLORS, VIRIDIS, el, line, marker, n, niceTicks, linear, patternDef, polyline, ramp, rect, svgDocument, text, textLines, textOn, textWidth, tickLabel, wrapText } from "./svg.ts";

export interface RenderOptions {
  widthMm: number;
  textPt: number;
  /** Value-axis range shared by sibling panels. */
  range?: [number, number];
  /** Accessible name and description written into the SVG. */
  title?: string;
  desc?: string;
}
export interface Rendered {
  svg: string;
  widthMm: number;
  heightMm: number;
  /** The value-axis range actually used. */
  range?: [number, number];
}

const AXIS = 0.18; // 0.5 pt
const GRID = "#D9D9D9";
const MARK = 1.8; // marker height in mm
const color = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length]!;
const shape = (i: number): MarkerShape => MARKER_SHAPES[i % MARKER_SHAPES.length]!;

export const starsFor = (p: number | null, bound = false): string => (p === null ? "" : p < 0.001 || (bound && p <= 0.001) ? "***" : p < 0.01 ? "**" : p < 0.05 && !(bound && p >= 0.05) ? "*" : "");

interface Ctx {
  d: Resolved;
  W: number;
  T: number; // text size in mm
  id: string;
  defs: string[];
  body: string[];
}

/** The range of the value axis: the data, bars forced to include zero, or the range the researcher or a sibling set. */
export function valueScale(d: Resolved, forced?: [number, number]): { lo: number; hi: number; ticks: number[]; step: number } {
  let [lo, hi] = forced ?? d.spec.range ?? dataExtent(d);
  if (d.spec.chart === "bar") {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (d.spec.chart === "forest") {
    const ref = d.spec.reference ?? 0;
    lo = Math.min(lo, ref);
    hi = Math.max(hi, ref);
  }
  const t = niceTicks(lo, hi, 5);
  // A range someone set is kept as set; data ranges are rounded outward to tick values.
  if (forced ?? d.spec.range) return { lo, hi, ticks: t.ticks.filter((v) => v >= lo - 1e-9 && v <= hi + 1e-9), step: t.step };
  return { lo: t.lo, hi: t.hi, ticks: t.ticks, step: t.step };
}

interface Legend {
  svg: string;
  height: number;
}
function legend(c: Ctx, x0: number, x1: number, y: number, kind: "marker" | "line" | "swatch"): Legend {
  const { d, T } = c;
  if (d.series.length < 2) return { svg: "", height: 0 };
  const out: string[] = [];
  let x = x0;
  let row = 0;
  const rowH = T * 1.5;
  d.series.forEach((s, i) => {
    const w = 4.4 + textWidth(s.name, T) + 2.6;
    if (x + w > x1 && x > x0) {
      x = x0;
      row++;
    }
    const cy = y + row * rowH + rowH / 2;
    if (kind === "swatch") out.push(rect(x, cy - T * 0.45, 3.2, T * 0.9, { fill: `url(#${c.id}-fill${i})`, stroke: "#000000", "stroke-width": 0.15 }));
    else {
      out.push(line(x, cy, x + 3.8, cy, color(i), 0.3, kind === "line" ? DASHES[i % DASHES.length] : undefined));
      out.push(marker(shape(i), x + 1.9, cy, MARK, color(i)));
    }
    out.push(text(x + 4.4, cy, s.name, { size: T, baseline: "middle" }));
    x += w;
  });
  return { svg: out.join(""), height: (row + 1) * rowH + 1 };
}

function starMarks(c: Ctx, at: (i: number) => { x: number; y: number }, anchor: "middle" | "start"): void {
  const sig = c.d.significance;
  if (!sig) return;
  c.d.categories.forEach((_, i) => {
    const s = starsFor(sig.p[i] ?? null, sig.bound[i]);
    if (!s) return;
    const { x, y } = at(i);
    c.body.push(text(x, y, s, { size: c.T * 1.15, anchor, weight: "bold", baseline: "middle" }));
  });
}

const cellValueText = (t: string) => t.replace(/\s*%\s*$/, "");
const axisLabel = (d: Resolved) => (d.unit ? `${d.valueLabel} (${d.unit})` : d.valueLabel);

// ---------- dot / strip ----------

function dot(c: Ctx, o: RenderOptions): number {
  const { d, W, T } = c;
  const k = d.series.length;
  const sc = valueScale(d, o.range);
  const labelLines = d.categories.map((cat) => wrapText(cat, W * 0.34, T, 2));
  const labelW = Math.max(...labelLines.flat().map((l) => textWidth(l, T)), textWidth(d.xLabel, T));
  const left = Math.min(W * 0.4, labelW + 2.2);
  const lg = legend(c, left, W - 1.5, 0.8, "marker");
  const top = 1.2 + lg.height + (d.xLabel ? T * 1.4 : 0);
  const starPad = d.significance ? T * 2.6 : 1.5;
  const right = starPad;
  const slot = 1.95;
  const pitch = Math.max(k * slot + 1.7, labelLines.some((l) => l.length > 1) ? T * 2.5 : T * 1.9, d.replicate ? 4.2 : 0);
  const plotH = pitch * d.categories.length;
  const bottom = 0.8 + 0.7 + T + 1 + T + 1.2;
  const H = top + plotH + bottom;
  const x = linear(sc.lo, sc.hi, left, W - right);
  c.body.push(lg.svg);
  if (d.xLabel) c.body.push(text(left - 1.6, top - T * 0.7, d.xLabel, { size: T, anchor: "end", weight: "bold" }));
  d.categories.forEach((cat, i) => {
    const cy = top + pitch * (i + 0.5);
    c.body.push(line(left, cy, W - right, cy, GRID, 0.1, "0.3 0.5"));
    c.body.push(textLines(left - 1.6, cy, labelLines[i]!, { size: T, anchor: "end" }));
  });
  for (const t of sc.ticks) c.body.push(line(x(t), top, x(t), top + plotH, GRID, 0.1));
  c.body.push(line(left, top + plotH, W - right, top + plotH, "#000000", AXIS));
  c.body.push(line(left, top, left, top + plotH, "#000000", AXIS));
  for (const t of sc.ticks) {
    c.body.push(line(x(t), top + plotH, x(t), top + plotH + 0.8, "#000000", AXIS));
    c.body.push(text(x(t), top + plotH + 0.8 + 0.7 + T * 0.8, tickLabel(t, sc.step), { size: T, anchor: "middle" }));
  }
  c.body.push(text((left + W - right) / 2, H - 1.2, axisLabel(d), { size: T, anchor: "middle" }));
  d.series.forEach((s, si) => {
    s.points.forEach((pt, i) => {
      if (!pt) return;
      const cy = top + pitch * (i + 0.5) + (si - (k - 1) / 2) * slot;
      if (pt.low !== undefined && pt.high !== undefined) {
        c.body.push(line(x(pt.low), cy, x(pt.high), cy, "#000000", 0.2));
        for (const e of [pt.low, pt.high]) c.body.push(line(x(e), cy - 0.6, x(e), cy + 0.6, "#000000", 0.2));
      }
      if (pt.reps) {
        const sorted = [...pt.reps].sort((a, b) => a - b);
        sorted.forEach((v, j) => {
          const jitter = ((j % 3) - 1) * 0.5;
          c.body.push(marker("circle", x(v), cy + jitter, MARK * 0.75, "none", color(si), 0.15));
        });
      }
      c.body.push(marker(shape(si), x(pt.value), cy, MARK * (pt.reps ? 1.15 : 1), color(si)));
    });
  });
  starMarks(c, (i) => {
    const top2 = Math.max(...d.series.map((s) => s.points[i]?.high ?? s.points[i]?.value ?? -Infinity));
    return { x: x(top2) + 1.2, y: top + pitch * (i + 0.5) };
  }, "start");
  return H;
}

// ---------- line ----------

function lineChart(c: Ctx, o: RenderOptions): number {
  const { d, W, T } = c;
  const sc = valueScale(d, o.range);
  const lg = legend(c, 1.5, W - 1.5, 0.8, "line");
  const left = 1 + T * 1.3 + 0.8 + Math.max(...sc.ticks.map((t) => textWidth(tickLabel(t, sc.step), T))) + 1.2;
  const top = 1.5 + lg.height;
  const right = 2;
  const H = Math.round(W * 0.68 * 10) / 10 + lg.height;
  const bottom = 0.8 + 0.7 + T + 1 + T + 1.2;
  const plotH = H - top - bottom;
  const y = linear(sc.lo, sc.hi, top + plotH, top);
  const xs = d.xValues;
  const pad = 2.2;
  const xmin = xs ? Math.min(...xs) : 0;
  const xmax = xs ? Math.max(...xs) : d.categories.length - 1;
  const px = (i: number) => (xs ? linear(xmin, xmax, left + pad, W - right - pad)(xs[i]!) : linear(0, Math.max(1, d.categories.length - 1), left + pad, W - right - pad)(i));
  c.body.push(lg.svg);
  for (const t of sc.ticks) {
    c.body.push(line(left, y(t), W - right, y(t), GRID, 0.1));
    c.body.push(line(left - 0.8, y(t), left, y(t), "#000000", AXIS));
    c.body.push(text(left - 1.2, y(t), tickLabel(t, sc.step), { size: T, anchor: "end", baseline: "middle" }));
  }
  c.body.push(line(left, top, left, top + plotH, "#000000", AXIS));
  c.body.push(line(left, top + plotH, W - right, top + plotH, "#000000", AXIS));
  const step = Math.max(1, Math.ceil(d.categories.length / Math.max(3, Math.floor((W - left - right) / (Math.max(...d.categories.map((s) => textWidth(s, T))) + 2)))));
  d.categories.forEach((cat, i) => {
    if (i % step !== 0 && i !== d.categories.length - 1) return;
    c.body.push(line(px(i), top + plotH, px(i), top + plotH + 0.8, "#000000", AXIS));
    c.body.push(text(px(i), top + plotH + 0.8 + 0.7 + T * 0.8, cat, { size: T, anchor: "middle" }));
  });
  c.body.push(text((left + W - right) / 2, H - 1.2, d.xLabel, { size: T, anchor: "middle" }));
  c.body.push(text(1 + T * 0.8, top + plotH / 2, axisLabel(d), { size: T, anchor: "middle", rotate: -90 }));
  d.series.forEach((s, si) => {
    const pts = s.points.map((pt, i) => (pt ? ([px(i), y(pt.value)] as [number, number]) : null)).filter((p): p is [number, number] => p !== null);
    c.body.push(polyline(pts, color(si), 0.3, DASHES[si % DASHES.length]));
    s.points.forEach((pt, i) => {
      if (!pt) return;
      if (pt.low !== undefined && pt.high !== undefined) {
        c.body.push(line(px(i), y(pt.low), px(i), y(pt.high), color(si), 0.2));
        for (const e of [pt.low, pt.high]) c.body.push(line(px(i) - 0.6, y(e), px(i) + 0.6, y(e), color(si), 0.2));
      }
      c.body.push(marker(shape(si), px(i), y(pt.value), MARK, color(si)));
    });
  });
  starMarks(c, (i) => ({ x: px(i), y: y(Math.max(...d.series.map((s) => s.points[i]?.high ?? s.points[i]?.value ?? -Infinity))) - 1.8 }), "middle");
  return H;
}

// ---------- grouped bars ----------

function bar(c: Ctx, o: RenderOptions): number {
  const { d, W, T } = c;
  const sc = valueScale(d, o.range);
  const k = d.series.length;
  const left = 1 + T * 1.3 + 0.8 + Math.max(...sc.ticks.map((t) => textWidth(tickLabel(t, sc.step), T))) + 1.2;
  const right = 1.5;
  const band = (W - left - right) / d.categories.length;
  const labelLines = d.categories.map((cat) => wrapText(cat, band - 0.6, T, 3));
  const lines = Math.max(...labelLines.map((l) => l.length));
  const lg = legend(c, 1.5, W - 1.5, 0.8, "swatch");
  const top = 1.5 + lg.height + (d.significance ? T * 1.6 : 0);
  const plotH = Math.round(W * 0.5 * 10) / 10;
  const bottom = 0.8 + 0.7 + lines * T * 1.15 + 0.6 + T + 1.2;
  const H = top + plotH + bottom;
  const y = linear(sc.lo, sc.hi, top + plotH, top);
  c.body.push(lg.svg);
  d.series.forEach((_, i) => c.defs.push(patternDef(`${c.id}-fill${i}`, PATTERN_KINDS[i % PATTERN_KINDS.length]!, color(i))));
  for (const t of sc.ticks) {
    c.body.push(line(left, y(t), W - right, y(t), GRID, 0.1));
    c.body.push(line(left - 0.8, y(t), left, y(t), "#000000", AXIS));
    c.body.push(text(left - 1.2, y(t), tickLabel(t, sc.step), { size: T, anchor: "end", baseline: "middle" }));
  }
  const gw = band * 0.78;
  const bw = gw / k;
  d.categories.forEach((_, i) => {
    const gx = left + band * i + (band - gw) / 2;
    d.series.forEach((s, si) => {
      const pt = s.points[i];
      if (!pt) return;
      const y0 = y(0);
      const y1 = y(pt.value);
      c.body.push(rect(gx + bw * si, Math.min(y0, y1), bw, Math.abs(y1 - y0), { fill: `url(#${c.id}-fill${si})`, stroke: "#000000", "stroke-width": 0.15 }));
      if (pt.low !== undefined && pt.high !== undefined) {
        const cx = gx + bw * si + bw / 2;
        c.body.push(line(cx, y(pt.low), cx, y(pt.high), "#000000", 0.2));
        for (const e of [pt.low, pt.high]) c.body.push(line(cx - Math.min(0.7, bw / 3), y(e), cx + Math.min(0.7, bw / 3), y(e), "#000000", 0.2));
      }
    });
    c.body.push(textLines(left + band * (i + 0.5), top + plotH + 0.8 + 0.6 + (labelLines[i]!.length * T * 1.15) / 2, labelLines[i]!, { size: T, anchor: "middle", leading: T * 1.15 }));
  });
  c.body.push(line(left, top, left, top + plotH, "#000000", AXIS));
  c.body.push(line(left, y(0), W - right, y(0), "#000000", AXIS * 1.4));
  c.body.push(text(1 + T * 0.8, top + plotH / 2, axisLabel(d), { size: T, anchor: "middle", rotate: -90 }));
  c.body.push(text((left + W - right) / 2, H - 1.2, d.xLabel, { size: T, anchor: "middle" }));
  starMarks(c, (i) => ({ x: left + band * (i + 0.5), y: y(Math.max(...d.series.map((s) => s.points[i]?.high ?? s.points[i]?.value ?? 0), 0)) - 1.6 }), "middle");
  return H;
}

// ---------- heatmap ----------

function heatmap(c: Ctx): number {
  const { d, W, T } = c;
  const rows = d.categories.length;
  const cols = d.series.length;
  const rowLabels = d.categories.map((cat) => wrapText(cat, W * 0.3, T, 2));
  const left = Math.min(W * 0.36, Math.max(...rowLabels.flat().map((l) => textWidth(l, T))) + 2.2);
  const perColumn = d.spec.normalize === "column";
  const barW = perColumn ? 0 : 2.4;
  const right = perColumn ? 1.5 : barW + 1.5 + T * 3.2;
  const cellW = (W - left - right) / cols;
  const colLabels = d.series.map((s) => wrapText(s.name, cellW - 0.6, T, 3));
  const headH = Math.max(...colLabels.map((l) => l.length)) * T * 1.15 + 1;
  const top = 1.2 + headH;
  const cellH = Math.max(T * 2.1, 4.2);
  const bottom = 1.2 + (d.xLabel ? T * 1.4 : 0);
  const H = top + cellH * rows + bottom;
  const values = d.series.map((s) => s.points.map((p) => p?.value).filter((v): v is number => v !== undefined));
  const all = values.flat();
  const g0 = Math.min(...all);
  const g1 = Math.max(...all);
  d.series.forEach((s, ci) => {
    const lo = perColumn ? Math.min(...values[ci]!) : g0;
    const hi = perColumn ? Math.max(...values[ci]!) : g1;
    c.body.push(textLines(left + cellW * (ci + 0.5), 1.2 + headH / 2 - 0.4, colLabels[ci]!, { size: T, anchor: "middle", leading: T * 1.15 }));
    s.points.forEach((pt, ri) => {
      const x = left + cellW * ci;
      const y = top + cellH * ri;
      if (!pt) {
        c.body.push(rect(x, y, cellW, cellH, { fill: "#EEEEEE", stroke: "#FFFFFF", "stroke-width": 0.2 }));
        c.body.push(text(x + cellW / 2, y + cellH / 2, "–", { size: T, anchor: "middle", baseline: "middle", fill: "#555555" }));
        return;
      }
      const fill = ramp(VIRIDIS, hi === lo ? 0.5 : (pt.value - lo) / (hi - lo));
      c.body.push(rect(x, y, cellW, cellH, { fill, stroke: "#FFFFFF", "stroke-width": 0.2 }));
      c.body.push(text(x + cellW / 2, y + cellH / 2, cellValueText(pt.text), { size: T, anchor: "middle", baseline: "middle", fill: textOn(fill) }));
    });
  });
  rowLabels.forEach((l, ri) => c.body.push(textLines(left - 1.2, top + cellH * (ri + 0.5), l, { size: T, anchor: "end" })));
  if (d.xLabel) c.body.push(text(1, top + cellH * rows + T * 1.2, d.xLabel, { size: T, weight: "bold" }));
  if (!perColumn) {
    const bx = W - right + 1.5;
    const gid = `${c.id}-scale`;
    c.defs.push(el("linearGradient", { id: gid, x1: 0, y1: 1, x2: 0, y2: 0 }, VIRIDIS.map((col, i) => el("stop", { offset: n(i / (VIRIDIS.length - 1)), "stop-color": col }))));
    const bh = Math.min(cellH * rows, 22);
    c.body.push(rect(bx, top, barW, bh, { fill: `url(#${gid})`, stroke: "#000000", "stroke-width": 0.12 }));
    const t = niceTicks(g0, g1, 4);
    for (const v of t.ticks.filter((v) => v >= g0 - 1e-9 && v <= g1 + 1e-9)) {
      const yy = linear(g0, g1, top + bh, top)(v);
      c.body.push(line(bx + barW, yy, bx + barW + 0.7, yy, "#000000", 0.12));
      c.body.push(text(bx + barW + 1, yy, tickLabel(v, t.step), { size: T, baseline: "middle" }));
    }
    if (d.unit) c.body.push(text(bx, top + bh + T * 1.2, d.unit, { size: T }));
  }
  return H;
}

// ---------- forest ----------

function forest(c: Ctx, o: RenderOptions): number {
  const { d, W, T } = c;
  const sc = valueScale(d, o.range);
  const s = d.series[0]!;
  const decimals = Math.max(0, ...s.points.map((p) => (/\.(\d+)/.exec(p?.text ?? "")?.[1]?.length ?? 0)));
  const f = (v: number) => v.toFixed(decimals);
  const rightText = s.points.map((p) => (p ? `${f(p.value)} [${f(p.low ?? p.value)}, ${f(p.high ?? p.value)}]` : ""));
  const rightHead = d.interval ? `Estimate [${d.interval.level ?? 95}% ${d.interval.kind === "ci" ? "CI" : d.interval.kind.toUpperCase()}]` : "Estimate";
  // The heading is bold, so it is given a little more than its regular width.
  const right = Math.max(textWidth(rightHead, T) * 1.1, ...rightText.map((t) => textWidth(t, T))) + 2.4;
  const labelLines = d.categories.map((cat) => wrapText(cat, W * 0.3, T, 2));
  const left = Math.min(W * 0.36, Math.max(...labelLines.flat().map((l) => textWidth(l, T))) + 2.2);
  const top = 1.2 + T * 1.5;
  const pitch = Math.max(T * 2.2, 3.8);
  const plotH = pitch * d.categories.length;
  const bottom = 0.8 + 0.7 + T + 1 + T + 1.2;
  const H = top + plotH + bottom;
  const x = linear(sc.lo, sc.hi, left, W - right);
  const ref = d.spec.reference ?? 0;
  for (const t of sc.ticks) {
    c.body.push(line(x(t), top, x(t), top + plotH, GRID, 0.1));
    c.body.push(line(x(t), top + plotH, x(t), top + plotH + 0.8, "#000000", AXIS));
    c.body.push(text(x(t), top + plotH + 0.8 + 0.7 + T * 0.8, tickLabel(t, sc.step), { size: T, anchor: "middle" }));
  }
  c.body.push(line(left, top + plotH, W - right, top + plotH, "#000000", AXIS));
  c.body.push(line(x(ref), top, x(ref), top + plotH, "#000000", 0.2, "1.2 0.7"));
  c.body.push(text(left - 1.2, top - T * 0.5, d.xLabel, { size: T, anchor: "end", weight: "bold" }));
  c.body.push(text(W - right + 1.2, top - T * 0.5, rightHead, { size: T, weight: "bold" }));
  d.categories.forEach((_, i) => {
    const pt = s.points[i];
    const cy = top + pitch * (i + 0.5);
    c.body.push(textLines(left - 1.2, cy, labelLines[i]!, { size: T, anchor: "end" }));
    if (!pt) return;
    const pooled = /^(?:overall|pooled|summary|total|combined)\b/i.test(d.categories[i]!);
    if (pt.low !== undefined && pt.high !== undefined) {
      c.body.push(line(x(pt.low), cy, x(pt.high), cy, "#000000", 0.22));
      for (const e of [pt.low, pt.high]) c.body.push(line(x(e), cy - 0.7, x(e), cy + 0.7, "#000000", 0.22));
    }
    c.body.push(marker(pooled ? "diamond" : "square", x(pt.value), cy, pooled ? MARK * 1.5 : MARK, pooled ? "#000000" : color(0)));
    c.body.push(text(W - right + 1.2, cy, rightText[i]!, { size: T, baseline: "middle" }));
  });
  c.body.push(text((left + W - right) / 2, H - 1.2, axisLabel(d), { size: T, anchor: "middle" }));
  return H;
}

export function renderFigureSvg(d: Resolved, o: RenderOptions): Rendered {
  const c: Ctx = { d, W: o.widthMm, T: o.textPt * PT, id: d.spec.id.replace(/[^a-z0-9_-]/g, ""), defs: [], body: [] };
  const H =
    d.spec.chart === "dot" ? dot(c, o) : d.spec.chart === "line" ? lineChart(c, o) : d.spec.chart === "bar" ? bar(c, o) : d.spec.chart === "heatmap" ? heatmap(c) : forest(c, o);
  const height = Math.round(H * 10) / 10;
  const sc = d.spec.chart === "heatmap" ? undefined : valueScale(d, o.range);
  const body = [el("defs", {}, c.defs), rect(0, 0, o.widthMm, height, { fill: "#FFFFFF" }), ...c.body];
  const svg = svgDocument(o.widthMm, height, body, { title: o.title, desc: o.desc, id: `fig-${c.id}` });
  return { svg, widthMm: o.widthMm, heightMm: height, range: sc ? [sc.lo, sc.hi] : undefined };
}

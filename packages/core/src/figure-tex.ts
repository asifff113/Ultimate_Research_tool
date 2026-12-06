// A pgfplots version of each figure, from the same resolved spec as the SVG. LaTeX draws the chart itself,
// so nothing is rasterised and Inkscape is not needed. Needs pgfplots (and its patterns library) in the paper.

import { type Resolved } from "./figure-data.ts";
import { PATTERN_KINDS, SERIES_COLORS, VIRIDIS, DASHES, MARKER_SHAPES, textOn, ramp } from "./svg.ts";
import { valueScale } from "./figure-render.ts";

/** Packages the figures need, once per document. */
export const TEX_PACKAGES = ["\\usepackage{pgfplots}", "\\usepgfplotslibrary{colormaps}", "\\usetikzlibrary{patterns}", "\\pgfplotsset{compat=1.16}"];

/** `\definecolor` lines for the palette: oi0, oi1, … in series order, and viridis stops for heatmaps. */
export const texColors = (): string[] => SERIES_COLORS.map((hex, i) => `\\definecolor{oi${i}}{HTML}{${hex.slice(1)}}`);

export function texEscape(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/</g, "\\textless{}")
    .replace(/>/g, "\\textgreater{}")
    .replace(/±/g, "$\\pm$")
    .replace(/×/g, "$\\times$")
    .replace(/≤/g, "$\\le$")
    .replace(/≥/g, "$\\ge$")
    .replace(/−/g, "$-$");
}

const MARK: Record<(typeof MARKER_SHAPES)[number], string> = { circle: "*", square: "square*", triangle: "triangle*", diamond: "diamond*", cross: "x", plus: "+" };
const PATTERN: Record<(typeof PATTERN_KINDS)[number], string> = { solid: "", diagonal: "pattern=north east lines", dots: "pattern=dots", horizontal: "pattern=horizontal lines", cross: "pattern=crosshatch", vertical: "pattern=vertical lines" };

const num = (v: number) => String(Math.round(v * 1000) / 1000);
const dash = (d: string | undefined) => {
  if (!d) return "";
  const parts = d.split(" ").map(Number);
  return `dash pattern=${parts.map((v, i) => `${i % 2 ? "off" : "on"} ${num(v)}mm`).join(" ")}`;
};
const braceList = (items: string[]) => `{${items.map((s) => `{${texEscape(s)}}`).join(",")}}`;

export interface TexOptions {
  widthMm: number;
  heightMm: number;
  textPt: number;
  range?: [number, number];
  /** Title and the rest of the caption, as plain text (escaped here). */
  caption: { title: string; body: string };
  label: string;
}

/** The axis and its plots, without the surrounding figure environment. */
export function figureAxis(d: Resolved, o: TexOptions): string {
  const T = o.textPt;
  const sc = valueScale(d, o.range);
  const font = `\\fontsize{${T}}{${num(T * 1.2)}}\\selectfont`;
  const axisLabel = d.unit ? `${d.valueLabel} (${d.unit})` : d.valueLabel;
  const k = d.series.length;
  const common = [
    // pgfplots sizes the axis with its tick labels inside the box (scale only axis=false), like the SVG's outer size.
    // Room is kept for what hangs outside: the legend above, the estimate column of a forest plot, the colour bar.
    `width=${num(o.widthMm - (d.spec.chart === "forest" ? 24 : d.spec.chart === "heatmap" && d.spec.normalize !== "column" ? 8 : 0))}mm`,
    `height=${num(o.heightMm - (k > 1 && d.spec.chart !== "heatmap" ? 5 : 0))}mm`,
    `tick label style={font=${font}}`,
    `label style={font=${font}}`,
    "axis line style={line width=0.5pt}",
    "tick style={line width=0.5pt}",
    "major grid style={line width=0.25pt, draw=black!15}",
    `legend style={font=${font}, draw=none, at={(0.5,1.03)}, anchor=south, legend columns=-1}`,
  ];
  const legend = (): string[] => (k > 1 ? d.series.map((s) => `\\addlegendentry{${texEscape(s.name)}}`) : []);
  const ticks = (axis: "x" | "y") => [`${axis}min=${num(sc.lo)}`, `${axis}max=${num(sc.hi)}`, `${axis}tick={${sc.ticks.map(num).join(",")}}`];
  const idx = d.categories.map((_, i) => i);
  const body: string[] = [];
  let opts: string[];

  if (d.spec.chart === "bar") {
    const bw = Math.max(1.2, Math.min(5, (o.widthMm - 20) / (d.categories.length * k) * 0.8));
    opts = [...common, "ybar", `bar width=${num(bw)}mm`, ...ticks("y"), "ymajorgrids", `xtick={${idx.join(",")}}`, `xticklabels=${braceList(d.categories)}`, "enlarge x limits=0.15", `ylabel={${texEscape(axisLabel)}}`, `xlabel={${texEscape(d.xLabel)}}`, "x tick label style={align=center, text width=14mm}"];
    d.series.forEach((s, si) => {
      const pattern = PATTERN[PATTERN_KINDS[si % PATTERN_KINDS.length]!];
      const err = s.points.some((p) => p?.low !== undefined);
      const style = [`fill=oi${si % 8}`, ...(pattern ? [`fill=white`, pattern, `pattern color=oi${si % 8}`] : []), "draw=black", "line width=0.25pt", ...(err ? ["error bars/.cd", "y dir=both", "y explicit"] : [])];
      const coords = s.points.map((p, i) => (p ? `(${i},${num(p.value)})${p.low !== undefined ? ` += (0,${num(p.high! - p.value)}) -= (0,${num(p.value - p.low)})` : ""}` : null)).filter(Boolean);
      body.push(`\\addplot[${style.join(", ")}] coordinates {${coords.join(" ")}};`);
    });
    body.push(...legend());
  } else if (d.spec.chart === "line") {
    const xs = d.xValues ?? idx;
    opts = [...common, ...ticks("y"), "ymajorgrids", `xtick={${xs.map(num).join(",")}}`, ...(d.xValues ? [] : [`xticklabels=${braceList(d.categories)}`]), `ylabel={${texEscape(axisLabel)}}`, `xlabel={${texEscape(d.xLabel)}}`, "enlarge x limits=0.06"];
    d.series.forEach((s, si) => {
      const err = s.points.some((p) => p?.low !== undefined);
      const style = [`color=oi${si % 8}`, "line width=0.7pt", `mark=${MARK[MARKER_SHAPES[si % MARKER_SHAPES.length]!]}`, "mark size=1.4pt", ...(dash(DASHES[si % DASHES.length]) ? [dash(DASHES[si % DASHES.length])] : []), ...(err ? ["error bars/.cd", "y dir=both", "y explicit"] : [])];
      const coords = s.points.map((p, i) => (p ? `(${num(xs[i]!)},${num(p.value)})${p.low !== undefined ? ` += (0,${num(p.high! - p.value)}) -= (0,${num(p.value - p.low)})` : ""}` : null)).filter(Boolean);
      body.push(`\\addplot[${style.join(", ")}] coordinates {${coords.join(" ")}};`);
    });
    body.push(...legend());
  } else if (d.spec.chart === "heatmap") {
    const rows = d.categories.length;
    const all = d.series.flatMap((s) => s.points.map((p) => p?.value).filter((v): v is number => v !== undefined));
    const g0 = Math.min(...all);
    const g1 = Math.max(...all);
    opts = [...common, "enlargelimits=false", "axis on top", "y dir=reverse", `xtick={${d.series.map((_, i) => i).join(",")}}`, `xticklabels=${braceList(d.series.map((s) => s.name))}`, `ytick={${idx.join(",")}}`, `yticklabels=${braceList(d.categories)}`, "xtick pos=top", "ymin=-0.5", `ymax=${rows - 0.5}`, "xmin=-0.5", `xmax=${d.series.length - 0.5}`, `colormap={viridis}{${VIRIDIS.map((c, i) => `rgb255(${i * 100 / (VIRIDIS.length - 1)}pt)=(${[1, 3, 5].map((j) => parseInt(c.slice(j, j + 2), 16)).join(",")})`).join("; ")}}`, ...(d.spec.normalize === "column" ? [] : ["colorbar", `point meta min=${num(g0)}`, `point meta max=${num(g1)}`, `colorbar style={tick label style={font=${font}}}`])];
    const rowsData: string[] = [];
    d.series.forEach((s, ci) => s.points.forEach((p, ri) => p && rowsData.push(`${ci} ${ri} ${num(p.value)}`)));
    body.push(`\\addplot[matrix plot*, mesh/cols=${d.series.length}, mesh/rows=${rows}, point meta=explicit, draw=white] table[row sep=\\\\, x index=0, y index=1, meta index=2] {x y v \\\\ ${rowsData.join(" \\\\ ")} \\\\};`);
    d.series.forEach((s, ci) =>
      s.points.forEach((p, ri) => {
        if (!p) return;
        const lo = d.spec.normalize === "column" ? Math.min(...s.points.map((q) => q?.value ?? Infinity)) : g0;
        const hi = d.spec.normalize === "column" ? Math.max(...s.points.map((q) => q?.value ?? -Infinity)) : g1;
        const fill = ramp(VIRIDIS, hi === lo ? 0.5 : (p.value - lo) / (hi - lo));
        body.push(`\\node[font=${font}, text=${textOn(fill) === "#FFFFFF" ? "white" : "black"}] at (axis cs:${ci},${ri}) {${texEscape(p.text.replace(/\s*%\s*$/, ""))}};`);
      }),
    );
  } else {
    // dot and forest: categories down the side, values along the bottom.
    const forest = d.spec.chart === "forest";
    opts = [...common, ...ticks("x"), "xmajorgrids", "y dir=reverse", `ytick={${idx.join(",")}}`, `yticklabels=${braceList(d.categories)}`, "ymin=-0.6", `ymax=${d.categories.length - 0.4}`, `xlabel={${texEscape(axisLabel)}}`, ...(forest ? ["clip=false"] : [])];
    d.series.forEach((s, si) => {
      const off = (si - (k - 1) / 2) * 0.2;
      if (s.points.some((p) => p?.reps)) {
        const reps = s.points.flatMap((p, i) => (p?.reps ?? []).map((v, j) => `(${num(v)},${num(i + ((j % 3) - 1) * 0.07)})`));
        body.push(`\\addplot[only marks, mark=o, mark size=1pt, color=oi${si % 8}] coordinates {${reps.join(" ")}};`);
      }
      const err = s.points.some((p) => p?.low !== undefined);
      const style = ["only marks", `color=oi${si % 8}`, `mark=${forest ? "square*" : MARK[MARKER_SHAPES[si % MARKER_SHAPES.length]!]}`, "mark size=1.6pt", ...(err ? ["error bars/.cd", "x dir=both", "x explicit", "error bar style={line width=0.5pt}"] : [])];
      const coords = s.points.map((p, i) => (p ? `(${num(p.value)},${num(i + off)})${p.low !== undefined ? ` += (${num(p.high! - p.value)},0) -= (${num(p.value - p.low)},0)` : ""}` : null)).filter(Boolean);
      body.push(`\\addplot[${style.join(", ")}] coordinates {${coords.join(" ")}};`);
    });
    if (forest) {
      const ref = d.spec.reference ?? 0;
      body.push(`\\draw[dashed, line width=0.5pt] (axis cs:${num(ref)},-0.6) -- (axis cs:${num(ref)},${d.categories.length - 0.4});`);
      const decimals = Math.max(0, ...d.series[0]!.points.map((p) => /\.(\d+)/.exec(p?.text ?? "")?.[1]?.length ?? 0));
      d.series[0]!.points.forEach((p, i) => p && body.push(`\\node[anchor=west, font=${font}] at (axis cs:${num(sc.hi)},${i}) {${p.value.toFixed(decimals)} [${(p.low ?? p.value).toFixed(decimals)}, ${(p.high ?? p.value).toFixed(decimals)}]};`));
    }
    if (k > 1) body.push(...legend());
  }
  return [`\\begin{axis}[`, ...opts.map((x) => `  ${x},`), "]", ...body.map((l) => `  ${l}`), "\\end{axis}"].join("\n");
}

/** A complete `figure` environment. `\input` it, or paste it into the paper. */
export function figureTex(d: Resolved, o: TexOptions): string {
  return [
    "\\begin{figure}[t]",
    "\\centering",
    `\\begin{tikzpicture}`,
    figureAxis(d, o),
    "\\end{tikzpicture}",
    `\\caption{${texEscape(o.caption.title)}${o.caption.body ? ` ${texEscape(o.caption.body)}` : ""}}`,
    `\\label{${o.label}}`,
    "\\end{figure}",
    "",
  ].join("\n");
}

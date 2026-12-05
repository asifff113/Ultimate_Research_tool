// Small SVG toolkit: no dependency, everything in millimetres.
// Charts draw with it today; method diagrams and CONSORT/PRISMA flow diagrams are meant to reuse it, so nothing
// in here knows about charts, tables or journals.

export const PT = 25.4 / 72; // one typographic point in millimetres

/** Numbers in attributes: at most 3 decimals, no trailing zeros, never "-0". Keeps golden files stable. */
export function n(v: number): string {
  const s = (Math.round(v * 1000) / 1000).toString();
  return s === "-0" ? "0" : s;
}

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

type Attrs = Record<string, string | number | undefined | false>;

/** One element. Attribute values that are numbers are formatted with `n`; undefined and false are left out. */
export function el(tag: string, attrs: Attrs = {}, children: string | string[] = ""): string {
  const a = Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== false)
    .map(([k, v]) => ` ${k}="${typeof v === "number" ? n(v) : esc(String(v))}"`)
    .join("");
  const inner = Array.isArray(children) ? children.join("") : children;
  return inner === "" ? `<${tag}${a}/>` : `<${tag}${a}>${inner}</${tag}>`;
}

// ---------- colour ----------

/**
 * Okabe-Ito colour-blind-safe palette, as quoted in the Nature figure guide.
 * TODO(owner): these hex values still need checking against the primary article (Wong 2011, Nature Methods 8:441),
 * because the values in circulation differ between sources. Change them here and nowhere else.
 */
export const OKABE_ITO = {
  blue: "#0072B2",
  vermillion: "#D55E00",
  green: "#009E73",
  orange: "#E69F00",
  skyBlue: "#56B4E9",
  purple: "#CC79A7",
  yellow: "#F0E442",
  black: "#000000",
} as const;

/** The order series take colours in: strong contrast on white first, yellow last. */
export const SERIES_COLORS: string[] = [OKABE_ITO.blue, OKABE_ITO.vermillion, OKABE_ITO.green, OKABE_ITO.orange, OKABE_ITO.skyBlue, OKABE_ITO.purple, OKABE_ITO.black, OKABE_ITO.yellow];

/**
 * Ten stops of the viridis scale (approximate values written from memory of matplotlib's map; check them before
 * a release). Heatmaps interpolate between them.
 */
export const VIRIDIS: string[] = ["#440154", "#482878", "#3E4A89", "#31688E", "#26828E", "#1F9E89", "#35B779", "#6DCD59", "#B4DE2C", "#FDE725"];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const toHex = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0").toUpperCase();

/** A colour on a ramp of hex stops at position t in [0, 1]. */
export function ramp(stops: string[], t: number): string {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(Math.floor(x), stops.length - 2);
  const f = x - i;
  const a = hexToRgb(stops[i]!);
  const b = hexToRgb(stops[i + 1]!);
  return `#${toHex(a[0] + (b[0] - a[0]) * f)}${toHex(a[1] + (b[1] - a[1]) * f)}${toHex(a[2] + (b[2] - a[2]) * f)}`;
}

/** Relative luminance (WCAG), for choosing black or white text on a fill. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const textOn = (fill: string) => (luminance(fill) > 0.35 ? "#000000" : "#FFFFFF");

// ---------- shapes that stay apart in greyscale ----------

export const MARKER_SHAPES = ["circle", "square", "triangle", "diamond", "cross", "plus"] as const;
export type MarkerShape = (typeof MARKER_SHAPES)[number];

/** Dash patterns in units of the line width's neighbourhood (mm). Index 0 is solid. */
export const DASHES: (string | undefined)[] = [undefined, "1.6 0.8", "0.4 0.7", "1.6 0.6 0.4 0.6", "2.8 0.8", "0.4 0.4"];

/** A marker centred at (cx, cy) with size = its height in mm. */
export function marker(shape: MarkerShape, cx: number, cy: number, size: number, fill: string, stroke = "#000000", strokeWidth = 0.12): string {
  const r = size / 2;
  const common = { fill, stroke, "stroke-width": strokeWidth };
  switch (shape) {
    case "circle":
      return el("circle", { cx, cy, r: r * 0.95, ...common });
    case "square":
      return el("rect", { x: cx - r * 0.85, y: cy - r * 0.85, width: r * 1.7, height: r * 1.7, ...common });
    case "triangle":
      return el("path", { d: `M${n(cx)} ${n(cy - r)}L${n(cx + r * 1.05)} ${n(cy + r * 0.8)}L${n(cx - r * 1.05)} ${n(cy + r * 0.8)}Z`, ...common });
    case "diamond":
      return el("path", { d: `M${n(cx)} ${n(cy - r * 1.15)}L${n(cx + r * 1.05)} ${n(cy)}L${n(cx)} ${n(cy + r * 1.15)}L${n(cx - r * 1.05)} ${n(cy)}Z`, ...common });
    case "cross":
      return el("path", { d: `M${n(cx - r * 0.8)} ${n(cy - r * 0.8)}L${n(cx + r * 0.8)} ${n(cy + r * 0.8)}M${n(cx + r * 0.8)} ${n(cy - r * 0.8)}L${n(cx - r * 0.8)} ${n(cy + r * 0.8)}`, fill: "none", stroke: fill, "stroke-width": strokeWidth * 2.6 });
    case "plus":
      return el("path", { d: `M${n(cx - r)} ${n(cy)}L${n(cx + r)} ${n(cy)}M${n(cx)} ${n(cy - r)}L${n(cx)} ${n(cy + r)}`, fill: "none", stroke: fill, "stroke-width": strokeWidth * 2.6 });
  }
}

/** Hatch fills for bars. `id` must be unique in the page, because several SVGs can share one HTML document. */
export const PATTERN_KINDS = ["solid", "diagonal", "dots", "horizontal", "cross", "vertical"] as const;
export type PatternKind = (typeof PATTERN_KINDS)[number];

export function patternDef(id: string, kind: PatternKind, color: string): string {
  const bg = el("rect", { width: 1.2, height: 1.2, fill: "#FFFFFF" });
  switch (kind) {
    case "solid":
      return el("pattern", { id, width: 1.2, height: 1.2, patternUnits: "userSpaceOnUse" }, el("rect", { width: 1.2, height: 1.2, fill: color }));
    case "diagonal":
      return el("pattern", { id, width: 1.2, height: 1.2, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, [bg, el("rect", { width: 0.45, height: 1.2, fill: color })]);
    case "dots":
      return el("pattern", { id, width: 1.2, height: 1.2, patternUnits: "userSpaceOnUse" }, [bg, el("circle", { cx: 0.6, cy: 0.6, r: 0.32, fill: color })]);
    case "horizontal":
      return el("pattern", { id, width: 1.2, height: 1.2, patternUnits: "userSpaceOnUse" }, [bg, el("rect", { width: 1.2, height: 0.45, fill: color })]);
    case "vertical":
      return el("pattern", { id, width: 1.2, height: 1.2, patternUnits: "userSpaceOnUse" }, [bg, el("rect", { width: 0.45, height: 1.2, fill: color })]);
    case "cross":
      return el("pattern", { id, width: 1.2, height: 1.2, patternUnits: "userSpaceOnUse" }, [bg, el("rect", { width: 0.4, height: 1.2, fill: color }), el("rect", { width: 1.2, height: 0.4, fill: color })]);
  }
}

// ---------- text ----------

/** Width of one character as a fraction of the font size (Helvetica/Arial-like). A layout estimate, not a measurement. */
function charEm(ch: string): number {
  if ("ijl!.,:;'|I".includes(ch)) return 0.27;
  if ("ftr()[]{}-/ ".includes(ch)) return 0.34;
  if ("mwMW".includes(ch)) return ch === "m" || ch === "w" ? 0.8 : 0.93;
  if (/[0-9]/.test(ch)) return 0.556;
  if (/[A-Z]/.test(ch)) return 0.68;
  if ("%@".includes(ch)) return 0.89;
  if ("±×≤≥−+=<>".includes(ch)) return 0.58;
  return 0.54;
}
export const textWidth = (s: string, fontMm: number): number => [...s].reduce((w, ch) => w + charEm(ch), 0) * fontMm;

/** Greedy line breaking by estimated width. A single word wider than the limit is cut with an ellipsis. */
export function wrapText(s: string, maxMm: number, fontMm: number, maxLines = 3): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || textWidth(next, fontMm) <= maxMm) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  const clip = (line: string) => {
    if (textWidth(line, fontMm) <= maxMm) return line;
    let out = line;
    while (out.length > 1 && textWidth(`${out}…`, fontMm) > maxMm) out = out.slice(0, -1);
    return `${out}…`;
  };
  const kept = lines.slice(0, maxLines).map(clip);
  if (lines.length > maxLines) kept[maxLines - 1] = clip(`${kept[maxLines - 1]!.replace(/…$/, "")}…`);
  return kept;
}

export interface TextOpts {
  size: number; // mm
  anchor?: "start" | "middle" | "end";
  weight?: "normal" | "bold";
  fill?: string;
  rotate?: number;
  baseline?: "alphabetic" | "middle" | "hanging";
  italic?: boolean;
}
/** The first family is the one bundled in packages/core/fonts (Latin Modern Sans, GUST Font License) and used for the PNG in Word. */
export const FONT = "'LM Sans 10', Helvetica, Arial, sans-serif";

export function text(x: number, y: number, s: string, o: TextOpts): string {
  return el(
    "text",
    {
      x,
      y,
      "font-size": o.size,
      "text-anchor": o.anchor && o.anchor !== "start" ? o.anchor : undefined,
      "font-weight": o.weight === "bold" ? "bold" : undefined,
      "font-style": o.italic ? "italic" : undefined,
      "dominant-baseline": o.baseline && o.baseline !== "alphabetic" ? o.baseline : undefined,
      fill: o.fill && o.fill !== "#000000" ? o.fill : undefined,
      transform: o.rotate ? `rotate(${n(o.rotate)} ${n(x)} ${n(y)})` : undefined,
    },
    esc(s),
  );
}

/** Several lines, vertically centred on y. */
export function textLines(x: number, y: number, lines: string[], o: TextOpts & { leading?: number }): string {
  const lead = o.leading ?? o.size * 1.15;
  const top = y - ((lines.length - 1) * lead) / 2;
  return lines.map((l, i) => text(x, top + i * lead, l, { ...o, baseline: "middle" })).join("");
}

export const line = (x1: number, y1: number, x2: number, y2: number, stroke = "#000000", width = 0.18, dash?: string) => el("line", { x1, y1, x2, y2, stroke, "stroke-width": width, "stroke-dasharray": dash });

export const rect = (x: number, y: number, w: number, h: number, attrs: Attrs = {}) => el("rect", { x, y, width: w, height: h, ...attrs });

export function polyline(points: [number, number][], stroke: string, width: number, dash?: string): string {
  return el("polyline", { points: points.map(([x, y]) => `${n(x)},${n(y)}`).join(" "), fill: "none", stroke, "stroke-width": width, "stroke-dasharray": dash, "stroke-linejoin": "round", "stroke-linecap": "round" });
}

// ---------- scales ----------

/** Round tick values covering [min, max], about `target` of them (the usual 1-2-5 steps). */
export function niceTicks(min: number, max: number, target = 5): { ticks: number[]; lo: number; hi: number; step: number } {
  if (!(max > min)) {
    const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { ticks, lo, hi, step };
}

/** A tick label with as few decimals as the step needs. */
export function tickLabel(v: number, step: number): string {
  const decimals = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step) - 1e-9));
  const s = v.toFixed(decimals);
  return s === "-0" || /^-0\.0+$/.test(s) ? s.slice(1) : s;
}

export const linear = (d0: number, d1: number, r0: number, r1: number) => (v: number) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);

/** A complete SVG document at physical size: width and height in mm, viewBox in the same units. */
export function svgDocument(widthMm: number, heightMm: number, body: string[], o: { title?: string; desc?: string; id?: string } = {}): string {
  const tid = o.id ? `${o.id}-title` : undefined;
  const did = o.id ? `${o.id}-desc` : undefined;
  const head = [o.title ? el("title", { id: tid }, esc(o.title)) : "", o.desc ? el("desc", { id: did }, esc(o.desc)) : ""];
  return el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      width: `${n(widthMm)}mm`,
      height: `${n(heightMm)}mm`,
      viewBox: `0 0 ${n(widthMm)} ${n(heightMm)}`,
      role: "img",
      "aria-labelledby": o.title && o.desc ? `${tid} ${did}` : o.title ? tid : undefined,
      "font-family": FONT,
    },
    [...head, ...body],
  );
}

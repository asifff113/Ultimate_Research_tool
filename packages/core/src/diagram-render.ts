// Draws a layout in a theme: plain SVG shapes and text (editable in Inkscape, Figma and PowerPoint), no flattened image.
// The layout is in em; `u` is the size of one em in millimetres, so the file is at physical size like the data figures.
// Arrowheads are paths, not markers, and text is aligned on the alphabetic baseline, because the editors differ on both.

import { el, esc, n, PT } from "./svg.ts";
import { type ColorRole, type DiagramEdge, type DiagramSpec, EDGE_KINDS } from "./diagram.ts";
import { SCRIPT_SCALE, isRich, parseRich, richWrap } from "./diagram-rich.ts";
import { drawPiece } from "./diagram-pieces-render.ts";
import { art3d, outlineArt, stickerArt, has3d } from "./diagram-icons.ts";
import type { DiagramTheme, RoleColor } from "./diagram-themes.ts";
import { type Box, LABEL_SIZE, PILL_SIZE, SMALL_SIZE, artSize, discDiameter, fontsOf, type NodeGeom, type TextBlock } from "./diagram-shapes.ts";
import type { LEdge, LNode, LPanel, Layout, Seg } from "./diagram-layout.ts";

const BADGE_FILL: Record<string, string> = { frozen: "#3A86D9", trainable: "#E8590C", optional: "#6B7280", new: "#16A34A" };
const BADGE_ICON: Record<string, string> = { frozen: "frozen", trainable: "trainable", optional: "question", new: "generation" };

export interface DiagramRendered {
  svg: string;
  widthMm: number;
  heightMm: number;
  /** Size of the smallest text in points. */
  minTextPt: number;
}

export interface DiagramRenderOptions {
  /** Millimetres per em. */
  u: number;
  title?: string;
  desc?: string;
  /** Unique in the page: prefixes ids so several diagrams can share one HTML document. */
  uid: string;
}

// ---------- seeded hand-drawn wobble ----------

function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Pt = [number, number];

/** Points along a polyline, at most `step` apart. */
function dense(pts: Pt[], step: number): Pt[] {
  const out: Pt[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!;
    const [x1, y1] = pts[i]!;
    const k = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let j = 1; j <= k; j++) out.push([x0 + ((x1 - x0) * j) / k, y0 + ((y1 - y0) * j) / k]);
  }
  return out;
}

/** Flattens a path into points. */
function flatten(segs: Seg[]): Pt[] {
  const out: Pt[] = [];
  let cur: Pt = [0, 0];
  for (const s of segs) {
    if (s[0] === "M" || s[0] === "L") {
      cur = [s[1], s[2]];
      out.push(cur);
    } else if (s[0] === "Q") {
      for (let t = 1; t <= 6; t++) {
        const k = t / 6;
        out.push([(1 - k) ** 2 * cur[0] + 2 * (1 - k) * k * s[1] + k * k * s[3], (1 - k) ** 2 * cur[1] + 2 * (1 - k) * k * s[2] + k * k * s[4]]);
      }
      cur = [s[3], s[4]];
    } else {
      for (let t = 1; t <= 12; t++) {
        const k = t / 12;
        const a = (1 - k) ** 3;
        const b = 3 * (1 - k) ** 2 * k;
        const c = 3 * (1 - k) * k * k;
        const d = k ** 3;
        out.push([a * cur[0] + b * s[1] + c * s[3] + d * s[5], a * cur[1] + b * s[2] + c * s[4] + d * s[6]]);
      }
      cur = [s[5], s[6]];
    }
  }
  return out;
}

/** A smooth path through points (Catmull-Rom as cubics), in millimetres. */
function smooth(pts: Pt[], closed: boolean, u: number): string {
  const p = pts.map(([x, y]) => [x * u, y * u] as Pt);
  const get = (i: number) => (closed ? p[(i + p.length) % p.length]! : p[Math.max(0, Math.min(p.length - 1, i))]!);
  let d = `M${n(p[0]![0])} ${n(p[0]![1])}`;
  const last = closed ? p.length : p.length - 1;
  for (let i = 0; i < last; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    d += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(p2[1] - (p3[1] - p1[1]) / 6)} ${n(p2[0])} ${n(p2[1])}`;
  }
  return closed ? `${d}Z` : d;
}

function rrectPoints(b: Box, r: number): Pt[] {
  const rr = Math.min(r, b.w / 2, b.h / 2);
  if (rr < 0.01)
    return [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
      [b.x, b.y],
    ];
  const pts: Pt[] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    for (let k = 0; k <= 4; k++) pts.push([cx + rr * Math.cos(a0 + (k * Math.PI) / 8), cy + rr * Math.sin(a0 + (k * Math.PI) / 8)]);
  };
  arc(b.x + b.w - rr, b.y + rr, -Math.PI / 2);
  arc(b.x + b.w - rr, b.y + b.h - rr, 0);
  arc(b.x + rr, b.y + b.h - rr, Math.PI / 2);
  arc(b.x + rr, b.y + rr, Math.PI);
  pts.push(pts[0]!);
  return pts;
}

function ellipsePoints(b: Box): Pt[] {
  const pts: Pt[] = [];
  for (let k = 0; k <= 24; k++) pts.push([b.x + b.w / 2 + (b.w / 2) * Math.cos((k * Math.PI) / 12), b.y + b.h / 2 + (b.h / 2) * Math.sin((k * Math.PI) / 12)]);
  return pts;
}

// ---------- the renderer ----------

export class Canvas {
  readonly u: number;
  readonly t: DiagramTheme;
  readonly uid: string;
  readonly seed: string;
  private rand: () => number;
  readonly fontsMeasure: ReturnType<typeof fontsOf>;
  defs: string[] = [];
  constructor(u: number, t: DiagramTheme, uid: string) {
    this.u = u;
    this.t = t;
    this.uid = uid;
    this.seed = uid;
    this.rand = rng(uid);
    this.fontsMeasure = fontsOf(t);
  }
  /** Lengths in mm. */
  s = (v: number) => v * this.u;
  get capCentre() {
    return this.fontsMeasure.regular.capHeight / 2;
  }

  /** A shape: a plain SVG primitive, or a wobbly path in the sketch theme. */
  shape(kind: "rrect" | "ellipse", b: Box, radius: number, a: { fill?: string; stroke?: string; sw?: number; dash?: string; filter?: string; opacity?: number }): string {
    const { u, t } = this;
    const common = { fill: a.fill ?? "none", stroke: a.stroke, "stroke-width": a.sw !== undefined ? a.sw * u : undefined, "stroke-dasharray": a.dash ? dashMm(a.dash, u) : undefined, filter: a.filter, opacity: a.opacity };
    if (!t.rough) {
      if (kind === "ellipse") return el("ellipse", { cx: (b.x + b.w / 2) * u, cy: (b.y + b.h / 2) * u, rx: (b.w / 2) * u, ry: (b.h / 2) * u, ...common });
      return el("rect", { x: b.x * u, y: b.y * u, width: b.w * u, height: b.h * u, rx: radius ? radius * u : undefined, ...common });
    }
    const pts = kind === "ellipse" ? ellipsePoints(b) : rrectPoints(b, radius);
    const amp = t.rough;
    const wob = (jit: number) => dense(pts, 0.9).map(([x, y], i, arr) => (i === arr.length - 1 ? arr[0]! : ([x + (this.rand() - 0.5) * 2 * amp * jit, y + (this.rand() - 0.5) * 2 * amp * jit] as Pt)));
    const first = wob(1);
    const parts: string[] = [];
    if (a.fill && a.fill !== "none") parts.push(el("path", { d: smooth(first.slice(0, -1), true, u), fill: a.fill, stroke: "none", filter: a.filter, opacity: a.opacity }));
    if (a.stroke) {
      parts.push(el("path", { d: smooth(first.slice(0, -1), true, u), fill: "none", stroke: a.stroke, "stroke-width": (a.sw ?? 0.1) * u, "stroke-dasharray": a.dash ? dashMm(a.dash, u) : undefined, "stroke-linecap": "round", "stroke-linejoin": "round" }));
      const second = wob(1.5);
      parts.push(el("path", { d: smooth(second.slice(0, -1), true, u), fill: "none", stroke: a.stroke, "stroke-width": (a.sw ?? 0.1) * u * 0.55, opacity: 0.55, "stroke-linecap": "round" }));
    }
    return parts.join("");
  }

  /** A path from segments. Wobbles in the sketch theme. */
  path(segs: Seg[], a: { stroke: string; sw: number; dash?: string; fill?: string; closed?: boolean }): string {
    const { u, t } = this;
    if (t.rough && !a.fill) {
      const pts = dense(flatten(segs), 0.8).map(([x, y], i, arr) => (i === 0 || i === arr.length - 1 ? ([x, y] as Pt) : ([x + (this.rand() - 0.5) * 2 * t.rough * 0.8, y + (this.rand() - 0.5) * 2 * t.rough * 0.8] as Pt)));
      return el("path", { d: smooth(pts, false, u), fill: "none", stroke: a.stroke, "stroke-width": a.sw * u, "stroke-dasharray": a.dash ? dashMm(a.dash, u) : undefined, "stroke-linecap": "round", "stroke-linejoin": "round" });
    }
    return el("path", { d: segD(segs, u) + (a.closed ? "Z" : ""), fill: a.fill ?? "none", stroke: a.stroke, "stroke-width": a.sw * u, "stroke-dasharray": a.dash ? dashMm(a.dash, u) : undefined, "stroke-linecap": "round", "stroke-linejoin": "round" });
  }

  /** The fill behind a highlighted word or cell: the role's disc, or (black and white) a light grey. */
  markFill(rc: RoleColor): string {
    return this.t.id === "classic" ? "#DADADA" : rc.disc;
  }

  /** The colour of a coloured word: the role's accent, or (black and white) bold ink. */
  roleInk(role: string | undefined, fallback: string): string {
    return role && this.t.id !== "classic" && role in this.t.roles ? this.t.roles[role as ColorRole].accent : fallback;
  }

  /**
   * One line of text; (x, y) is the middle of the line, so the baseline is shifted by half a capital height.
   * Rich markup (sub- and superscripts, coloured words) is drawn with <tspan>; `mark` paints coloured words as highlights.
   * The bundled faces have no italic, so an italic run is a slanted copy (skewX) of its own text element, placed by its
   * measured width: the same picture in the SVG and in the PNG.
   */
  text(x: number, y: number, s: string, o: { size: number; anchor?: "start" | "middle" | "end"; bold?: boolean; fill: string; italic?: boolean; mark?: boolean }): string {
    const { u, t } = this;
    let runs = parseRich(s);
    if (o.italic) runs = runs.map((r) => ({ ...r, it: true }));
    const anchor = o.anchor && o.anchor !== "start" ? o.anchor : undefined;
    const base = { "font-size": o.size * u, "font-weight": o.bold ? "bold" : undefined, fill: o.fill };
    const baseline = (y + o.size * this.capCentre) * u;
    if (!isRich(runs)) return el("text", { x: x * u, y: baseline, "text-anchor": anchor, ...base }, esc(runs.map((r) => r.t).join("")));
    const f = this.fontsMeasure;
    const widths = runs.map((r) => (r.bold || o.bold ? f.bold : f.regular).width(r.t, o.size * (r.sub || r.sup ? SCRIPT_SCALE : 1)));
    const total = widths.reduce((a, b) => a + b, 0);
    let x0 = o.anchor === "middle" ? x - total / 2 : o.anchor === "end" ? x - total : x;
    const out: string[] = [];
    // group neighbouring runs by whether they are slanted
    let i = 0;
    while (i < runs.length) {
      const slanted = !!runs[i]!.it;
      let j = i;
      let w = 0;
      while (j < runs.length && !!runs[j]!.it === slanted) w += widths[j++]!;
      let off = 0;
      const spans: string[] = [];
      // a text element drops leading spaces, so they are skipped by moving the start
      const lead = /^ +/.exec(runs[i]!.t)?.[0] ?? "";
      const startX = x0 + (lead ? (runs[i]!.bold || o.bold ? f.bold : f.regular).width(lead, o.size) : 0);
      let cx = startX;
      for (let k = i; k < j; k++) {
        const r = k === i && lead ? { ...runs[k]!, t: runs[k]!.t.slice(lead.length) } : runs[k]!;
        const want = r.sub ? o.size * 0.26 : r.sup ? -o.size * 0.42 : 0;
        const dy = want - off;
        off = want;
        if (o.mark && r.role && r.role in t.roles && !r.sub && !r.sup) {
          const rc = t.roles[r.role as ColorRole];
          out.push(this.shape("rrect", { x: cx - 0.12, y: y - o.size * 0.66, w: widths[k]! + 0.24, h: o.size * 1.3 }, 0.22, { fill: this.markFill(rc), stroke: t.id === "classic" ? t.line : rc.line, sw: 0.05 }));
        }
        cx += widths[k]!;
        const coloured = !o.mark && r.role ? this.roleInk(r.role, o.fill) : undefined;
        spans.push(el("tspan", { dy: dy ? dy * u : undefined, "font-size": r.sub || r.sup ? o.size * SCRIPT_SCALE * u : undefined, "font-weight": r.bold || (r.role && t.id === "classic") ? "bold" : undefined, fill: coloured }, esc(r.t)));
      }
      out.push(slanted ? el("text", { x: 0, y: 0, transform: `translate(${n(startX * u)} ${n(baseline)}) skewX(-11)`, ...base }, spans) : el("text", { x: startX * u, y: baseline, ...base }, spans));
      x0 += w;
      i = j;
    }
    return out.join("");
  }

  /** A filled circle with a number or letter, for steps and callouts. */
  badgeNo(cx: number, cy: number, r: number, label: string, role: RoleColor): string {
    const { t } = this;
    const classic = t.id === "classic";
    return (
      this.shape("ellipse", { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r }, 0, { fill: classic ? "#FFFFFF" : role.accent, stroke: classic ? "#000000" : "#FFFFFF", sw: classic ? 0.08 : 0.1 }) +
      this.text(cx, cy, label, { size: r * 1.25, anchor: "middle", bold: true, fill: classic ? "#000000" : "#FFFFFF" })
    );
  }

  block(x: number, top: number, w: number, anchor: "start" | "middle", label: TextBlock, sub: TextBlock, ink: string, subInk: string, italic = false): string {
    const out: string[] = [];
    let y = top;
    const ax = anchor === "middle" ? x : x;
    for (const l of label.lines) {
      out.push(this.text(ax, y + (label.lead * label.size) / 2, l, { size: label.size, anchor, bold: label.bold, fill: ink, italic }));
      y += label.lead * label.size;
    }
    if (sub.lines.length) y += 0.18;
    for (const l of sub.lines) {
      out.push(this.text(ax, y + (sub.lead * sub.size) / 2, l, { size: sub.size, anchor, fill: subInk }));
      y += sub.lead * sub.size;
    }
    void w;
    return out.join("");
  }
}

const dashMm = (d: string, u: number) => d.split(" ").map((v) => n(Number(v) * u)).join(" ");

function segD(segs: Seg[], u: number): string {
  return segs.map((s) => `${s[0]}${(s.slice(1) as number[]).map((v) => n(v * u)).join(" ")}`).join("");
}

// ---------- parts ----------

const roleFor = (theme: DiagramTheme, role: ColorRole | undefined): RoleColor => theme.roles[role ?? "grey"];

function badgeChip(cv: Canvas, id: string, cx: number, cy: number, r: number): string {
  const t = cv.t;
  const u = cv.u;
  const art = BADGE_ICON[id]!;
  if (t.id === "classic") {
    return el("g", {}, [el("circle", { cx: cx * u, cy: cy * u, r: r * u, fill: "#FFFFFF", stroke: "#000000", "stroke-width": 0.07 * u }), outlineArt(art, cx * u, cy * u, r * 1.25 * u, "#000000", 0.07 * u)]);
  }
  return el("g", {}, [
    el("circle", { cx: cx * u, cy: cy * u, r: (r + 0.12) * u, fill: "#FFFFFF" }),
    el("circle", { cx: cx * u, cy: cy * u, r: r * u, fill: BADGE_FILL[id] }),
    outlineArt(art, cx * u, cy * u, r * 1.25 * u, "#FFFFFF", 0.1 * u),
  ]);
}

/** The icon of a node: a sticker with a white rim, an outline in a soft disc, or a 3D picture on a disc. */
function nodeIcon(cv: Canvas, g: NodeGeom, ox: number, oy: number, role: RoleColor): string {
  const ic = g.icon;
  if (!ic) return "";
  const t = cv.t;
  const u = cv.u;
  const cx = ox + ic.cx;
  const cy = oy + ic.cy;
  const art = artSize(t) * (ic.d / discDiameter(t));
  if (t.icon.style === "outline") {
    const disc = cv.shape("ellipse", { x: cx - ic.d / 2, y: cy - ic.d / 2, w: ic.d, h: ic.d }, 0, { fill: role.disc, stroke: t.rough ? t.line : undefined, sw: 0.08 });
    return disc + outlineArt(ic.id, cx * u, cy * u, art * u, t.rough ? t.ink : role.accent, 0.09 * u * (t.rough ? 1.3 : 1));
  }
  const rim = el("circle", { cx: cx * u, cy: cy * u, r: (ic.d / 2) * u, fill: t.icon.rim, filter: `url(#${cv.uid}-sticker)` });
  const disc = el("circle", { cx: cx * u, cy: cy * u, r: (ic.d / 2 - 0.2) * u, fill: role.disc });
  const picture = t.icon.style === "3d" && has3d(ic.id) ? art3d(ic.id, cx * u, cy * u, art * 1.18 * u) : undefined;
  return rim + disc + (picture ?? stickerArt(ic.id, cx * u, cy * u, art * u));
}

function drawNode(cv: Canvas, ln: LNode, stageRole: ColorRole | undefined): string {
  const t = cv.t;
  const u = cv.u;
  const g = ln.geom;
  const { x: ox, y: oy } = ln.box;
  const colour = ln.node.color ?? stageRole;
  const role = roleFor(t, colour);
  const marked = !!ln.node.color;
  const fill = marked ? role.tint : t.node.fill;
  const stroke = marked ? (t.id === "classic" ? t.node.stroke : role.accent) : t.node.stroke;
  const sw = t.node.strokeW;
  const shadow = t.node.shadow ? `url(#${cv.uid}-shadow)` : undefined;
  const body = (b: Box) => ({ x: ox + b.x, y: oy + b.y, w: b.w, h: b.h });
  const parts: string[] = [];
  const text = () => cv.block(ox + g.text.x, oy + g.text.y, g.text.w, g.text.anchor, g.label, g.sub, t.ink, t.subInk, g.shape === "bubble");
  if (g.ghosts) {
    const b0 = body(g.body);
    for (let i = g.ghosts.n; i >= 1; i--) parts.push(cv.shape("rrect", { x: b0.x + i * g.ghosts.dx, y: b0.y + i * g.ghosts.dy, w: b0.w, h: b0.h }, t.node.radius, { fill, stroke, sw, filter: shadow }));
  }
  const pieceParts = g.piece ? drawPiece({ cv, ln, role, fill, stroke, sw, shadow, caption: text }) : undefined;

  if (pieceParts) parts.push(...pieceParts);
  else switch (g.shape) {
    case "pages": {
      const b = body(g.body);
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const page = (rot: number) => {
        const r = cv.shape("rrect", { x: b.x, y: b.y, w: b.w, h: b.h }, t.node.radius ? 0.45 : 0, { fill: "#FFFFFF", stroke: t.id === "classic" || t.rough ? t.node.stroke : "#C9D3E6", sw: Math.max(sw, 0.06), filter: shadow });
        return rot ? el("g", { transform: `rotate(${rot} ${n(cx * u)} ${n(cy * u)})` }, r) : r;
      };
      parts.push(page(-9), page(5), page(0));
      const lines: [number, number][] = [[0.55, 0.7], [0.5, 0.95], [0.5, 0.88], [0.5, 0.95], [0.5, 0.72], [0.5, 0.85]];
      lines.forEach(([x0, x1], i) => {
        const y = b.y + 0.85 + i * 0.78 + (i > 0 ? 0.25 : 0);
        const color = i === 0 ? roleFor(t, colour).accent : t.id === "classic" ? "#000000" : "#C3CCDD";
        parts.push(el("line", { x1: (b.x + 0.6) * u, y1: y * u, x2: (b.x + b.w * (i === 0 ? 0.7 : x1) - 0.15) * u, y2: y * u, stroke: color, "stroke-width": (i === 0 ? 0.22 : 0.17) * u, "stroke-linecap": "round" }));
      });
      parts.push(nodeIcon(cv, g, ox, oy, role), text());
      break;
    }
    case "thumbnail": {
      const b = body(g.body);
      parts.push(cv.shape("rrect", b, t.node.radius ? 0.5 : 0, { fill: "#FFFFFF", stroke: t.node.stroke, sw: Math.max(sw, 0.06), filter: shadow }));
      const im = g.image!;
      const ib = body(im.box);
      const tile = (box: Box, key: string) => {
        if (im.href && !im.missing) {
          const clip = `${cv.uid}-clip-${ln.node.id}-${key}`;
          cv.defs.push(el("clipPath", { id: clip }, el("rect", { x: box.x * u, y: box.y * u, width: box.w * u, height: box.h * u, rx: (t.node.radius ? 0.3 : 0) * u })));
          return el("image", { x: box.x * u, y: box.y * u, width: box.w * u, height: box.h * u, "xlink:href": im.href, preserveAspectRatio: "xMidYMid slice", "clip-path": `url(#${clip})` });
        }
        return cv.shape("rrect", box, 0.25, { fill: "#F1F3F6", stroke: "#B8C0CE", sw: 0.06, dash: "0.4 0.3" }) + outlineArt("image", (box.x + box.w / 2) * u, (box.y + box.h / 2) * u, Math.min(2, box.h * 0.45) * u, "#8793A8", 0.1 * u);
      };
      if (im.bar) {
        const bar = body(im.bar);
        parts.push(cv.shape("rrect", { x: bar.x + 0.03, y: bar.y + 0.03, w: bar.w - 0.06, h: bar.h }, t.node.radius ? 0.45 : 0, { fill: role.disc }));
        parts.push(el("rect", { x: (bar.x + 0.03) * u, y: (bar.y + bar.h * 0.55) * u, width: (bar.w - 0.06) * u, height: bar.h * 0.45 * u, fill: role.disc }));
        [0, 1, 2].forEach((i) => parts.push(el("circle", { cx: (bar.x + 0.65 + i * 0.62) * u, cy: (bar.y + bar.h / 2 + 0.03) * u, r: 0.19 * u, fill: i === 0 ? "#E5736B" : i === 1 ? "#E9C25B" : "#7BC47F" })));
      }
      if (im.tiles) im.tiles.forEach((tb, i) => parts.push(tile(body(tb), String(i))));
      else parts.push(tile(ib, "0"));
      if (im.overlay) {
        const ob = body(im.overlay.box);
        const orole = roleFor(t, (im.overlay.color as ColorRole | undefined) ?? "rose");
        const ink = t.id === "classic" ? "#000000" : orole.accent;
        if (im.overlay.kind === "mask") parts.push(cv.shape("rrect", ob, 0.15, { fill: ink, opacity: t.id === "classic" ? 0.3 : 0.38 }));
        parts.push(cv.shape("rrect", ob, 0.15, { stroke: ink, sw: 0.14, ...(im.overlay.kind === "box" ? {} : { dash: "0.5 0.3" }) }));
      }
      for (const co of im.callouts ?? []) parts.push(cv.badgeNo(ox + co.cx, oy + co.cy, co.r, co.text, role));
      parts.push(text());
      break;
    }
    case "database": {
      const b = body(g.body);
      const ry = 0.55;
      const top = b.y + ry;
      const bottom = b.y + b.h - ry;
      const side = (x: number) => `M${n(x * u)} ${n(top * u)}L${n(x * u)} ${n(bottom * u)}`;
      const can = el("path", { d: `M${n(b.x * u)} ${n(top * u)}L${n(b.x * u)} ${n(bottom * u)}A${n((b.w / 2) * u)} ${n(ry * u)} 0 0 0 ${n((b.x + b.w) * u)} ${n(bottom * u)}L${n((b.x + b.w) * u)} ${n(top * u)}Z`, fill, stroke, "stroke-width": sw * u, "stroke-linejoin": "round", filter: shadow });
      void side;
      const cap = el("ellipse", { cx: (b.x + b.w / 2) * u, cy: top * u, rx: (b.w / 2) * u, ry: ry * u, fill: t.id === "classic" ? "#FFFFFF" : role.disc, stroke, "stroke-width": sw * u });
      parts.push(can, cap, nodeIcon(cv, g, ox, oy, role), text());
      break;
    }
    case "model": {
      const b = body(g.body);
      // A model is a card with a thin inner outline: a quiet mark inside the card, nothing that reaches an edge's end.
      const radius = Math.max(t.node.radius, t.id === "classic" ? 0 : 1.2);
      parts.push(cv.shape("rrect", b, radius, { fill, stroke, sw: sw * 1.1, filter: shadow }));
      const inset = 0.28;
      parts.push(cv.shape("rrect", { x: b.x + inset, y: b.y + inset, w: b.w - 2 * inset, h: b.h - 2 * inset }, Math.max(0, radius - inset), { stroke: t.id === "classic" ? stroke : role.accent, sw: sw * 0.6, ...(t.id === "classic" ? {} : { dash: "0.35 0.3" }) }));
      parts.push(nodeIcon(cv, g, ox, oy, role), text());
      break;
    }
    case "bubble": {
      const b = body(g.body);
      const tx = b.x + 1.1;
      parts.push(cv.shape("rrect", b, Math.max(t.node.radius, 0.6), { fill, stroke, sw, filter: shadow }));
      const tail: Seg[] = [["M", tx - 0.1, b.y + b.h - 0.02], ["L", tx - 0.45, b.y + b.h + 0.9], ["L", tx + 1.15, b.y + b.h - 0.02]];
      parts.push(cv.path(tail, { stroke: "none", sw: 0, fill, closed: true }));
      parts.push(el("polyline", { points: `${n((tx - 0.1) * u)},${n((b.y + b.h - 0.04) * u)} ${n((tx - 0.45) * u)},${n((b.y + b.h + 0.9) * u)} ${n((tx + 1.15) * u)},${n((b.y + b.h - 0.04) * u)}`, fill: "none", stroke, "stroke-width": sw * u, "stroke-linejoin": "round" }));
      parts.push(el("line", { x1: (tx - 0.04) * u, y1: (b.y + b.h) * u, x2: (tx + 1.09) * u, y2: (b.y + b.h) * u, stroke: fill, "stroke-width": (sw + 0.05) * u }));
      parts.push(nodeIcon(cv, g, ox, oy, role), text());
      break;
    }
    case "circle": {
      const b = body(g.body);
      parts.push(cv.shape("ellipse", b, 0, { fill, stroke, sw, filter: shadow }), text());
      break;
    }
    case "box": {
      const b = body(g.body);
      parts.push(cv.shape("rrect", b, t.node.radius ? 0.35 : 0, { fill, stroke, sw, filter: shadow }), text());
      break;
    }
    default: {
      const b = body(g.body);
      parts.push(cv.shape("rrect", b, t.node.radius, { fill, stroke, sw, filter: shadow }));
      if (marked && t.id !== "classic") parts.push(el("rect", { x: b.x * u, y: (b.y + 0.5) * u, width: 0.28 * u, height: (b.h - 1) * u, rx: 0.14 * u, fill: role.accent }));
      parts.push(nodeIcon(cv, g, ox, oy, role), text());
    }
  }
  if (g.tag) {
    const tg = g.tag;
    const tb = { x: ox + tg.cx - tg.w / 2, y: oy + tg.cy - tg.h / 2, w: tg.w, h: tg.h };
    parts.push(cv.shape("rrect", tb, tg.h / 2, { fill: t.id === "classic" ? "#FFFFFF" : role.accent, stroke: t.id === "classic" ? "#000000" : "#FFFFFF", sw: 0.1 }));
    parts.push(cv.text(tb.x + tb.w / 2, tb.y + tb.h / 2, tg.text, { size: 0.85, anchor: "middle", bold: true, fill: t.id === "classic" ? "#000000" : "#FFFFFF" }));
  }
  for (const bg of g.badges) parts.push(badgeChip(cv, bg.kind, ox + bg.cx, oy + bg.cy, bg.r));
  if (g.step) parts.push(cv.badgeNo(ox + g.step.cx, oy + g.step.cy, g.step.r, String(g.step.n), role));
  return el("g", { "data-node": ln.node.id }, parts);
}

function drawPanel(cv: Canvas, p: LPanel): string {
  const t = cv.t;
  const u = cv.u;
  const role = roleFor(t, p.role);
  const out: string[] = [];
  if (p.band) {
    const w = p.pill.w;
    const box = p.box;
    out.push(cv.shape("rrect", box, Math.min(t.panel.radius, 0.6), { fill: t.panel.fill ? role.tint : "none", stroke: role.line, sw: t.panel.strokeW, dash: t.panel.dash }));
    out.push(cv.shape("rrect", { x: box.x, y: box.y, w, h: box.h }, Math.min(t.panel.radius, 0.6), { fill: t.id === "classic" ? "#EDEDED" : role.disc, stroke: role.line, sw: t.panel.strokeW }));
    const avail = box.h - 0.7;
    const face = cv.fontsMeasure.bold;
    let size = PILL_SIZE;
    let lines = richWrap(p.stage.title, avail, face, size, 2, face);
    const longest = () => Math.max(...lines.map((l) => face.width(l, size)));
    if (longest() > avail) {
      size = Math.max(0.7, (size * avail) / longest());
      lines = richWrap(p.stage.title, avail, face, size, 2, face);
    }
    const cx = box.x + w / 2;
    const cy = box.y + box.h / 2;
    const rot = lines.map((l, i) => cv.text(cx, cy + (i - (lines.length - 1) / 2) * size * 1.25, l, { size, anchor: "middle", bold: true, fill: t.ink }));
    out.push(el("g", { transform: `rotate(-90 ${n(cx * u)} ${n(cy * u)})` }, rot));
    return el("g", { "data-stage": p.stage.id }, out);
  }
  out.push(cv.shape("rrect", p.box, t.panel.radius, { fill: t.panel.fill ? role.tint : "none", stroke: role.line, sw: t.panel.strokeW, dash: t.panel.dash }));
  const pill = p.pill;
  const cy = pill.y + pill.h / 2;
  if (!p.heading) {
    out.push(cv.text(pill.x + 0.1, cy, p.label ?? `${p.number} · ${p.stage.title} (continued)`, { size: SMALL_SIZE, fill: t.subInk }));
    return el("g", { "data-stage": p.stage.id }, out);
  }
  const nd = pill.numberD;
  const ncx = pill.x + (t.panel.pill === "pill" ? 0.3 : 0.1) + nd / 2;
  if (t.panel.pill === "pill") out.push(cv.shape("rrect", { x: pill.x, y: pill.y, w: pill.w, h: pill.h }, pill.h / 2, { fill: "#FFFFFF", stroke: role.line, sw: 0.06 }));
  if (t.id === "classic") out.push(cv.shape("ellipse", { x: ncx - nd / 2, y: cy - nd / 2, w: nd, h: nd }, 0, { fill: "#FFFFFF", stroke: t.ink, sw: 0.07 }), cv.text(ncx, cy, String(p.number), { size: SMALL_SIZE, anchor: "middle", fill: t.ink, bold: true }));
  else out.push(cv.shape("ellipse", { x: ncx - nd / 2, y: cy - nd / 2, w: nd, h: nd }, 0, { fill: role.accent }), cv.text(ncx, cy, String(p.number), { size: SMALL_SIZE, anchor: "middle", fill: "#FFFFFF", bold: true }));
  out.push(cv.text(ncx + nd / 2 + 0.5, cy, p.stage.title, { size: PILL_SIZE, bold: true, fill: t.ink }));
  return el("g", { "data-stage": p.stage.id }, out);
}

/** Shortens the end of a path by `d` em along its final direction and returns the tip and the unit direction. */
function trimEnd(segs: Seg[], d: number): { segs: Seg[]; tip: Pt; dir: Pt } {
  const last = segs[segs.length - 1]!;
  const prevEnd = (): Pt => {
    const p = segs[segs.length - 2]!;
    return [p[p.length - 2] as number, p[p.length - 1] as number];
  };
  const end: Pt = [last[last.length - 2] as number, last[last.length - 1] as number];
  let from: Pt;
  if (last[0] === "C") from = [last[3], last[4]];
  else if (last[0] === "Q") from = [last[1], last[2]];
  else from = prevEnd();
  if (Math.hypot(end[0] - from[0], end[1] - from[1]) < 0.05) from = prevEnd();
  const len = Math.hypot(end[0] - from[0], end[1] - from[1]) || 1;
  const dir: Pt = [(end[0] - from[0]) / len, (end[1] - from[1]) / len];
  const cut = Math.min(d, len * 0.9);
  const ne: Pt = [end[0] - dir[0] * cut, end[1] - dir[1] * cut];
  const out = segs.slice(0, -1) as Seg[];
  if (last[0] === "C") out.push(["C", last[1], last[2], last[3] - dir[0] * cut * 0.5, last[4] - dir[1] * cut * 0.5, ne[0], ne[1]]);
  else if (last[0] === "Q") out.push(["Q", last[1], last[2], ne[0], ne[1]]);
  else out.push(["L", ne[0], ne[1]]);
  return { segs: out, tip: end, dir };
}

const ARROW_LEN = 0.95;
const ARROW_HALF = 0.4;

function arrow(cv: Canvas, tip: Pt, dir: Pt, color: string): string {
  const { u, t } = cv;
  const len = t.edge.arrow === "open" ? 0.9 : ARROW_LEN;
  const half = t.edge.arrow === "open" ? 0.42 : ARROW_HALF;
  const bx = tip[0] - dir[0] * len;
  const by = tip[1] - dir[1] * len;
  const lx = bx - dir[1] * half;
  const ly = by + dir[0] * half;
  const rx = bx + dir[1] * half;
  const ry = by - dir[0] * half;
  if (t.edge.arrow === "open") return cv.path([["M", lx, ly], ["L", tip[0], tip[1]], ["L", rx, ry]], { stroke: color, sw: t.edge.width });
  return el("path", { d: `M${n(tip[0] * u)} ${n(tip[1] * u)}L${n(lx * u)} ${n(ly * u)}L${n(rx * u)} ${n(ry * u)}Z`, fill: color, stroke: color, "stroke-width": 0.04 * u, "stroke-linejoin": "round" });
}

/** The colour and pattern of an arrow class: a colour in the colour themes, a pattern (and weight) in black and white. */
export function edgeLook(t: DiagramTheme, e: Pick<DiagramEdge, "kind" | "style">): { color: string; dash?: string; width: number } {
  const styleDash = e.style === "dashed" ? "0.75 0.5" : e.style === "feedback" ? "1.4 0.4 0.2 0.4" : undefined;
  const classic = t.id === "classic";
  switch (e.kind) {
    case "operation":
      return { color: classic ? t.line : t.roles.blue.accent, dash: styleDash, width: t.edge.width * (classic ? 1.6 : 1.15) };
    case "gradient":
      return { color: classic ? t.line : t.roles.orange.accent, dash: styleDash ?? "0.9 0.45", width: t.edge.width * 1.1 };
    case "control":
      return { color: classic ? t.line : t.roles.purple.accent, dash: styleDash ?? "0.18 0.42", width: t.edge.width * 1.1 };
    case "data":
      return { color: t.line, dash: styleDash, width: t.edge.width };
    default:
      return { color: t.line, dash: styleDash, width: t.edge.width };
  }
}

/** The point halfway along a path, for a step number. */
function midpoint(segs: Seg[]): Pt {
  const pts = flatten(segs);
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    if (run + d >= total / 2 && d > 0) {
      const k = (total / 2 - run) / d;
      return [pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * k, pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * k];
    }
    run += d;
  }
  return pts[0]!;
}

function drawEdge(cv: Canvas, e: LEdge): string {
  const t = cv.t;
  const u = cv.u;
  const look = edgeLook(t, e.edge);
  const dash = look.dash;
  const trimmed = trimEnd(e.path, t.edge.arrow === "open" ? 0.15 : ARROW_LEN * 0.7);
  const out: string[] = [cv.path(trimmed.segs, { stroke: look.color, sw: look.width, dash }), arrow(cv, trimmed.tip, trimmed.dir, look.color)];
  if (e.edge.step !== undefined) {
    const pos: Pt = e.label ? [e.label.box.x - 0.15 - 0.7, e.label.box.y + e.label.box.h / 2] : midpoint(e.path);
    out.push(cv.badgeNo(pos[0], pos[1], 0.7, String(e.edge.step), roleFor(t, "blue")));
  }
  if (e.label) {
    const b = e.label.box;
    const w = cv.t.edge.labelPill ? 0 : 0.2;
    out.push(t.edge.labelPill ? cv.shape("rrect", b, b.h / 2, { fill: "#FFFFFF", stroke: t.id === "illustrated" || t.id === "3d" ? "#D5DBE7" : "#CBD5E1", sw: 0.06 }) : el("rect", { x: (b.x + w) * u, y: (b.y + 0.1) * u, width: (b.w - 2 * w) * u, height: (b.h - 0.2) * u, fill: "#FFFFFF" }));
    out.push(cv.text(b.x + b.w / 2, b.y + b.h / 2, e.label.text, { size: SMALL_SIZE, anchor: "middle", fill: t.subInk }));
  }
  return el("g", { "data-edge": `${e.edge.from}>${e.edge.to}` }, out);
}

function drawLegend(cv: Canvas, layout: Layout): string {
  const t = cv.t;
  const u = cv.u;
  const out: string[] = [];
  for (const it of layout.legend) {
    const b = it.box;
    const cy = b.y + b.h / 2;
    let sw = 1.6;
    if (it.kind === "badge") out.push(badgeChip(cv, it.badge!, b.x + 0.72, cy, 0.62));
    else if (it.kind === "color") {
      const r = roleFor(t, it.color);
      out.push(cv.shape("rrect", { x: b.x + 0.1, y: cy - 0.55, w: 1.2, h: 1.1 }, 0.25, { fill: r.tint, stroke: t.id === "classic" ? "#000000" : r.accent, sw: 0.09 }));
    } else if (it.kind === "arrow") {
      sw = 2.6;
      const look = edgeLook(t, { kind: it.arrow, style: "solid" });
      out.push(cv.path([["M", b.x + 0.1, cy], ["L", b.x + 2.3, cy]], { stroke: look.color, sw: look.width, dash: look.dash }), arrow(cv, [b.x + 2.4, cy], [1, 0], look.color));
    } else {
      sw = 2.6;
      const dash = it.style === "dashed" ? "0.75 0.5" : "1.4 0.4 0.2 0.4";
      out.push(cv.path([["M", b.x + 0.1, cy], ["L", b.x + 2.3, cy]], { stroke: t.line, sw: t.edge.width, dash }));
    }
    out.push(cv.text(b.x + sw + 0.5, cy, it.text, { size: SMALL_SIZE, fill: t.subInk }));
  }
  return el("g", { "data-legend": "" }, out);
}

const shadowDefs = (cv: Canvas): string[] => {
  const { t, u } = cv;
  if (!(t.node.shadow || t.icon.style === "sticker" || t.icon.style === "3d")) return [];
  return [
    el("filter", { id: `${cv.uid}-shadow`, x: "-20%", y: "-20%", width: "140%", height: "160%" }, el("feDropShadow", { dx: 0, dy: 0.13 * u, stdDeviation: 0.2 * u, "flood-color": "#1F2A44", "flood-opacity": 0.14 })),
    el("filter", { id: `${cv.uid}-sticker`, x: "-30%", y: "-30%", width: "160%", height: "170%" }, el("feDropShadow", { dx: 0, dy: 0.1 * u, stdDeviation: 0.1 * u, "flood-color": "#1F2A44", "flood-opacity": 0.28 })),
  ];
};

/** The panels, arrows and nodes of one layout (not its legend), in drawing order. */
function drawBody(cv: Canvas, layout: Layout): string[] {
  const roleOfStage = new Map(layout.panels.map((p) => [p.stage.id, p.role]));
  const body: string[] = [];
  for (const p of [...layout.panels].sort((x, y) => x.depth - y.depth)) body.push(drawPanel(cv, p));
  for (const e of layout.edges) body.push(drawEdge(cv, e));
  for (const nd of layout.nodes) body.push(drawNode(cv, nd, nd.node.stage ? roleOfStage.get(nd.node.stage) : undefined));
  return body;
}

/** A multi-panel figure: a frame and a letter per panel, shared headings, zoom callouts, then each panel's own drawing. */
function drawFigure(cv: Canvas, layout: Layout, defs: string[]): string[] {
  const fig = layout.figure!;
  const t = cv.t;
  const u = cv.u;
  const out: string[] = [];
  const frameLine = t.id === "classic" ? "#000000" : t.roles.grey.line;
  for (const h of fig.headers) {
    const cx = h.box.x + h.box.w / 2;
    const cy = h.box.y + h.box.h / 2;
    const label = cv.text(cx, cy, h.text, { size: 1.05, anchor: "middle", bold: true, fill: t.ink });
    out.push(h.rotate ? el("g", { transform: `rotate(-90 ${n(cx * u)} ${n(cy * u)})` }, label) : label);
  }
  for (const part of fig.parts) {
    out.push(cv.shape("rrect", part.frame, t.panel.radius ? Math.min(1, t.panel.radius) : 0, { stroke: frameLine, sw: 0.06, ...(t.id === "classic" ? {} : { fill: "none" }) }));
    const label = fig.letters ? `(${part.letter})` : "";
    const x = part.frame.x + 0.7;
    const y = part.frame.y + 0.7 + 0.8;
    if (label) out.push(cv.text(x, y, label, { size: 1.15, bold: true, fill: t.ink }));
    if (part.title) out.push(cv.text(x + (label ? cv.fontsMeasure.bold.width(label, 1.15) + 0.5 : 0), y, part.title, { size: 1.05, fill: t.ink, bold: false }));
  }
  // zoom lines run behind the panels' cards, so only the gaps show them
  for (const z of fig.zooms) {
    for (const [x1, y1, x2, y2] of z.lines) out.push(el("line", { x1: x1 * u, y1: y1 * u, x2: x2 * u, y2: y2 * u, stroke: t.subInk, "stroke-width": 0.07 * u, "stroke-dasharray": dashMm("0.45 0.35", u) }));
    out.push(cv.shape("rrect", z.rect, t.node.radius ? 0.5 : 0, { stroke: t.subInk, sw: 0.1, dash: "0.45 0.35" }));
  }
  fig.parts.forEach((part, i) => {
    const sub = new Canvas(u, t, `${cv.uid}-p${i}`);
    const inner = drawBody(sub, part.layout);
    defs.push(...sub.defs, ...shadowDefs(sub));
    out.push(el("g", { transform: `translate(${n(part.origin[0] * u)} ${n(part.origin[1] * u)})`, "data-panel": part.id }, inner));
  });
  return out;
}

/** Draws the layout. `u` is millimetres per em. */
export function renderDiagram(layout: Layout, spec: DiagramSpec, theme: DiagramTheme, o: DiagramRenderOptions): DiagramRendered {
  const cv = new Canvas(o.u, theme, `${o.uid}`);
  const u = o.u;
  const defs: string[] = [];
  const body = layout.figure ? drawFigure(cv, layout, defs) : drawBody(cv, layout);
  if (layout.legend.length) body.push(drawLegend(cv, layout));

  defs.unshift(...cv.defs, ...shadowDefs(cv));
  const widthMm = layout.w * u;
  const heightMm = layout.h * u;
  const tid = `${cv.uid}-title`;
  const did = `${cv.uid}-desc`;
  const svg = el(
    "svg",
    {
      xmlns: "http://www.w3.org/2000/svg",
      "xmlns:xlink": "http://www.w3.org/1999/xlink",
      width: `${n(widthMm)}mm`,
      height: `${n(heightMm)}mm`,
      viewBox: `0 0 ${n(widthMm)} ${n(heightMm)}`,
      role: "img",
      "aria-labelledby": o.title && o.desc ? `${tid} ${did}` : o.title ? tid : undefined,
      "font-family": theme.fontCss,
    },
    [o.title ? el("title", { id: tid }, esc(o.title)) : "", o.desc ? el("desc", { id: did }, esc(o.desc)) : "", defs.length ? el("defs", {}, defs) : "", ...body],
  );
  void LABEL_SIZE;
  void spec;
  return { svg, widthMm, heightMm, minTextPt: (SMALL_SIZE * u) / PT };
}

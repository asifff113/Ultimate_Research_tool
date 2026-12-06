// Layout: Graphviz decides positions, nothing else.
//
// Node sizes are measured from the theme's bundled font (diagram-shapes.ts) and handed to Graphviz as fixed-size
// boxes; stages become clusters whose heading is reserved as a fixed-size label; edge labels are reserved the same
// way. Graphviz's JSON output gives node positions, cluster boxes and edge splines. Our own renderer then draws
// everything, so every theme styles the same layout. Graphviz never draws and never measures text.
//
// Everything here is in em (one em = the label's font size). A layout is computed once at em scale, then the
// planner picks the font size that makes it fill the column (diagram-export.ts): positions scale linearly.
// Long pipelines wrap onto more rows by folding the layout at rank boundaries; the connectors between rows and
// the feedback loops are routed here by our own code, because Graphviz routes neither well.

import { Graphviz } from "@hpcc-js/wasm-graphviz";
import { type DiagramEdge, type DiagramNode, type DiagramSpec, type DiagramStage, type ColorRole, type EdgeKind, type EdgeStyle, EDGE_KINDS, EDGE_KIND_TEXT } from "./diagram.ts";
import type { DiagramTheme } from "./diagram-themes.ts";
import { type Box, type MeasureContext, type NodeGeom, SMALL_SIZE, UNIFORM_SHAPES, edgeLabelSize, fontsOf, measureNode, pillSize } from "./diagram-shapes.ts";

/** Graphviz works in points; one em is this many of them. */
const P = 20;

export type Dir = "LR" | "TB";

/** A path: moves, lines, quadratic and cubic curves, in em. */
export type Seg = ["M", number, number] | ["L", number, number] | ["Q", number, number, number, number] | ["C", number, number, number, number, number, number];

export interface LNode {
  node: DiagramNode;
  geom: NodeGeom;
  box: Box;
}

export interface LEdge {
  edge: DiagramEdge;
  path: Seg[];
  /** Where it came from: Graphviz's spline, a connector between rows, or a feedback loop. */
  kind: "spline" | "wrap" | "loop";
  label?: { text: string; box: Box };
}

export interface LPanel {
  stage: DiagramStage;
  number: number;
  role: ColorRole;
  box: Box;
  /** The numbered heading. */
  pill: Box & { numberD: number };
  /** Only the first piece of a stage that was folded onto two rows has a heading. */
  heading: boolean;
  /** The plain label of a continued piece (no heading); a shorter form when an arrow needs the room. */
  label?: string;
  /** Nesting: 0 for a top-level stage. Panels are drawn outermost first. */
  depth: number;
  /** A phase band: the title runs along the left edge. */
  band?: boolean;
}

export interface LegendItem {
  kind: "badge" | "color" | "edge" | "arrow";
  badge?: string;
  color?: ColorRole;
  style?: EdgeStyle;
  /** An arrow class. */
  arrow?: EdgeKind;
  text: string;
  box: Box;
}

export interface Layout {
  w: number;
  h: number;
  direction: Dir;
  rows: number;
  nodes: LNode[];
  edges: LEdge[];
  panels: LPanel[];
  legend: LegendItem[];
  /** Pairs that overlap after layout; the check DGM107 reports them. */
  overlaps: string[];
  /** How many times an arrow routed by our code (a connector between rows, a feedback loop) crosses another arrow. Not an error; the chooser prefers none. */
  crossings: number;
  /** Set for a multi-panel figure: the panels, each a layout of its own, placed in a grid. */
  figure?: FigureLayout;
}

export interface FigurePart {
  id: string;
  letter: string;
  title?: string;
  /** The panel's frame in the figure. */
  frame: Box;
  /** Where the part's own layout starts, in the figure. */
  origin: [number, number];
  layout: Layout;
  spec: DiagramSpec;
}

export interface FigureLayout {
  parts: FigurePart[];
  /** Shared row and column headings. */
  headers: { text: string; box: Box; rotate: boolean }[];
  /** Zoom-in callouts: the dashed region on the source node and the lines out to the detail panel. */
  zooms: { rect: Box; lines: [number, number, number, number][] }[];
  letters: boolean;
}

export const stageRoles: ColorRole[] = ["blue", "green", "orange", "purple", "rose", "teal"];

let gvReady: Promise<Graphviz> | undefined;
const graphviz = () => (gvReady ??= Graphviz.load());

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const table = (w: number, h: number) => `<<TABLE BORDER="0" CELLBORDER="0" CELLSPACING="0" CELLPADDING="0"><TR><TD WIDTH="${Math.round(w * P)}" HEIGHT="${Math.round(h * P)}" FIXEDSIZE="TRUE"></TD></TR></TABLE>>`;

interface Raw {
  direction: Dir;
  /** Node boxes in screen em, y down, origin arbitrary. */
  boxes: Map<string, Box>;
  /** Spline points per edge index, in screen em, plus the label centre. */
  splines: Map<number, { pts: [number, number][]; lp?: [number, number] }>;
  clusters: Map<string, Box>;
  geoms: Map<string, NodeGeom>;
}

function points(pos: string): [number, number][] {
  return pos
    .split(" ")
    .filter((t) => !/^[es],/.test(t))
    .map((t) => t.split(",").map(Number) as [number, number]);
}

/** Stages by parent (undefined: the top level). A parent that does not exist, or a cycle, counts as top level. */
export function stageChildren(stages: DiagramStage[]): Map<string | undefined, DiagramStage[]> {
  const ids = new Set(stages.map((s) => s.id));
  const parentOf = (s: DiagramStage) => {
    let p = s.parent && ids.has(s.parent) && s.parent !== s.id ? s.parent : undefined;
    // a cycle: walk up; if it comes back, cut it here
    for (let hops = 0, cur = p; cur && hops < stages.length + 1; hops++) {
      const next = stages.find((x) => x.id === cur)?.parent;
      if (next === s.id) return undefined;
      cur = next;
    }
    return p;
  };
  const out = new Map<string | undefined, DiagramStage[]>();
  for (const s of stages) {
    const p = parentOf(s);
    out.set(p, [...(out.get(p) ?? []), s]);
  }
  return out;
}

/** Whether a stage, or one inside it, has a node. */
export function stageHasNodes(st: DiagramStage, kids: Map<string | undefined, DiagramStage[]>, byStage: Map<string, unknown[]>): boolean {
  return (byStage.get(st.id)?.length ?? 0) > 0 || (kids.get(st.id) ?? []).some((c) => stageHasNodes(c, kids, byStage));
}

/** One Graphviz run in one direction. */
async function runGraphviz(spec: DiagramSpec, theme: DiagramTheme, cx: MeasureContext, dir: Dir, geoms: Map<string, NodeGeom>, stages: DiagramStage[]): Promise<Raw> {
  const m = theme.metrics;
  const gv = await graphviz();
  const out: string[] = [];
  out.push(`digraph G { graph [rankdir=${dir}, splines=${theme.edge.routing === "straight" ? "polyline" : "spline"}, nodesep=${((m.nodeSep * P) / 72).toFixed(3)}, ranksep=${((m.rankSep * P) / 72).toFixed(3)}, newrank=true, compound=false, pad=0, fontname="Inter", ordering=out];`);
  out.push(`node [shape=box, fixedsize=true, label="", margin=0, fontname="Inter"]; edge [arrowhead=none, fontname="Inter"];`);
  const byStage = new Map<string, string[]>();
  for (const n of spec.nodes) if (n.stage) byStage.set(n.stage, [...(byStage.get(n.stage) ?? []), n.id]);
  const nodeLine = (id: string) => {
    const g = geoms.get(id)!;
    return `${q(id)} [width=${((g.w * P) / 72).toFixed(4)}, height=${((g.h * P) / 72).toFixed(4)}];`;
  };
  const kids = stageChildren(stages);
  const emit = (st: DiagramStage): string => {
    if (!stageHasNodes(st, kids, byStage)) return "";
    const ids = byStage.get(st.id) ?? [];
    const pill = pillSize(st.title, cx);
    const label = st.band ? table(0.2, 0.2) : table(pill.w, pill.h + 0.5);
    return `subgraph ${q(`cluster_${st.id}`)} { label=${label}; labeljust=l; labelloc=t; margin=${Math.round(m.panelPad * P)}; style=invis; ${ids.map(nodeLine).join(" ")} ${(kids.get(st.id) ?? []).map(emit).join(" ")} }`;
  };
  for (const st of kids.get(undefined) ?? []) {
    const text = emit(st);
    if (text) out.push(text);
  }
  for (const n of spec.nodes) if (!n.stage || !byStage.has(n.stage)) out.push(nodeLine(n.id));
  spec.edges.forEach((e, i) => {
    if (e.style === "feedback") return;
    const lab = e.label ? edgeLabelSize(e.label, cx) : undefined;
    out.push(`${q(e.from)} -> ${q(e.to)} [id=${q(`e${i}`)}${lab ? `, label=${table(lab.w, lab.h)}` : ""}];`);
  });
  for (const group of spec.align) {
    const ids = group.filter((id) => geoms.has(id));
    if (ids.length > 1) out.push(`{rank=same; ${ids.map(q).join("; ")}}`);
  }
  out.push("}");
  const json = JSON.parse(gv.layout(out.join("\n"), "json", "dot")) as {
    bb: string;
    objects?: { name: string; bb?: string; pos?: string; _gvid: number }[];
    edges?: { id?: string; pos?: string; lp?: string }[];
  };
  const bb = json.bb.split(",").map(Number) as [number, number, number, number];
  const H = bb[3] - bb[1];
  const sx = (x: number) => (x - bb[0]) / P;
  const sy = (y: number) => (H - (y - bb[1])) / P;
  const boxes = new Map<string, Box>();
  const clusters = new Map<string, Box>();
  for (const o of json.objects ?? []) {
    if (o.name.startsWith("cluster_") && o.bb) {
      const [x0, y0, x1, y1] = o.bb.split(",").map(Number) as [number, number, number, number];
      clusters.set(o.name.slice(8), { x: sx(x0), y: sy(y1), w: (x1 - x0) / P, h: (y1 - y0) / P });
    } else if (o.pos && geoms.has(o.name)) {
      const [x, y] = o.pos.split(",").map(Number) as [number, number];
      const g = geoms.get(o.name)!;
      boxes.set(o.name, { x: sx(x) - g.w / 2, y: sy(y) - g.h / 2, w: g.w, h: g.h });
    }
  }
  const splines = new Map<number, { pts: [number, number][]; lp?: [number, number] }>();
  for (const e of json.edges ?? []) {
    const i = Number(e.id?.slice(1));
    if (!e.pos || Number.isNaN(i)) continue;
    const lp = e.lp ? (e.lp.split(",").map(Number) as [number, number]) : undefined;
    splines.set(i, { pts: points(e.pos).map(([x, y]) => [sx(x), sy(y)]), lp: lp ? [sx(lp[0]), sy(lp[1])] : undefined });
  }
  return { direction: dir, boxes, splines, clusters, geoms };
}

// ---------- folding, routing, assembling ----------

interface Frame {
  /** Screen to frame: a runs along the flow, b across it. */
  to: (x: number, y: number) => [number, number];
  from: (a: number, b: number) => [number, number];
}
const FRAMES: Record<Dir, Frame> = {
  LR: { to: (x, y) => [x, y], from: (a, b) => [a, b] },
  TB: { to: (x, y) => [y, x], from: (a, b) => [b, a] },
};

/** Frame-space rectangle: a0..a1 along the flow, b0..b1 across. */
interface FBox {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}
const fbox = (f: Frame, bx: Box): FBox => {
  const p = f.to(bx.x, bx.y);
  const r = f.to(bx.x + bx.w, bx.y + bx.h);
  return { a0: Math.min(p[0], r[0]), a1: Math.max(p[0], r[0]), b0: Math.min(p[1], r[1]), b1: Math.max(p[1], r[1]) };
};
const sbox = (f: Frame, b: FBox): Box => {
  const p = f.from(b.a0, b.b0);
  const r = f.from(b.a1, b.b1);
  return { x: Math.min(p[0], r[0]), y: Math.min(p[1], r[1]), w: Math.abs(r[0] - p[0]), h: Math.abs(r[1] - p[1]) };
};

const union = (boxes: Box[]): Box => {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
const grow = (b: Box, l: number, t: number, r: number, bt: number): Box => ({ x: b.x - l, y: b.y - t, w: b.w + l + r, h: b.h + t + bt });
const shift = (b: Box, dx: number, dy: number): Box => ({ ...b, x: b.x + dx, y: b.y + dy });

/** A polyline with rounded corners. */
export function rounded(pts: [number, number][], r: number): Seg[] {
  const out: Seg[] = [["M", pts[0]![0], pts[0]![1]]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]!;
    const [cx, cy] = pts[i]!;
    const [nx, ny] = pts[i + 1]!;
    const d1 = Math.hypot(cx - px, cy - py);
    const d2 = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(r, d1 / 2, d2 / 2);
    if (rr < 0.01) {
      out.push(["L", cx, cy]);
      continue;
    }
    out.push(["L", cx - ((cx - px) / d1) * rr, cy - ((cy - py) / d1) * rr]);
    out.push(["Q", cx, cy, cx + ((nx - cx) / d2) * rr, cy + ((ny - cy) / d2) * rr]);
  }
  const last = pts[pts.length - 1]!;
  out.push(["L", last[0], last[1]]);
  return out;
}

const cubic = (pts: [number, number][]): Seg[] => {
  const segs: Seg[] = [["M", pts[0]![0], pts[0]![1]]];
  for (let i = 1; i + 2 < pts.length; i += 3) segs.push(["C", pts[i]![0], pts[i]![1], pts[i + 1]![0], pts[i + 1]![1], pts[i + 2]![0], pts[i + 2]![1]]);
  if (pts.length < 4) segs.push(["L", pts[pts.length - 1]![0], pts[pts.length - 1]![1]]);
  return segs;
};

/**
 * Where to cut a long flow: rank boundaries that split the fewest stages near equal lengths.
 * `centres` are the rank positions along the flow; returns the first rank index of each group after the first.
 */
function cuts(ranks: { a0: number; a1: number; stages: Set<string> }[], rows: number): number[] {
  if (rows <= 1 || ranks.length < 2) return [];
  const total = ranks[ranks.length - 1]!.a1 - ranks[0]!.a0;
  const out: number[] = [];
  let from = 1;
  for (let k = 1; k < rows; k++) {
    const target = ranks[0]!.a0 + (total * k) / rows;
    let best = -1;
    let bestScore = Infinity;
    for (let i = Math.max(from, out.length ? out[out.length - 1]! + 1 : 1); i < ranks.length - (rows - 1 - k); i++) {
      const gap = ranks[i]!.a0 - ranks[i - 1]!.a1;
      const mid = ranks[i - 1]!.a1 + gap / 2;
      const split = [...ranks[i - 1]!.stages].filter((s) => ranks[i]!.stages.has(s)).length;
      const score = Math.abs(mid - target) / total + split * 0.6;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) break;
    out.push(best);
    from = best + 1;
  }
  return out;
}

/** What one Graphviz run gives, before it is folded into rows. */
export interface RawLayout {
  raw: Raw;
  spec: DiagramSpec;
  theme: DiagramTheme;
  cx: MeasureContext;
  stages: DiagramStage[];
}

/** Runs Graphviz once for a direction. Edges to unknown nodes and duplicate nodes are dropped here; the checks report them. */
export async function rawLayout(input: DiagramSpec, theme: DiagramTheme, direction: Dir, dir?: string): Promise<RawLayout> {
  const seen = new Set<string>();
  const nodes = input.nodes.filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)));
  const stageIds = new Set(input.stages.map((s) => s.id));
  const spec: DiagramSpec = {
    ...input,
    nodes: nodes.map((n) => (n.stage && !stageIds.has(n.stage) ? { ...n, stage: undefined } : n)),
    edges: input.edges.filter((e) => seen.has(e.from) && seen.has(e.to)),
  };
  const base: MeasureContext = { theme, fonts: fontsOf(theme), dir, direction };
  // Equal sizes: the same width down a top-down flow, the same height along a left-to-right one. A hero node is the exception.
  const first = spec.nodes.filter((n) => UNIFORM_SHAPES.includes(n.shape) && n.size !== "hero").map((n) => measureNode(n, base));
  const cx: MeasureContext = { ...base, ...(direction === "TB" ? { minW: Math.max(0, ...first.map((g) => g.w)) } : { minBodyH: Math.max(0, ...first.map((g) => (g.shape === "database" ? g.h - 1.1 : g.body.h))) }) };
  const geoms = new Map(spec.nodes.map((n) => [n.id, measureNode(n, cx)]));
  const raw = await runGraphviz(spec, theme, cx, direction, geoms, spec.stages);
  return { raw, spec, theme, cx, stages: spec.stages };
}

/** Points along a path, close enough together to test whether it passes through a box. */
function pathPoints(path: Seg[]): [number, number][] {
  const out: [number, number][] = [];
  let cur: [number, number] = [0, 0];
  const line = (to: [number, number]) => {
    const n = Math.max(1, Math.ceil(Math.hypot(to[0] - cur[0], to[1] - cur[1]) / 0.25));
    for (let i = 1; i <= n; i++) out.push([cur[0] + ((to[0] - cur[0]) * i) / n, cur[1] + ((to[1] - cur[1]) * i) / n]);
    cur = to;
  };
  for (const s of path) {
    if (s[0] === "M") {
      cur = [s[1], s[2]];
      out.push(cur);
    } else if (s[0] === "L") line([s[1], s[2]]);
    else if (s[0] === "Q") {
      const [p0, c, p1] = [cur, [s[1], s[2]] as [number, number], [s[3], s[4]] as [number, number]];
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        out.push([(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]]);
      }
      cur = p1;
    } else {
      const [p0, c1, c2, p1] = [cur, [s[1], s[2]] as [number, number], [s[3], s[4]] as [number, number], [s[5], s[6]] as [number, number]];
      for (let i = 1; i <= 24; i++) {
        const t = i / 24;
        const u = 1 - t;
        out.push([u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1]]);
      }
      cur = p1;
    }
  }
  return out;
}

/** Folds a raw layout into `rows` groups, routes connectors and loops, adds the legend, and normalises the origin. */
export function foldLayout(r: RawLayout, rows: number, o: { legend?: boolean } = {}): Layout {
  const { raw, spec, theme, cx } = r;
  const f = FRAMES[raw.direction];
  const m = theme.metrics;
  const ids = spec.nodes.map((n) => n.id);
  const nodeOf = new Map(spec.nodes.map((n) => [n.id, n]));
  const kidsOf = stageChildren(r.stages);
  const nodesByStage = new Map<string, DiagramNode[]>();
  for (const n of spec.nodes) if (n.stage) nodesByStage.set(n.stage, [...(nodesByStage.get(n.stage) ?? []), n]);
  const usedStages = r.stages.filter((s) => stageHasNodes(s, kidsOf, nodesByStage));
  const depthOf = (s: DiagramStage): number => {
    const parent = [...kidsOf].find(([, list]) => list.includes(s))?.[0];
    return parent === undefined ? 0 : 1 + depthOf(r.stages.find((x) => x.id === parent)!);
  };
  const stageNo = new Map(usedStages.map((s, i) => [s.id, i + 1]));
  const roleOf = new Map(usedStages.map((s, i) => [s.id, s.color ?? stageRoles[i % stageRoles.length]!]));
  const band = 1.85 + 0.5; // the heading's height plus its gap
  const pad = usedStages.length ? m.panelPad : 0.2;

  // ranks along the flow
  const fb = new Map(ids.map((id) => [id, fbox(f, raw.boxes.get(id)!)]));
  const order = [...ids].sort((x, y) => fb.get(x)!.a0 + fb.get(x)!.a1 - (fb.get(y)!.a0 + fb.get(y)!.a1));
  const ranks: { a0: number; a1: number; ids: string[]; stages: Set<string> }[] = [];
  for (const id of order) {
    const b = fb.get(id)!;
    const c = (b.a0 + b.a1) / 2;
    const last = ranks[ranks.length - 1];
    if (last && c - (last.a0 + last.a1) / 2 < 0.6) {
      last.a0 = Math.min(last.a0, b.a0);
      last.a1 = Math.max(last.a1, b.a1);
      last.ids.push(id);
      const st = nodeOf.get(id)!.stage;
      if (st) last.stages.add(st);
    } else ranks.push({ a0: b.a0, a1: b.a1, ids: [id], stages: new Set(nodeOf.get(id)!.stage ? [nodeOf.get(id)!.stage!] : []) });
  }
  const cutAt = cuts(ranks, rows);
  const groupOfRank = ranks.map((_, i) => cutAt.filter((c) => c <= i).length);
  const group = new Map<string, number>();
  ranks.forEach((rk, i) => rk.ids.forEach((id) => group.set(id, groupOfRank[i]!)));
  const nGroups = cutAt.length + 1;

  // frame extent of each group (nodes only, then with their panel's padding)
  const ext: FBox[] = Array.from({ length: nGroups }, () => ({ a0: Infinity, a1: -Infinity, b0: Infinity, b1: -Infinity }));
  for (const id of ids) {
    const g = group.get(id)!;
    const b = fb.get(id)!;
    const e = ext[g]!;
    // badges stick out of the top edge
    const over = nodeOf.get(id)!.badges.length || nodeOf.get(id)!.step !== undefined ? 0.75 : 0;
    e.a0 = Math.min(e.a0, b.a0 - (raw.direction === "TB" ? over : 0));
    e.a1 = Math.max(e.a1, b.a1);
    e.b0 = Math.min(e.b0, b.b0 - (raw.direction === "LR" ? over : 0));
    e.b1 = Math.max(e.b1, b.b1);
  }
  // a label Graphviz put beside an arrow inside a group belongs to the group's extent, so it never lands in the gap's lanes
  spec.edges.forEach((e, i) => {
    if (!e.label || e.style === "feedback" || !group.has(e.from) || group.get(e.from) !== group.get(e.to)) return;
    const lp = raw.splines.get(i)?.lp;
    if (!lp) return;
    const s = edgeLabelSize(e.label, cx);
    const [a, b] = f.to(lp[0], lp[1]);
    const half = raw.direction === "TB" ? { a: s.h / 2, b: s.w / 2 } : { a: s.w / 2, b: s.h / 2 };
    const x = ext[group.get(e.from)!]!;
    x.a0 = Math.min(x.a0, a - half.a);
    x.a1 = Math.max(x.a1, a + half.a);
    x.b0 = Math.min(x.b0, b - half.b);
    x.b1 = Math.max(x.b1, b + half.b);
  });
  if (nGroups === 1) {
    // one group: Graphviz's own cluster boxes already hold the nodes and their headings
    for (const st of usedStages) {
      const c = raw.clusters.get(st.id);
      if (!c) continue;
      const cb = fbox(f, c);
      ext[0]!.a0 = Math.min(ext[0]!.a0, cb.a0);
      ext[0]!.a1 = Math.max(ext[0]!.a1, cb.a1);
      ext[0]!.b0 = Math.min(ext[0]!.b0, cb.b0);
      ext[0]!.b1 = Math.max(ext[0]!.b1, cb.b1);
    }
  } else {
    for (const e of ext) {
      if (!usedStages.length) continue;
      if (raw.direction === "LR") {
        e.a0 -= pad;
        e.a1 += pad;
        e.b0 -= pad + band;
        e.b1 += pad;
      } else {
        e.a0 -= pad + band;
        e.a1 += pad;
        e.b0 -= pad;
        e.b1 += pad;
      }
    }
  }

  // wrap connectors and loops, to know how many lanes each group needs
  const loops = spec.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.style === "feedback" && group.has(e.from) && group.has(e.to));
  const wraps = spec.edges.map((e, i) => ({ e, i })).filter(({ e }) => e.style !== "feedback" && group.has(e.from) && group.has(e.to) && group.get(e.from) !== group.get(e.to));
  const sameLoops = loops.filter(({ e }) => group.get(e.from) === group.get(e.to));
  const lanesBelow = new Array<number>(nGroups).fill(0);
  for (const { e } of sameLoops) lanesBelow[group.get(e.from)!]!++;
  const wrapLanes = new Array<number>(nGroups).fill(0);
  for (const { e } of [...wraps, ...loops.filter(({ e }) => group.get(e.from) !== group.get(e.to))]) {
    const gs = Math.min(group.get(e.from)!, group.get(e.to)!);
    wrapLanes[gs]!++;
  }
  // Labels on lanes of a row-by-row layout stack across the lanes: each lane then needs the label's height.
  const labelled = [...wraps, ...loops].some(({ e }) => e.label);
  const stackH = raw.direction === "LR" && labelled ? Math.max(0, ...[...wraps, ...loops].map(({ e }) => (e.label ? edgeLabelSize(e.label, cx).h : 0))) + 0.15 : 0;
  const LANE = Math.max(0.95, stackH);
  const STEP = Math.max(0.55, stackH);
  // A label sits on its lane, so the gap must hold the label across the lanes (its width when the groups are columns).
  const laneOff = new Array<number>(nGroups).fill(0.65);
  for (const { e } of [...wraps, ...loops.filter(({ e }) => group.get(e.from) !== group.get(e.to))]) {
    if (!e.label) continue;
    const s = edgeLabelSize(e.label, cx);
    const gs = Math.min(group.get(e.from)!, group.get(e.to)!);
    laneOff[gs] = Math.max(laneOff[gs]!, (raw.direction === "TB" ? s.w : s.h) / 2 + 0.45);
  }
  // The lane of a loop inside one group also carries its label across the lane.
  const loopOff = new Array<number>(nGroups).fill(0.55);
  for (const { e } of sameLoops) {
    if (!e.label) continue;
    const s = edgeLabelSize(e.label, cx);
    const g = group.get(e.from)!;
    loopOff[g] = Math.max(loopOff[g]!, (raw.direction === "TB" ? s.w : s.h) / 2 + 0.45);
  }
  const loopExtra = (g: number) => (lanesBelow[g]! > 0 ? loopOff[g]! - 0.55 : 0);
  const gapAfter = (g: number) => lanesBelow[g]! * LANE + loopExtra(g) + (g < nGroups - 1 ? 2 * laneOff[g]! + Math.max(0, wrapLanes[g]! - 1) * STEP : lanesBelow[g]! ? 0.4 : 0);

  // placement of each group in the frame: a shifted to start at 0, b stacked
  // Stacked panels of whole stages get one width (along the flow); each group's contents are centred in it.
  const stagesIn = Array.from({ length: nGroups }, () => new Set<string | undefined>());
  for (const id of ids) stagesIn[group.get(id)!]!.add(nodeOf.get(id)!.stage);
  const equalise = nGroups > 1 && usedStages.length > 0 && stagesIn.every((s) => s.size === 1 && !s.has(undefined));
  const widthA = Math.max(...ext.map((e) => e.a1 - e.a0));
  const shiftA: number[] = [];
  const shiftB: number[] = [];
  let off = 0;
  for (let g = 0; g < nGroups; g++) {
    shiftA.push(equalise ? (widthA - (ext[g]!.a1 - ext[g]!.a0)) / 2 - ext[g]!.a0 : -ext[g]!.a0);
    shiftB.push(off - ext[g]!.b0);
    off += ext[g]!.b1 - ext[g]!.b0 + gapAfter(g);
  }
  const moveBox = (b: Box, g: number): Box => {
    const fbx = fbox(f, b);
    return sbox(f, { a0: fbx.a0 + shiftA[g]!, a1: fbx.a1 + shiftA[g]!, b0: fbx.b0 + shiftB[g]!, b1: fbx.b1 + shiftB[g]! });
  };
  const movePt = (p: [number, number], g: number): [number, number] => {
    const [a, b] = f.to(p[0], p[1]);
    return f.from(a + shiftA[g]!, b + shiftB[g]!);
  };

  const nodes: LNode[] = spec.nodes.map((node) => ({ node, geom: raw.geoms.get(node.id)!, box: moveBox(raw.boxes.get(node.id)!, group.get(node.id)!) }));
  const nodeBox = new Map(nodes.map((n) => [n.node.id, n.box]));

  // panels
  const descends = (ancestor: string, stage: string | undefined): boolean => {
    for (let hops = 0, cur = stage; cur && hops <= r.stages.length; hops++) {
      const parent = r.stages.find((x) => x.id === cur)?.parent;
      if (parent === ancestor) return true;
      cur = parent;
    }
    return false;
  };
  const panels: LPanel[] = [];
  for (const st of usedStages) {
    const members = nodes.filter((n) => n.node.stage === st.id || descends(st.id, n.node.stage));
    const pill = pillSize(st.title, cx);
    const groups = [...new Set(members.map((n) => group.get(n.node.id)!))].sort();
    groups.forEach((g, k) => {
      let box: Box;
      if (nGroups === 1 && raw.clusters.has(st.id)) box = moveBox(raw.clusters.get(st.id)!, 0);
      else {
        const inG = members.filter((n) => group.get(n.node.id) === g).map((n) => n.box);
        // a label beside an arrow between this stage's own nodes stays inside the panel
        spec.edges.forEach((e, i) => {
          if (!e.label || e.style === "feedback" || group.get(e.from) !== g || group.get(e.to) !== g) return;
          if (nodeOf.get(e.from)?.stage !== st.id || nodeOf.get(e.to)?.stage !== st.id) return;
          const lp = raw.splines.get(i)?.lp;
          if (!lp) return;
          const s = edgeLabelSize(e.label, cx);
          const [x, y] = movePt(lp, g);
          inG.push({ x: x - s.w / 2, y: y - s.h / 2, w: s.w, h: s.h });
        });
        const over = members.some((n) => n.node.badges.length) ? 0.75 : 0;
        box = grow(union(inG), pad, pad + band + over, pad, pad);
        const need = pill.w + 1.4;
        if (box.w < need) box = { ...box, w: need };
        if (equalise) box = sbox(f, { ...fbox(f, box), a0: 0, a1: widthA });
      }
      // a continued panel carries a plain label, as wide as its text
      const label = k === 0 ? undefined : `${stageNo.get(st.id)} · ${st.title} (continued)`;
      const pw = label === undefined ? pill.w : cx.fonts.regular.width(label, SMALL_SIZE) + 0.3;
      const need2 = pw + 1.4;
      if (box.w < need2) box = { ...box, w: need2 };
      panels.push({ stage: st, number: stageNo.get(st.id)!, role: roleOf.get(st.id)!, box, pill: { x: box.x + 0.7, y: box.y + 0.6, w: pw, h: pill.h, numberD: pill.numberD }, heading: k === 0, depth: depthOf(st), ...(st.band ? { band: true } : {}), ...(label === undefined ? {} : { label }) });
    });
  }

  // Phase bands: full-width strips with the title along the left edge, touching their neighbours.
  const bands = panels.filter((p) => p.band);
  if (bands.length) {
    const BAND_W = 2.1;
    const xs = [...nodes.map((n) => n.box.x), ...panels.filter((p) => !p.band).map((p) => p.box.x)];
    const xe = [...nodes.map((n) => n.box.x + n.box.w), ...panels.filter((p) => !p.band).map((p) => p.box.x + p.box.w)];
    const x0 = Math.min(...xs) - 0.6 - BAND_W;
    const x1 = Math.max(...xe) + 0.6;
    const sorted = [...bands].sort((a, b) => a.box.y - b.box.y);
    sorted.forEach((p, i) => {
      const prev = sorted[i - 1];
      const next = sorted[i + 1];
      const top = prev ? (prev.box.y + prev.box.h + p.box.y) / 2 + 0.3 : p.box.y - 0.4;
      const bottom = next ? (p.box.y + p.box.h + next.box.y) / 2 - 0.3 : p.box.y + p.box.h + 0.4;
      p.box = { x: x0, y: top, w: x1 - x0, h: bottom - top };
      p.pill = { x: x0, y: top, w: BAND_W, h: bottom - top, numberD: p.pill.numberD };
    });
  }

  // edges
  const edges: LEdge[] = [];
  const sideLane = new Map<number, number>();
  const pending: { at: number; lane: number; a0: number; a1: number; half: number; gap: number }[] = [];
  const groupBottom = (g: number) => ext[g]!.b1 + shiftB[g]!; // frame b of the group's panel edge
  // Vertical legs of connectors must not run through a node: where one would, the connector goes round by a side channel.
  const allFb = nodes.map((n) => ({ id: n.node.id, b: fbox(f, n.box), g: group.get(n.node.id)! }));
  const clearV = (a: number, b0: number, b1: number, ignore: string[]) => !allFb.some(({ id, b }) => !ignore.includes(id) && a > b.a0 - 0.4 && a < b.a1 + 0.4 && Math.max(b.b0, Math.min(b0, b1)) < Math.min(b.b1, Math.max(b0, b1)));
  const gMin = Math.min(...allFb.map((x) => x.b.a0));
  const gMax = Math.max(...allFb.map((x) => x.b.a1));
  const rankSpan = (of: FBox, g: number): [number, number] => {
    const mates = allFb.filter((x) => x.g === g && x.b.a0 < of.a1 - 0.3 && x.b.a1 > of.a0 + 0.3);
    return [Math.min(of.a0, ...mates.map((x) => x.b.a0)), Math.max(of.a1, ...mates.map((x) => x.b.a1))];
  };
  const edgeLabel = (e: DiagramEdge, centre: [number, number]) => {
    if (!e.label) return undefined;
    const s = edgeLabelSize(e.label, cx);
    return { text: e.label, box: { x: centre[0] - s.w / 2, y: centre[1] - s.h / 2, w: s.w, h: s.h } };
  };
  // Where several connectors meet one side of a node they get separate points along it, not one shared point.
  const sideCount = new Map<string, number>();
  const sideSeen = new Map<string, number>();
  const sideKey = (id: string, side: "lo" | "hi") => `${id}|${side}`;
  const attach = (e: DiagramEdge) => {
    const gs = group.get(e.from);
    const gt = group.get(e.to);
    if (gs === undefined || gt === undefined || (e.style !== "feedback" && gs === gt)) return undefined;
    if (gs === gt) return { from: sideKey(e.from, "hi"), to: sideKey(e.to, "hi") };
    const down = gt > gs;
    return { from: sideKey(e.from, down ? "hi" : "lo"), to: sideKey(e.to, down ? "lo" : "hi") };
  };
  for (const e of spec.edges) {
    const at = nodeBox.has(e.from) && nodeBox.has(e.to) ? attach(e) : undefined;
    if (at) for (const k of [at.from, at.to]) sideCount.set(k, (sideCount.get(k) ?? 0) + 1);
  }
  const spread = (key: string, centre: number, b: FBox): number => {
    const n = sideCount.get(key) ?? 1;
    const i = sideSeen.get(key) ?? 0;
    sideSeen.set(key, i + 1);
    if (n < 2) return centre;
    const step = Math.min(1.4, (b.a1 - b.a0 - 1.2) / (n - 1));
    return centre + (i - (n - 1) / 2) * Math.max(0.5, step);
  };
  spec.edges.forEach((e, i) => {
    if (!nodeBox.has(e.from) || !nodeBox.has(e.to)) return;
    const gs = group.get(e.from)!;
    const gt = group.get(e.to)!;
    const sb = fbox(f, nodeBox.get(e.from)!);
    const tb = fbox(f, nodeBox.get(e.to)!);
    let sa = (sb.a0 + sb.a1) / 2;
    let ta = (tb.a0 + tb.a1) / 2;
    if (e.style !== "feedback" && gs === gt) {
      const sp = raw.splines.get(i);
      if (!sp || sp.pts.length < 2) return;
      const pts = sp.pts.map((p) => movePt(p, gs));
      edges.push({ edge: e, path: cubic(pts), kind: "spline", label: sp.lp ? edgeLabel(e, movePt(sp.lp, gs)) : undefined });
      return;
    }
    if (gs === gt) {
      // feedback loop under the group: out of the source's far side, along a lane, into the target's far side
      const at = attach(e)!;
      sa = spread(at.from, sa, sb);
      ta = spread(at.to, ta, tb);
      const k = sideLane.get(gs) ?? 0;
      sideLane.set(gs, k + 1);
      const lane = groupBottom(gs) + loopOff[gs]! + k * LANE;
      const pts: [number, number][] = [f.from(sa, sb.b1), f.from(sa, lane), f.from(ta, lane), f.from(ta, tb.b1)];
      edges.push({ edge: e, path: rounded(pts, 0.7), kind: "loop", label: edgeLabel(e, f.from((sa + ta) / 2, lane)) });
      if (e.label) {
        const sz = edgeLabelSize(e.label, cx);
        pending.push({ at: edges.length - 1, lane, a0: Math.min(sa, ta), a1: Math.max(sa, ta), half: (raw.direction === "TB" ? sz.h : sz.w) / 2, gap: 1000 + gs });
      }
      return;
    }
    // between rows: down (or up) through the gap between the two groups
    const down = gt > gs;
    const at = attach(e)!;
    sa = spread(at.from, sa, sb);
    ta = spread(at.to, ta, tb);
    const lo = Math.min(gs, gt);
    const k = sideLane.get(-1 - lo) ?? 0;
    sideLane.set(-1 - lo, k + 1);
    const gapTop = groupBottom(lo) + lanesBelow[lo]! * LANE + loopExtra(lo);
    const lane = gapTop + laneOff[lo]! + k * STEP;
    const from = down ? sb.b1 : sb.b0;
    const to = down ? tb.b0 : tb.b1;
    // enter the target beside its stage's heading, not through it
    // and not through the heading, nor onto a badge on the node's top edge
    const tc = nodeBox.get(e.to)!;
    const head = panels.find((p) => p.stage.id === nodeOf.get(e.to)?.stage && tc.x + tc.w / 2 >= p.box.x && tc.x + tc.w / 2 <= p.box.x + p.box.w && tc.y + tc.h / 2 >= p.box.y && tc.y + tc.h / 2 <= p.box.y + p.box.h);
    const blockedNow = (): [number, number][] => {
      const blocked: [number, number][] = [];
      if (head) {
        const hb = fbox(f, head.pill);
        blocked.push([hb.a0 - 0.5, hb.a1 + 0.6]);
      }
      if (raw.direction === "LR" && down) {
        const tn = nodes.find((n) => n.node.id === e.to)!;
        for (const bg of tn.geom.badges) blocked.push([tn.box.x + bg.cx - bg.r - 0.5, tn.box.x + bg.cx + bg.r + 0.5]);
      }
      return blocked;
    };
    const nearestClear = (blocked: [number, number][]): number | undefined => {
      const clear = (a: number) => blocked.every(([lo, hi]) => a < lo || a > hi);
      if (clear(ta)) return ta;
      let best: number | undefined;
      for (let a = tb.a0 + 0.9; a <= tb.a1 - 0.9; a += 0.3) if (clear(a) && (best === undefined || Math.abs(a - ta) < Math.abs(best - ta))) best = a;
      return best;
    };
    let entry = nearestClear(blockedNow());
    // A continued panel with no room beside its plain label gets the short form of it.
    if (entry === undefined && head && !head.heading && head.label) {
      head.label = `${head.number} · ${head.stage.title} (cont.)`;
      head.pill = { ...head.pill, w: cx.fonts.regular.width(head.label, SMALL_SIZE) + 0.3 };
      entry = nearestClear(blockedNow());
      // still no room: the label moves to the panel's far end, away from the arrow's side
      if (entry === undefined && raw.direction === "LR") {
        head.pill = { ...head.pill, x: head.box.x + head.box.w - 0.7 - head.pill.w };
        entry = nearestClear(blockedNow());
      }
    }
    entry ??= ta;
    let pts: [number, number][] = [f.from(sa, from), f.from(sa, lane), f.from(entry, lane), f.from(entry, to)];
    const srcOk = clearV(sa, from, lane, [e.from]);
    const dstOk = clearV(entry, lane, to, [e.to]);
    if (!srcOk || !dstOk) {
      const sMid = (sb.b0 + sb.b1) / 2;
      const tMid = (tb.b0 + tb.b1) / 2;
      const [sr0, sr1] = rankSpan(sb, gs);
      const [tr0, tr1] = rankSpan(tb, gt);
      let head: [number, number][] = [f.from(sa, from), f.from(sa, lane)];
      if (!srcOk) {
        const aS = [sr1 + 0.8, gMax + 0.8, sr0 - 0.8, gMin - 0.8].find((a) => clearV(a, sMid, lane, [e.from])) ?? sr1 + 0.8;
        head = [f.from(aS >= sa ? sb.a1 : sb.a0, sMid), f.from(aS, sMid), f.from(aS, lane)];
      }
      let tail: [number, number][] = [f.from(entry, lane), f.from(entry, to)];
      if (!dstOk) {
        const aD = [tr0 - 0.8, gMin - 0.8, tr1 + 0.8, gMax + 0.8].find((a) => clearV(a, lane, tMid, [e.to])) ?? tr0 - 0.8;
        tail = [f.from(aD, lane), f.from(aD, tMid), f.from(aD <= ta ? tb.a0 : tb.a1, tMid)];
      }
      pts = [...head, ...tail];
    }
    edges.push({ edge: e, path: rounded(pts, 0.7), kind: "wrap", label: edgeLabel(e, f.from((sa + ta) / 2, lane)) });
    if (e.label) {
      const s = edgeLabelSize(e.label, cx);
      pending.push({ at: edges.length - 1, lane, a0: Math.min(sa, entry), a1: Math.max(sa, entry), half: (raw.direction === "TB" ? s.h : s.w) / 2, gap: lo });
    }
  });
  // Labels on lanes of one gap must not sit on top of each other: shortest lanes first, longer ones slide along theirs.
  const placed = new Map<number, { c: number; half: number }[]>();
  for (const p of [...pending].sort((x, y) => x.a1 - x.a0 - (y.a1 - y.a0))) {
    const taken = placed.get(p.gap) ?? [];
    const free = (c: number) => taken.every((t) => Math.abs(t.c - c) >= t.half + p.half + 0.15);
    const mid = (p.a0 + p.a1) / 2;
    const lo = p.a0 + p.half;
    const hi = p.a1 - p.half;
    let c = mid;
    if (!free(c)) {
      const tries = hi > lo ? [0.25, 0.75, 0.1, 0.9, 0].map((t) => lo + (hi - lo) * t) : [];
      c = tries.find(free) ?? mid;
    }
    taken.push({ c, half: p.half });
    placed.set(p.gap, taken);
    const edge = edges[p.at]!;
    if (edge.label) edge.label = edgeLabel(edge.edge, f.from(c, p.lane))!;
  }

  // A heading must not sit where an arrow crosses its panel: slide it along the top until it is clear.
  for (const panel of panels) {
    const clear = (x: number) => {
      const b = { x, y: panel.pill.y, w: panel.pill.w, h: panel.pill.h };
      for (const e of edges) for (const [px, py] of pathPoints(e.path)) if (px > b.x - 0.3 && px < b.x + b.w + 0.3 && py > b.y - 0.3 && py < b.y + b.h + 0.3) return false;
      return true;
    };
    if (clear(panel.pill.x)) continue;
    const last = panel.box.x + panel.box.w - panel.pill.w - 0.7;
    for (let x = panel.pill.x + 0.4; x <= last + 1e-6; x += 0.4) if (clear(x)) {
      panel.pill = { ...panel.pill, x };
      break;
    }
  }

  // bounds, legend, origin
  const all: Box[] = [...nodes.map((n) => grow(n.box, 0.3, 0.8, 0.3, 0.6)), ...panels.map((p) => p.box), ...edges.flatMap((e) => (e.label ? [e.label.box] : []))];
  for (const e of edges) for (const s of e.path) for (let j = 1; j < s.length; j += 2) all.push({ x: s[j] as number, y: s[j + 1] as number, w: 0, h: 0 });
  const content = union(all);
  const margin = 0.5;
  const dx = margin - content.x;
  const dy = margin - content.y;
  const mv = (b: Box) => shift(b, dx, dy);
  const mvSeg = (s: Seg): Seg => s.map((v, k) => (k === 0 ? v : (v as number) + (k % 2 === 1 ? dx : dy))) as Seg;
  const out: Layout = {
    w: content.w + 2 * margin,
    h: content.h + 2 * margin,
    direction: raw.direction,
    rows: nGroups,
    nodes: nodes.map((n) => ({ ...n, box: mv(n.box) })),
    panels: panels.map((p) => ({ ...p, box: mv(p.box), pill: { ...p.pill, ...mv(p.pill) } })),
    edges: edges.map((e) => ({ ...e, path: e.path.map(mvSeg), label: e.label ? { ...e.label, box: mv(e.label.box) } : undefined })),
    legend: [],
    overlaps: [],
    crossings: 0,
  };
  if (o.legend !== false) addLegend(out, spec, cx);
  out.overlaps = findOverlaps(out);
  out.crossings = countCrossings(out);
  return out;
}

const STYLE_TEXT: Record<EdgeStyle, string> = { solid: "Data flow", dashed: "Optional or indirect flow", feedback: "Feedback to an earlier step" };
const BADGE_LEGEND: Record<string, string> = { frozen: "Frozen (not updated)", trainable: "Trainable (updated)", optional: "Optional step", new: "New in this work" };

/** The legend: badges and colours that carry meaning, and the line styles used. Laid out under the diagram. */
export function addLegend(layout: Layout, spec: Pick<DiagramSpec, "nodes" | "edges" | "key" | "arrowKey">, cx: MeasureContext) {
  const items: Omit<LegendItem, "box">[] = [];
  const badges = [...new Set(spec.nodes.flatMap((n) => n.badges))];
  for (const b of badges) items.push({ kind: "badge", badge: b, text: BADGE_LEGEND[b] ?? b });
  const colours = [...new Set(spec.nodes.flatMap((n) => (n.color ? [n.color] : [])))];
  for (const c of colours) items.push({ kind: "color", color: c, text: spec.key.find((k) => k.color === c)?.text ?? c });
  const kinds = EDGE_KINDS.filter((k) => spec.edges.some((e) => e.kind === k));
  for (const k of kinds) items.push({ kind: "arrow", arrow: k, text: spec.arrowKey.find((a) => a.kind === k)?.text ?? EDGE_KIND_TEXT[k] });
  const styles = new Set(spec.edges.map((e) => e.style));
  const used = ([...styles] as EdgeStyle[]).filter((s) => s !== "solid");
  for (const s of used) items.push({ kind: "edge", style: s, text: STYLE_TEXT[s] });
  if (!items.length) return;
  const maxW = Math.max(layout.w - 1, 26);
  const rowH = 1.6;
  let x = 0.5;
  let y = layout.h + 0.2;
  let row = 0;
  const placed: LegendItem[] = [];
  let widest = 0;
  for (const it of items) {
    const w = (it.kind === "edge" || it.kind === "arrow" ? 2.6 : 1.6) + 0.5 + cx.fonts.regular.width(it.text, SMALL_SIZE) + 1.2;
    if (x + w > maxW && x > 0.5) {
      x = 0.5;
      row++;
    }
    placed.push({ ...it, box: { x, y: y + row * rowH, w: w - 1.2, h: rowH } });
    x += w;
    widest = Math.max(widest, x);
  }
  layout.legend = placed;
  layout.h += 0.2 + (row + 1) * rowH + 0.3;
  layout.w = Math.max(layout.w, widest - 1.2 + 0.5);
}

const hit = (a: Box, b: Box, eps = 0.05) => a.x < b.x + b.w - eps && b.x < a.x + a.w - eps && a.y < b.y + b.h - eps && b.y < a.y + a.h - eps;

/** Crossings between arrows that do not share a step, where at least one was routed by our own code. */
function countCrossings(l: Layout): number {
  const pts = l.edges.map((e) => pathPoints(e.path));
  const cross = (p1: [number, number], p2: [number, number], p3: [number, number], p4: [number, number]) => {
    const d = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
  };
  let n = 0;
  for (let i = 0; i < l.edges.length; i++)
    for (let j = i + 1; j < l.edges.length; j++) {
      const a = l.edges[i]!;
      const b = l.edges[j]!;
      if (a.kind === "spline" && b.kind === "spline") continue;
      if (a.edge.from === b.edge.from || a.edge.to === b.edge.to || a.edge.from === b.edge.to || a.edge.to === b.edge.from) continue;
      let hit = false;
      for (let s = 1; s < pts[i]!.length && !hit; s++) for (let t = 1; t < pts[j]!.length && !hit; t++) if (cross(pts[i]![s - 1]!, pts[i]![s]!, pts[j]![t - 1]!, pts[j]![t]!)) hit = true;
      if (hit) n++;
    }
  return n;
}

function findOverlaps(l: Layout): string[] {
  const out: string[] = [];
  for (let i = 0; i < l.nodes.length; i++)
    for (let j = i + 1; j < l.nodes.length; j++) if (hit(l.nodes[i]!.box, l.nodes[j]!.box)) out.push(`${l.nodes[i]!.node.id} and ${l.nodes[j]!.node.id}`);
  const labels = l.edges.flatMap((e) => (e.label ? [{ e, box: e.label.box }] : []));
  // an arrow routed by our own code must not run through a node it does not belong to
  for (const e of l.edges) {
    if (e.kind === "spline") continue;
    for (const n of l.nodes) {
      if (n.node.id === e.edge.from || n.node.id === e.edge.to) continue;
      const inner = { x: n.box.x + 0.2, y: n.box.y + 0.2, w: Math.max(0, n.box.w - 0.4), h: Math.max(0, n.box.h - 0.4) };
      if (pathPoints(e.path).some(([px, py]) => px > inner.x && px < inner.x + inner.w && py > inner.y && py < inner.y + inner.h)) {
        out.push(`the arrow ${e.edge.from} → ${e.edge.to} and ${n.node.id}`);
        break;
      }
    }
  }
  for (const { e, box } of labels) {
    for (const n of l.nodes) if (n.node.id !== e.edge.from && n.node.id !== e.edge.to && hit(box, n.box)) out.push(`the label "${e.label!.text}" and ${n.node.id}`);
    for (const n of l.nodes) if ((n.node.id === e.edge.from || n.node.id === e.edge.to) && hit(box, n.box, 0.3)) out.push(`the label "${e.label!.text}" and ${n.node.id}`);
  }
  for (let i = 0; i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++) if (hit(labels[i]!.box, labels[j]!.box)) out.push(`the labels "${labels[i]!.e.label!.text}" and "${labels[j]!.e.label!.text}"`);
  return out;
}

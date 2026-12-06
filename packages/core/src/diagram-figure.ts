// A multi-panel figure: several diagrams in one grid, lettered (a), (b), (c), drawn at the same scale.
//
// Each panel is laid out on its own by the same code as a single diagram (Graphviz for positions, our code for
// folding and routing). Because every layout is in em, panels placed side by side share one scale by construction.
// The figure then tries one to three columns and the chooser in diagram-export.ts keeps the arrangement whose text is
// largest in the column. Shared row and column headings, a legend for the whole figure, and zoom-in callouts
// (a dashed region on a node with lines out to the panel that shows it in detail) are added here.

import { type DiagramSpec, bodies } from "./diagram.ts";
import { type Dir, type FigureLayout, type FigurePart, type Layout, addLegend, foldLayout, rawLayout } from "./diagram-layout.ts";
import { type Box, fontsOf } from "./diagram-shapes.ts";
import type { DiagramTheme } from "./diagram-themes.ts";

export const PANEL_PAD = 0.9;
export const PANEL_HEAD = 2.0;
const GAP = 1.5;
const GAP_ZOOM = 3.0;
const HEADER = 1.9;

const letterOf = (i: number) => String.fromCharCode(97 + i);

/** The best arrangement of one panel on its own: compact, no overlaps, no crossings, no stage cut in two. */
async function bestLayout(sub: DiagramSpec, theme: DiagramTheme, dir?: string): Promise<Layout> {
  const dirs: Dir[] = sub.direction === "auto" ? ["LR", "TB"] : [sub.direction];
  const rows = sub.wrap === "none" || sub.stages.some((s) => s.parent) ? [1] : typeof sub.wrap === "number" ? [sub.wrap] : [1, 2];
  const all: Layout[] = [];
  for (const d of dirs) {
    const raw = await rawLayout(sub, theme, d, dir);
    for (const r of rows) {
      const l = foldLayout(raw, r, { legend: false });
      if (l.rows === r || r === 1) all.push(l);
    }
  }
  let ok = all;
  const narrow = (f: (l: Layout) => boolean) => {
    if (ok.some(f)) ok = ok.filter(f);
  };
  narrow((l) => l.overlaps.length === 0);
  narrow((l) => l.crossings === 0);
  narrow((l) => l.panels.every((p) => p.heading));
  const score = (l: Layout) => l.w * l.h * (1 + 0.15 * (l.rows - 1)) * (l.direction === "LR" ? 1 : 1.04);
  return [...ok].sort((a, b) => score(a) - score(b))[0]!;
}

/** Lays out every panel once and returns the figure for each number of columns worth trying. */
export async function figureCandidates(spec: DiagramSpec, theme: DiagramTheme, o: { dir?: string } = {}): Promise<Layout[]> {
  const subs = bodies(spec);
  const layouts = await Promise.all(subs.map((s) => bestLayout(s, theme, o.dir)));
  const n = subs.length;
  const want = spec.grid?.cols ?? "auto";
  const cols = want === "auto" ? [...new Set([1, Math.min(2, n), Math.min(3, n)])] : [Math.min(want, n)];
  return cols.map((c) => composeFigure(spec, subs, layouts, c, theme));
}

/** Places the panel layouts in a grid of `cols` columns. */
export function composeFigure(spec: DiagramSpec, subs: DiagramSpec[], layouts: Layout[], cols: number, theme: DiagramTheme): Layout {
  const n = subs.length;
  const rowsN = Math.ceil(n / cols);
  const letters = spec.grid?.letters ?? true;
  const cx = { theme, fonts: fontsOf(theme) };
  const titled = (i: number) => letters || !!spec.panels[i]?.title;
  const head = (i: number) => (titled(i) ? PANEL_HEAD : 0);
  const frameW = layouts.map((l) => l.w + 2 * PANEL_PAD);
  const frameH = layouts.map((l, i) => l.h + 2 * PANEL_PAD + head(i));
  const colW = Array.from({ length: cols }, (_, c) => Math.max(0, ...layouts.map((_, i) => (i % cols === c ? frameW[i]! : 0))));
  const rowH = Array.from({ length: rowsN }, (_, r) => Math.max(0, ...layouts.map((_, i) => (Math.floor(i / cols) === r ? frameH[i]! : 0))));
  const gap = spec.zoom.length ? GAP_ZOOM : GAP;
  const colLabels = spec.colLabels.length > 0;
  const rowLabels = spec.rowLabels.length > 0;
  const left = 0.5 + (rowLabels ? HEADER + 0.4 : 0);
  const top = 0.5 + (colLabels ? HEADER + 0.4 : 0);
  const colX = colW.map((_, c) => left + colW.slice(0, c).reduce((a, b) => a + b + gap, 0));
  const rowY = rowH.map((_, r) => top + rowH.slice(0, r).reduce((a, b) => a + b + gap, 0));

  const parts: FigurePart[] = layouts.map((layout, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const frame: Box = { x: colX[c]!, y: rowY[r]!, w: colW[c]!, h: rowH[r]! };
    const ox = frame.x + PANEL_PAD + (frame.w - frameW[i]!) / 2;
    const oy = frame.y + PANEL_PAD + head(i) + (frame.h - frameH[i]!) / 2;
    return { id: spec.panels[i]!.id, letter: letterOf(i), title: spec.panels[i]!.title, frame, origin: [ox, oy], layout, spec: subs[i]! };
  });

  const headers: FigureLayout["headers"] = [];
  spec.colLabels.slice(0, cols).forEach((text, c) => headers.push({ text, box: { x: colX[c]!, y: 0.5, w: colW[c]!, h: HEADER }, rotate: false }));
  spec.rowLabels.slice(0, rowsN).forEach((text, r) => headers.push({ text, box: { x: 0.5, y: rowY[r]!, w: HEADER, h: rowH[r]! }, rotate: true }));

  const zooms: FigureLayout["zooms"] = [];
  for (const z of spec.zoom) {
    const src = parts.find((p) => p.id === z.panel);
    const dst = parts.find((p) => p.id === z.to);
    const node = src?.layout.nodes.find((x) => x.node.id === z.node);
    if (!src || !dst || !node || src === dst) continue;
    const m = 0.4;
    const rect: Box = { x: src.origin[0] + node.box.x - m, y: src.origin[1] + node.box.y - m, w: node.box.w + 2 * m, h: node.box.h + 2 * m };
    const a = src.frame;
    const b = dst.frame;
    let lines: [number, number, number, number][];
    if (b.x >= a.x + a.w - 0.01) lines = [[rect.x + rect.w, rect.y, b.x, b.y], [rect.x + rect.w, rect.y + rect.h, b.x, b.y + b.h]];
    else if (b.x + b.w <= a.x + 0.01) lines = [[rect.x, rect.y, b.x + b.w, b.y], [rect.x, rect.y + rect.h, b.x + b.w, b.y + b.h]];
    else if (b.y >= a.y + a.h - 0.01) lines = [[rect.x, rect.y + rect.h, b.x, b.y], [rect.x + rect.w, rect.y + rect.h, b.x + b.w, b.y]];
    else lines = [[rect.x, rect.y, b.x, b.y + b.h], [rect.x + rect.w, rect.y, b.x + b.w, b.y + b.h]];
    zooms.push({ rect, lines });
  }

  const w = colX[cols - 1]! + colW[cols - 1]! + 0.5;
  const h = rowY[rowsN - 1]! + rowH[rowsN - 1]! + 0.5;
  const out: Layout = {
    w,
    h,
    direction: "LR",
    rows: 1,
    nodes: [],
    edges: [],
    panels: [],
    legend: [],
    overlaps: parts.flatMap((p) => p.layout.overlaps.map((o) => `(${p.letter}) ${o}`)),
    crossings: parts.reduce((a, p) => a + p.layout.crossings, 0),
    figure: { parts, headers, zooms, letters },
  };
  addLegend(out, { nodes: subs.flatMap((s) => s.nodes), edges: subs.flatMap((s) => s.edges), key: spec.panels.flatMap((p) => p.key), arrowKey: spec.panels.flatMap((p) => p.arrowKey) }, cx);
  return out;
}

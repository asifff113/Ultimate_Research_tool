// Measures the drawing pieces for real data and tensors: text snippets, code, chat, token strips, stacked blocks,
// matrices and masks, cuboids, decision diamonds, joins and "…". Sizes are in em, measured with the theme's font,
// so what is measured is what diagram-pieces-render.ts draws. Every piece is a body (the picture) with the label
// and the few words under it, like a thumbnail.

import type { DiagramNode } from "./diagram.ts";
import { richWidth, richWrap } from "./diagram-rich.ts";
import type { Box, MeasureContext, NodeGeom, TextBlock } from "./diagram-shapes.ts";

export type MatrixCell = 0 | 1 | 2;

export type Piece =
  | { kind: "text"; lines: string[]; size: number; lead: number; pad: number }
  | { kind: "code"; lines: string[]; size: number; lead: number; pad: number; bar: number }
  | { kind: "chat"; size: number; lead: number; turns: { who: "user" | "assistant" | "system"; lines: string[]; box: Box }[] }
  | { kind: "tokens"; size: number; cells: { text: string; box: Box }[] }
  | { kind: "stack"; size: number; blocks: { text: string; box: Box }[]; bracket?: { x: number; y0: number; y1: number; label: string } }
  | { kind: "matrix"; cell: number; cells: MatrixCell[][] }
  | { kind: "cuboid"; front: Box; dx: number; dy: number }
  | { kind: "diamond" }
  | { kind: "join" }
  | { kind: "dots"; vertical: boolean };

export const PIECE_SHAPES = ["text", "code", "chat", "tokens", "stack", "matrix", "cuboid"] as const;
/** Shapes whose size does not depend on a label's box alone (they get their text from their own measuring). */
export const isPieceShape = (s: string) => (PIECE_SHAPES as readonly string[]).includes(s) || s === "diamond" || s === "join" || s === "dots";

export interface PieceInput {
  label: TextBlock;
  sub: TextBlock;
  textW: number;
  textH: number;
}

const GAP_UNDER = 0.55;

/** The matrix a grid draws: 0 empty, 1 filled, 2 highlighted. */
export function matrixCells(grid: NonNullable<DiagramNode["grid"]>): MatrixCell[][] {
  const { rows, cols } = grid;
  if (grid.cells?.length) {
    return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (({ "1": 1, "2": 2 }) as Record<string, MatrixCell>)[grid.cells![r]?.[c] ?? "0"] ?? 0));
  }
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c): MatrixCell => {
      switch (grid.pattern ?? "full") {
        case "causal":
          return c <= r ? 1 : 0;
        case "diagonal":
          return c === r ? 1 : 0;
        case "checker":
          return (r + c) % 2 === 0 ? 1 : 0;
        case "blocks":
          return Math.floor((r * 2) / rows) === Math.floor((c * 2) / cols) ? 1 : 0;
        case "random":
          return rand() < 0.35 ? 1 : 0;
        default:
          return 1;
      }
    }),
  );
}

/** Geometry of a piece, or undefined when the shape is not one. The node's `w` and `h` include the caption underneath. */
export function measurePiece(node: DiagramNode, cx: MeasureContext, t: PieceInput): NodeGeom | undefined {
  const { fonts } = cx;
  const m = cx.theme.metrics;
  const face = fonts.regular;
  const make = (piece: Piece, body: Box, extraW = 0, topPad = 0.3): NodeGeom => {
    const w = Math.max(body.w + extraW + 0.6, t.textW + 1.2);
    const bx = (w - extraW - body.w) / 2;
    const placed: Box = { x: bx, y: topPad, w: body.w, h: body.h };
    const textY = topPad + body.h + (t.textH ? GAP_UNDER : 0);
    return {
      shape: node.shape,
      w,
      h: textY + t.textH + (t.textH ? 0.35 : 0.3),
      body: placed,
      label: t.label,
      sub: t.sub,
      text: { x: w / 2, y: textY, w: t.textW, h: t.textH, anchor: "middle" },
      badges: [],
      piece: shiftPiece(piece, bx, topPad),
    };
  };

  switch (node.shape) {
    case "text": {
      const size = 0.9;
      const lines = richWrap(node.body ?? node.label, 12.5, face, size, 9, fonts.bold);
      const pad = 0.7;
      const w = Math.max(6.4, Math.max(...lines.map((l) => richWidth(l, face, size, fonts.bold))) + 2 * pad);
      return make({ kind: "text", lines, size, lead: 1.38, pad }, { x: 0, y: 0, w, h: lines.length * 1.38 * size + 2 * pad + 0.1 });
    }
    case "code": {
      const size = 0.84;
      const lines = (node.body ?? "").split("\n").slice(0, 12);
      const pad = 0.75;
      const bar = cx.theme.id === "classic" ? 0 : 1.05;
      const w = Math.max(6.4, Math.max(1, ...lines.map((l) => richWidth(l, face, size, fonts.bold))) + 2 * pad);
      return make({ kind: "code", lines, size, lead: 1.4, pad, bar }, { x: 0, y: 0, w, h: bar + lines.length * 1.4 * size + 2 * pad - 0.1 });
    }
    case "chat": {
      const size = 0.86;
      const lead = 1.34;
      const turns = (node.turns?.length ? node.turns : [{ who: "user" as const, text: node.label }]).map((tn) => {
        const lines = richWrap(tn.text, 9.2, face, size, 5, fonts.bold);
        const w = Math.max(...lines.map((l) => richWidth(l, face, size, fonts.bold))) + 1.3;
        return { who: tn.who, lines, box: { x: 0, y: 0, w, h: lines.length * lead * size + 0.95 } };
      });
      const inner = Math.max(...turns.map((x) => x.box.w));
      const W = inner + 2.4;
      let y = 0;
      for (const tn of turns) {
        tn.box.x = tn.who === "user" ? W - tn.box.w : tn.who === "system" ? (W - tn.box.w) / 2 : 0;
        tn.box.y = y;
        y += tn.box.h + 0.55;
      }
      return make({ kind: "chat", size, lead, turns }, { x: 0, y: 0, w: W, h: y - 0.55 });
    }
    case "tokens": {
      const size = 0.86;
      const items = node.items?.length ? node.items : node.label.split(/\s+/);
      const H = 1.75;
      const gap = 0.22;
      const maxRow = 16;
      const cells: { text: string; box: Box }[] = [];
      let x = 0;
      let y = 0;
      let width = 0;
      for (const it of items) {
        const w = Math.max(1.8, richWidth(it, face, size, fonts.bold) + 1.0);
        if (x > 0 && x + w > maxRow) {
          x = 0;
          y += H + gap;
        }
        cells.push({ text: it, box: { x, y, w, h: H } });
        x += w + gap;
        width = Math.max(width, x - gap);
      }
      return make({ kind: "tokens", size, cells }, { x: 0, y: 0, w: width, h: y + H });
    }
    case "stack": {
      const size = 0.9;
      const items = node.items?.length ? node.items : [node.label];
      const H = 1.85;
      const gap = 0.3;
      const w = Math.max(6.4, ...items.map((s) => richWidth(s, face, size, fonts.bold) + 1.8));
      const blocks = items.map((text, i) => ({ text, box: { x: 0, y: i * (H + gap), w, h: H } }));
      const h = items.length * (H + gap) - gap;
      const labelW = node.repeat ? richWidth(node.repeat, fonts.bold, 1) : 0;
      const bracket = node.repeat ? { x: w + 0.35, y0: -0.1, y1: h + 0.1, label: node.repeat } : undefined;
      return make({ kind: "stack", size, blocks, ...(bracket ? { bracket } : {}) }, { x: 0, y: 0, w, h }, bracket ? 0.35 + 0.5 + labelW + 0.2 : 0);
    }
    case "matrix": {
      const grid = node.grid ?? { rows: 4, cols: 4, pattern: "causal" as const };
      const cell = Math.min(1.1, 8.4 / Math.max(grid.rows, grid.cols));
      return make({ kind: "matrix", cell, cells: matrixCells(grid) }, { x: 0, y: 0, w: grid.cols * cell, h: grid.rows * cell });
    }
    case "cuboid": {
      const fw = 5;
      const fh = 3.1;
      const dx = 1.6;
      const dy = 1.2;
      return make({ kind: "cuboid", front: { x: 0, y: dy, w: fw, h: fh }, dx, dy }, { x: 0, y: 0, w: fw + dx, h: fh + dy });
    }
    case "diamond": {
      const w = Math.max(t.textW + 4.6, 7);
      const h = Math.max(t.textH + 2.6, w * 0.52);
      return { shape: "diamond", w, h, body: { x: 0, y: 0, w, h }, label: t.label, sub: t.sub, text: { x: w / 2, y: (h - t.textH) / 2, w: t.textW, h: t.textH, anchor: "middle" }, badges: [], piece: { kind: "diamond" } };
    }
    case "join": {
      const d = Math.max(2.4, t.textW + 1.3);
      return { shape: "join", w: d, h: d, body: { x: 0, y: 0, w: d, h: d }, label: t.label, sub: { ...t.sub, lines: [] }, text: { x: d / 2, y: (d - t.label.lines.length * t.label.lead) / 2, w: t.textW, h: t.label.lines.length * t.label.lead, anchor: "middle" }, badges: [], piece: { kind: "join" } };
    }
    case "dots": {
      const vertical = cx.direction !== "TB";
      const w = vertical ? 1.5 : 3.4;
      const h = vertical ? 3.4 : 1.5;
      return { shape: "dots", w, h, body: { x: 0, y: 0, w, h }, label: { ...t.label, lines: [] }, sub: { ...t.sub, lines: [] }, text: { x: w / 2, y: h / 2, w: 0, h: 0, anchor: "middle" }, badges: [], piece: { kind: "dots", vertical } };
    }
    default:
      void m;
      return undefined;
  }
}

/** Moves a piece's inner boxes by (dx, dy): they are measured from the body's corner, drawn from the node's. */
function shiftPiece(p: Piece, dx: number, dy: number): Piece {
  const mv = (b: Box): Box => ({ ...b, x: b.x + dx, y: b.y + dy });
  switch (p.kind) {
    case "chat":
      return { ...p, turns: p.turns.map((t) => ({ ...t, box: mv(t.box) })) };
    case "tokens":
      return { ...p, cells: p.cells.map((c) => ({ ...c, box: mv(c.box) })) };
    case "stack":
      return { ...p, blocks: p.blocks.map((b) => ({ ...b, box: mv(b.box) })), ...(p.bracket ? { bracket: { ...p.bracket, x: p.bracket.x + dx, y0: p.bracket.y0 + dy, y1: p.bracket.y1 + dy } } : {}) };
    case "cuboid":
      return { ...p, front: mv(p.front) };
    default:
      return p;
  }
}

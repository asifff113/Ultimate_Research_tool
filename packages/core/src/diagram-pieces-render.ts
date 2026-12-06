// Draws the pieces measured in diagram-pieces.ts, in every theme: plain SVG shapes and text, nothing flattened.
// Colour comes from the theme's roles (a word marked {{like this|rose}} is that role's accent or highlight);
// the black-and-white theme uses ink, greys and bold instead.

import { el, n } from "./svg.ts";
import type { Canvas } from "./diagram-render.ts";
import type { LNode } from "./diagram-layout.ts";
import type { Box } from "./diagram-shapes.ts";
import type { RoleColor } from "./diagram-themes.ts";
import { parseRich } from "./diagram-rich.ts";

export interface PieceCtx {
  cv: Canvas;
  ln: LNode;
  /** The node's colour role (its own, its stage's, or grey). */
  role: RoleColor;
  fill: string;
  stroke: string;
  sw: number;
  shadow?: string;
  /** The label and the few words under the piece. */
  caption: () => string;
}

const firstRole = (s: string) => parseRich(s).find((r) => r.role)?.role;

/** Draws the node's piece (its body) and its caption. Returns undefined for a shape that is not a piece. */
export function drawPiece(c: PieceCtx): string[] | undefined {
  const { cv, ln } = c;
  const g = ln.geom;
  const p = g.piece;
  if (!p) return undefined;
  const t = cv.t;
  const u = cv.u;
  const classic = t.id === "classic";
  const { x: ox, y: oy } = ln.box;
  const b: Box = { x: ox + g.body.x, y: oy + g.body.y, w: g.body.w, h: g.body.h };
  const at = (box: Box): Box => ({ x: ox + box.x, y: oy + box.y, w: box.w, h: box.h });
  const parts: string[] = [];
  const radius = t.node.radius ? Math.max(0.35, t.node.radius * 0.7) : 0;
  const card = (box: Box, a: { fill?: string; stroke?: string; dash?: string; r?: number; shadow?: boolean } = {}) => cv.shape("rrect", box, a.r ?? radius, { fill: a.fill ?? t.node.fill, stroke: a.stroke ?? c.stroke, sw: c.sw, dash: a.dash, filter: a.shadow === false ? undefined : c.shadow });

  switch (p.kind) {
    case "text": {
      parts.push(card(b));
      p.lines.forEach((l, i) => parts.push(cv.text(b.x + p.pad, b.y + p.pad + 0.05 + (i + 0.5) * p.lead * p.size, l, { size: p.size, fill: t.ink, mark: true })));
      break;
    }
    case "code": {
      const bg = classic ? "#FFFFFF" : "#F6F7FA";
      parts.push(card(b, { fill: bg }));
      if (p.bar) {
        parts.push(cv.shape("rrect", { x: b.x + 0.02, y: b.y + 0.02, w: b.w - 0.04, h: p.bar }, radius, { fill: c.role.disc }));
        parts.push(el("rect", { x: (b.x + 0.02) * u, y: (b.y + p.bar * 0.5) * u, width: (b.w - 0.04) * u, height: p.bar * 0.5 * u, fill: c.role.disc }));
        [0, 1, 2].forEach((i) => parts.push(el("circle", { cx: (b.x + 0.7 + i * 0.7) * u, cy: (b.y + p.bar / 2 + 0.02) * u, r: 0.21 * u, fill: i === 0 ? "#E5736B" : i === 1 ? "#E9C25B" : "#7BC47F" })));
      }
      p.lines.forEach((l, i) => parts.push(cv.text(b.x + p.pad, b.y + p.bar + p.pad * 0.9 + (i + 0.5) * p.lead * p.size, l, { size: p.size, fill: t.ink })));
      break;
    }
    case "chat": {
      for (const tn of p.turns) {
        const bx = at(tn.box);
        const user = tn.who === "user";
        const sys = tn.who === "system";
        const fill = user ? c.role.disc : sys ? (classic ? "#EDEDED" : "#EEF0F4") : t.node.fill;
        parts.push(card(bx, { fill, r: 0.7, stroke: user && !classic ? c.role.accent : c.stroke }));
        if (!sys) {
          const tx = user ? bx.x + bx.w - 1.5 : bx.x + 0.5;
          const ty = bx.y + bx.h;
          const tail: [number, number][] = user ? [[tx, ty - 0.02], [tx + 0.5, ty + 0.62], [tx + 1.05, ty - 0.02]] : [[tx, ty - 0.02], [tx + 0.1, ty + 0.62], [tx + 0.95, ty - 0.02]];
          parts.push(el("polygon", { points: tail.map(([x, y]) => `${n(x * u)},${n(y * u)}`).join(" "), fill, stroke: user && !classic ? c.role.accent : c.stroke, "stroke-width": c.sw * u, "stroke-linejoin": "round" }));
          parts.push(el("line", { x1: (tail[0]![0] + 0.04) * u, y1: ty * u, x2: (tail[2]![0] - 0.04) * u, y2: ty * u, stroke: fill, "stroke-width": (c.sw + 0.06) * u }));
        }
        tn.lines.forEach((l, i) => parts.push(cv.text(bx.x + 0.65, bx.y + 0.5 + (i + 0.5) * p.lead * p.size, l, { size: p.size, fill: t.ink, mark: true })));
      }
      break;
    }
    case "tokens": {
      for (const cell of p.cells) {
        const bx = at(cell.box);
        const role = firstRole(cell.text);
        const rc = role && role in t.roles ? t.roles[role as keyof typeof t.roles] : undefined;
        parts.push(card(bx, { fill: rc ? cv.markFill(rc) : t.node.fill, stroke: rc && !classic ? rc.accent : c.stroke, r: Math.min(radius, 0.4), shadow: false }));
        parts.push(cv.text(bx.x + bx.w / 2, bx.y + bx.h / 2, cell.text, { size: p.size, anchor: "middle", fill: t.ink }));
      }
      break;
    }
    case "stack": {
      p.blocks.forEach((blk, i) => {
        const bx = at(blk.box);
        const role = firstRole(blk.text);
        const rc = role && role in t.roles ? t.roles[role as keyof typeof t.roles] : undefined;
        const fill = rc ? cv.markFill(rc) : i % 2 === 0 ? c.role.tint : t.node.fill;
        parts.push(card(bx, { fill: classic ? "#FFFFFF" : fill, stroke: rc && !classic ? rc.accent : c.stroke, r: Math.min(radius, 0.45), shadow: false }));
        parts.push(cv.text(bx.x + bx.w / 2, bx.y + bx.h / 2, blk.text.replace(/\{\{([^|}]*)(\|[a-z]+)?\}\}/g, "$1"), { size: p.size, anchor: "middle", fill: t.ink, bold: t.node.labelBold }));
      });
      if (p.bracket) {
        const br = p.bracket;
        const x = ox + br.x;
        const y0 = oy + br.y0;
        const y1 = oy + br.y1;
        parts.push(cv.path([["M", x - 0.3, y0], ["L", x, y0], ["L", x, y1], ["L", x - 0.3, y1]], { stroke: t.ink, sw: 0.09 }));
        parts.push(cv.text(x + 0.35, (y0 + y1) / 2, br.label, { size: 1, bold: true, fill: t.ink }));
      }
      break;
    }
    case "matrix": {
      const rows = p.cells.length;
      const cols = p.cells[0]?.length ?? 0;
      const cs = p.cell;
      const filled = classic ? "#000000" : c.role.accent;
      const hi = classic ? "#7A7A7A" : t.roles.orange.accent;
      parts.push(cv.shape("rrect", { x: b.x - 0.12, y: b.y - 0.12, w: cols * cs + 0.24, h: rows * cs + 0.24 }, 0.15, { fill: t.node.fill, stroke: c.stroke, sw: c.sw }));
      for (let r = 0; r < rows; r++)
        for (let k = 0; k < cols; k++) {
          const v = p.cells[r]![k]!;
          const gap = Math.min(0.1, cs * 0.12);
          parts.push(el("rect", { x: (b.x + k * cs + gap / 2) * u, y: (b.y + r * cs + gap / 2) * u, width: (cs - gap) * u, height: (cs - gap) * u, rx: 0.08 * u, fill: v === 0 ? (classic ? "#FFFFFF" : c.role.tint) : v === 1 ? filled : hi, stroke: v === 0 ? (classic ? "#9A9A9A" : c.role.line) : undefined, "stroke-width": v === 0 ? 0.03 * u : undefined }));
        }
      break;
    }
    case "cuboid": {
      const f = at(p.front);
      const dx = p.dx;
      const dy = p.dy;
      const poly = (pts: [number, number][], fill: string) => el("polygon", { points: pts.map(([x, y]) => `${n(x * u)},${n(y * u)}`).join(" "), fill, stroke: c.stroke === t.node.stroke && !classic ? c.role.accent : c.stroke, "stroke-width": c.sw * u, "stroke-linejoin": "round", filter: undefined });
      parts.push(poly([[f.x, f.y], [f.x + dx, f.y - dy], [f.x + f.w + dx, f.y - dy], [f.x + f.w, f.y]], classic ? "#F0F0F0" : c.role.disc));
      parts.push(poly([[f.x + f.w, f.y], [f.x + f.w + dx, f.y - dy], [f.x + f.w + dx, f.y + f.h - dy], [f.x + f.w, f.y + f.h]], classic ? "#CFCFCF" : c.role.line));
      parts.push(cv.shape("rrect", f, 0, { fill: classic ? "#FFFFFF" : c.role.tint === "#FFFFFF" ? "#F7F9FC" : c.role.tint, stroke: c.stroke === t.node.stroke && !classic ? c.role.accent : c.stroke, sw: c.sw }));
      break;
    }
    case "diamond": {
      const pts: [number, number][] = [[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]];
      parts.push(el("polygon", { points: pts.map(([x, y]) => `${n(x * u)},${n(y * u)}`).join(" "), fill: c.fill, stroke: c.stroke, "stroke-width": c.sw * u, "stroke-linejoin": "round", filter: c.shadow }));
      parts.push(c.caption());
      return parts;
    }
    case "join": {
      parts.push(cv.shape("ellipse", b, 0, { fill: c.fill, stroke: c.stroke, sw: c.sw * 1.2, filter: c.shadow }));
      parts.push(c.caption());
      return parts;
    }
    case "dots": {
      const r = 0.24;
      for (let i = -1; i <= 1; i++) parts.push(el("circle", { cx: (p.vertical ? b.x + b.w / 2 : b.x + b.w / 2 + i * 0.95) * u, cy: (p.vertical ? b.y + b.h / 2 + i * 0.95 : b.y + b.h / 2) * u, r: r * u, fill: t.ink }));
      return parts;
    }
  }
  parts.push(c.caption());
  return parts;
}

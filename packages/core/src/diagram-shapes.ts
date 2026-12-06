// Node geometry: how big each shape is and where its icon, text and badges sit, in em, measured with the bundled
// font of the theme. The layout uses `w` and `h`; the renderer uses everything else, so what was measured is what is drawn.

import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import type { DiagramNode, DiagramShape, Badge } from "./diagram.ts";
import { type FontFace, loadFace } from "./diagram-font.ts";
import { hasIcon, matchIcon } from "./diagram-icons.ts";
import type { DiagramTheme } from "./diagram-themes.ts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextBlock {
  lines: string[];
  size: number;
  bold: boolean;
  /** Distance between baselines, in em of this block's own size. */
  lead: number;
}

export interface BadgeChip {
  kind: Badge;
  cx: number;
  cy: number;
  r: number;
}

export interface NodeGeom {
  shape: DiagramShape;
  w: number;
  h: number;
  /** The shape's main body inside the node's box: a card, a page, a cylinder, a bubble, a picture frame. */
  body: Box;
  label: TextBlock;
  sub: TextBlock;
  /** Where the text block sits: its box and how it is aligned. */
  text: Box & { anchor: "start" | "middle" };
  /** The icon, when the theme draws one and the node has one: centre and outer diameter. */
  icon?: { id: string; cx: number; cy: number; d: number };
  /** Thumbnail picture area and where to read it from. */
  image?: { box: Box; href?: string; missing: boolean };
  badges: BadgeChip[];
}

export const LABEL_SIZE = 1;
export const SUB_SIZE = 0.82;
export const SMALL_SIZE = 0.8;
export const PILL_SIZE = 0.95;

export interface Fonts {
  regular: FontFace;
  bold: FontFace;
}
export const fontsOf = (t: DiagramTheme): Fonts => ({ regular: loadFace(t.measure[0]), bold: loadFace(t.measure[1]) });

/** Greedy line breaking by measured width; a word wider than the limit stays whole and widens the block. */
export function wrap(text: string, maxW: number, face: FontFace, size: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || face.width(next, size) <= maxW) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    keep[maxLines - 1] = `${keep[maxLines - 1]} ${lines.slice(maxLines).join(" ")}`;
    return keep;
  }
  return lines;
}

const widest = (lines: string[], face: FontFace, size: number) => lines.reduce((m, l) => Math.max(m, face.width(l, size)), 0);

/** The icon a node shows in this theme: the id itself or the nearest by keyword. Undefined when the theme has none. */
export function nodeIconId(node: DiagramNode, theme: DiagramTheme): string | undefined {
  if (theme.icon.style === "none" || !node.icon || node.shape === "box" || node.shape === "thumbnail" || node.shape === "circle") return undefined;
  if (hasIcon(node.icon)) return node.icon;
  return matchIcon(node.icon)?.id;
}

export const discDiameter = (t: DiagramTheme) => (t.icon.style === "outline" ? t.icon.size * 1.45 : t.icon.size);
export const artSize = (t: DiagramTheme) => (t.icon.style === "outline" ? t.icon.size : t.icon.size * 0.66);

const BADGE_R = 0.72;

/** Reads the picture size from the file header, to keep its proportions. */
export function imageInfo(dir: string | undefined, file: string | undefined): { aspect: number; href?: string; missing: boolean } {
  if (!file || !dir) return { aspect: 4 / 3, missing: true };
  const path = resolve(dir, file);
  if (!existsSync(path)) return { aspect: 4 / 3, missing: true };
  const buf = readFileSync(path);
  const ext = extname(path).toLowerCase();
  let aspect = 4 / 3;
  let mime = "image/png";
  try {
    if (ext === ".png") {
      aspect = buf.readUInt32BE(16) / buf.readUInt32BE(20);
    } else if (ext === ".jpg" || ext === ".jpeg") {
      mime = "image/jpeg";
      for (let i = 2; i < buf.length - 9; ) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1]!;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          aspect = buf.readUInt16BE(i + 7) / buf.readUInt16BE(i + 5);
          break;
        }
        i += 2 + buf.readUInt16BE(i + 2);
      }
    } else if (ext === ".svg") {
      mime = "image/svg+xml";
      const text = buf.toString("utf8", 0, 2000);
      const vb = /viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(text);
      const w = /<svg[^>]*\swidth="([\d.]+)/.exec(text);
      const h = /<svg[^>]*\sheight="([\d.]+)/.exec(text);
      aspect = vb ? Number(vb[1]) / Number(vb[2]) : w && h ? Number(w[1]) / Number(h[1]) : 4 / 3;
    } else return { aspect, missing: true };
  } catch {
    // a damaged header: keep 4:3
  }
  if (!(aspect > 0.2 && aspect < 5)) aspect = 4 / 3;
  return { aspect, href: `data:${mime};base64,${buf.toString("base64")}`, missing: false };
}

export interface MeasureContext {
  theme: DiagramTheme;
  fonts: Fonts;
  /** The project folder, for thumbnails. */
  dir?: string;
  /** Cards, boxes, models and databases are made as wide (top-down flows) or as tall (left-to-right) as the largest of them. */
  minW?: number;
  minBodyH?: number;
}

/** Shapes whose sizes are made equal. */
export const UNIFORM_SHAPES: DiagramShape[] = ["card", "box", "model", "database"];

/** Sizes and inner positions of one node. */
export function measureNode(node: DiagramNode, cx: MeasureContext): NodeGeom {
  const { theme: t, fonts } = cx;
  const m = t.metrics;
  const labelFace = t.node.labelBold ? fonts.bold : fonts.regular;
  const maxText = m.maxTextW;
  const shape = node.shape;
  const iconId = nodeIconId(node, t);
  const d = discDiameter(t);
  const quote = shape === "bubble";
  const labelLines = wrap(node.label, quote ? maxText * 1.25 : maxText, quote ? fonts.regular : labelFace, LABEL_SIZE, quote ? 4 : 2);
  const subLines = node.sub ? wrap(node.sub, maxText, fonts.regular, SUB_SIZE, 2) : [];
  const label: TextBlock = { lines: labelLines, size: LABEL_SIZE, bold: t.node.labelBold && !quote, lead: 1.2 };
  const sub: TextBlock = { lines: subLines, size: SUB_SIZE, bold: false, lead: 1.18 };
  const textW = Math.max(widest(labelLines, quote ? fonts.regular : labelFace, LABEL_SIZE), widest(subLines, fonts.regular, SUB_SIZE));
  const textH = labelLines.length * label.lead * LABEL_SIZE + (subLines.length ? 0.18 + subLines.length * sub.lead * SUB_SIZE : 0);

  let geom: NodeGeom;
  switch (shape) {
    case "pages": {
      const pw = 4.5;
      const ph = 5.6;
      const w = Math.max(pw + 2.2, textW + 1.0, m.minW);
      const top = 0.7;
      const h = top + ph + 0.9 + textH + 0.2;
      geom = {
        shape,
        w,
        h,
        body: { x: (w - pw) / 2, y: top, w: pw, h: ph },
        label,
        sub,
        text: { x: w / 2, y: top + ph + 0.9, w: textW, h: textH, anchor: "middle" },
        icon: iconId ? { id: iconId, cx: (w + pw) / 2 - 0.1, cy: top + 0.2, d: d * 0.9 } : undefined,
        badges: [],
      };
      break;
    }
    case "thumbnail": {
      const info = imageInfo(cx.dir, node.image);
      const iw = 6.6;
      const ih = Math.max(3.4, Math.min(7.6, iw / info.aspect));
      const pad = 0.28;
      const w = Math.max(iw + 2 * pad + 0.6, textW + 1.2);
      const h = ih + 2 * pad + 0.8 + textH + 0.5;
      geom = {
        shape,
        w,
        h,
        body: { x: (w - iw) / 2 - pad, y: 0, w: iw + 2 * pad, h: ih + 2 * pad },
        label,
        sub,
        text: { x: w / 2, y: ih + 2 * pad + 0.8, w: textW, h: textH, anchor: "middle" },
        image: { box: { x: (w - iw) / 2, y: pad, w: iw, h: ih }, href: info.href, missing: info.missing },
        badges: [],
      };
      break;
    }
    case "box": {
      const w = Math.max(textW + 2 * m.padX, m.minW, cx.minW ?? 0);
      const h = Math.max(textH + 2 * m.padY + 0.2, cx.minBodyH ?? 0);
      geom = { shape, w, h, body: { x: 0, y: 0, w, h }, label, sub, text: { x: w / 2, y: (h - textH) / 2, w: textW, h: textH, anchor: "middle" }, badges: [] };
      break;
    }
    case "circle": {
      const wRaw = textW + 2.2;
      const hRaw = textH + 1.6;
      const w = Math.max(wRaw, hRaw * 1.0, 4.2);
      const h = Math.max(hRaw, w * 0.62);
      geom = { shape, w, h, body: { x: 0, y: 0, w, h }, label, sub, text: { x: w / 2, y: (h - textH) / 2, w: textW, h: textH, anchor: "middle" }, badges: [] };
      break;
    }
    default: {
      // card, database, model, bubble: icon left (when drawn), text right
      const hasIcon = !!iconId;
      const iconW = hasIcon ? d + m.gap : 0;
      const w = Math.max(2 * m.padX + iconW + textW, m.minW, UNIFORM_SHAPES.includes(shape) ? (cx.minW ?? 0) : 0);
      const start = m.padX + (w - 2 * m.padX - iconW - textW) / 2;
      const bodyH = Math.max(Math.max(textH, hasIcon ? d : 0) + 2 * m.padY, UNIFORM_SHAPES.includes(shape) ? (cx.minBodyH ?? 0) : 0);
      const top = 0;
      const h = shape === "database" ? bodyH + 1.1 : shape === "bubble" ? bodyH + 0.9 : bodyH + top;
      const centreY = shape === "database" ? (h + 0.55) / 2 : top + bodyH / 2;
      const body: Box = shape === "database" ? { x: 0, y: 0, w, h } : shape === "bubble" ? { x: 0, y: 0, w, h: bodyH } : { x: 0, y: top, w, h: bodyH };
      geom = {
        shape,
        w,
        h,
        body,
        label,
        sub,
        text: { x: start + iconW, y: centreY - textH / 2, w: textW, h: textH, anchor: "start" },
        icon: hasIcon ? { id: iconId!, cx: start + d / 2, cy: centreY, d } : undefined,
        badges: [],
      };
    }
  }
  // Badges sit on the top edge, from the right corner inwards.
  const kinds = node.badges;
  geom.badges = kinds.map((kind, i) => ({ kind, cx: geom.w - 0.55 - BADGE_R - i * (2 * BADGE_R + 0.2), cy: shape === "pages" ? 0.7 : shape === "thumbnail" ? 0.15 : 0, r: BADGE_R }));
  return geom;
}

/** Width of a stage heading pill: numbered circle, title, padding. */
export function pillSize(title: string, cx: MeasureContext): { w: number; h: number; numberD: number } {
  const t = cx.theme;
  const numberD = 1.35;
  const w = (t.panel.pill === "pill" ? 0.3 + numberD + 0.5 : 0.1 + numberD + 0.5) + cx.fonts.bold.width(title, PILL_SIZE) + 0.9;
  return { w, h: 1.85, numberD };
}

export const edgeLabelSize = (text: string, cx: MeasureContext): { w: number; h: number } => ({ w: cx.fonts.regular.width(text, SMALL_SIZE) + 1.1, h: 1.35 });

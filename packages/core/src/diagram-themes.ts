// Themes as data. A theme is a complete look: fonts, colours, line weights, how a node, a panel and an arrow are
// drawn, and which icon style it uses. The layout does not depend on the theme except through the sizes in `metrics`,
// so every theme styles the same graph. All lengths are in em (one em is the label's font size).

import { COLOR_ROLES, DIAGRAM_THEMES, type ColorRole, type DiagramThemeId } from "./diagram.ts";
import { hexToRgb, luminance } from "./svg.ts";

export interface RoleColor {
  /** Panel fill. */
  tint: string;
  /** Panel outline and the rim of things in this colour. */
  line: string;
  /** Strong colour: stage numbers, icon strokes, badges. */
  accent: string;
  /** Background disc of a sticker. */
  disc: string;
}

export type IconStyle = "none" | "outline" | "sticker" | "3d";

export interface DiagramTheme {
  id: DiagramThemeId;
  label: string;
  blurb: string;
  /** font-family value written into the SVG. The first name is the bundled face the PNG uses. */
  fontCss: string;
  /** Bundled files (packages/core/fonts) handed to resvg, and the family it falls back to. */
  fontFiles: string[];
  pngFamily: string;
  /** Files used to measure text: [regular, bold]. */
  measure: [string, string];
  bg: string;
  ink: string;
  subInk: string;
  /** Arrow and connector colour. */
  line: string;
  roles: Record<ColorRole, RoleColor>;
  node: { fill: string; stroke: string; strokeW: number; radius: number; shadow: boolean; labelBold: boolean };
  icon: { style: IconStyle; /** outer diameter of a sticker, or the size of an outline icon */ size: number; rim: string };
  panel: { radius: number; fill: boolean; strokeW: number; dash?: string; pill: "pill" | "plain" };
  edge: { width: number; routing: "curved" | "straight"; arrow: "filled" | "open"; labelPill: boolean };
  /** Hand-drawn look: 0 off, else the size of the wobble in em. */
  rough: number;
  /** Spacing and sizes the layout reserves (em). */
  metrics: { padX: number; padY: number; gap: number; nodeSep: number; rankSep: number; panelPad: number; maxTextW: number; minW: number };
}

const grey = (tint: string, line: string, accent: string, disc = tint): RoleColor => ({ tint, line, accent, disc });

const CLASSIC_ROLES: Record<ColorRole, RoleColor> = {
  blue: grey("#FFFFFF", "#000000", "#FFFFFF"),
  green: grey("#E0E0E0", "#000000", "#E0E0E0"),
  orange: grey("#C6C6C6", "#000000", "#C6C6C6"),
  purple: grey("#A8A8A8", "#000000", "#A8A8A8"),
  rose: grey("#8C8C8C", "#000000", "#8C8C8C"),
  teal: grey("#EFEFEF", "#000000", "#EFEFEF"),
  grey: grey("#FFFFFF", "#000000", "#FFFFFF"),
};

const CLEAN_ROLES: Record<ColorRole, RoleColor> = {
  blue: { tint: "#F2F6FD", line: "#CBD8EE", accent: "#2563EB", disc: "#E4ECFB" },
  green: { tint: "#F1F9F5", line: "#C5E2D2", accent: "#15803D", disc: "#E0F2E8" },
  orange: { tint: "#FEF6EE", line: "#F1D9BE", accent: "#C2410C", disc: "#FBE8D5" },
  purple: { tint: "#F6F3FD", line: "#DACEF2", accent: "#6D28D9", disc: "#EAE2FA" },
  rose: { tint: "#FEF2F5", line: "#F3CBD6", accent: "#BE185D", disc: "#FADDE5" },
  teal: { tint: "#F0F9FA", line: "#BFE0E4", accent: "#0F766E", disc: "#DAF0F2" },
  grey: { tint: "#F5F6F8", line: "#D5D9E0", accent: "#475569", disc: "#E7EAEE" },
};

const ILLUSTRATED_ROLES: Record<ColorRole, RoleColor> = {
  blue: { tint: "#EEF4FF", line: "#C9DAFB", accent: "#3B6FE0", disc: "#DCE7FF" },
  green: { tint: "#EFFAF4", line: "#BFE8D3", accent: "#1E9E6A", disc: "#D3F2E2" },
  orange: { tint: "#FFF5EA", line: "#F6D6B2", accent: "#E07B22", disc: "#FFE6C9" },
  purple: { tint: "#F4F0FF", line: "#DACDF8", accent: "#7A5AD6", disc: "#E6DCFF" },
  rose: { tint: "#FFF0F4", line: "#F7C9D6", accent: "#D6456F", disc: "#FFDDE7" },
  teal: { tint: "#ECFAFB", line: "#B8E6EA", accent: "#178C97", disc: "#CDEFF2" },
  grey: { tint: "#F3F4F7", line: "#D5DBE7", accent: "#5E6B85", disc: "#E3E7EF" },
};

const SKETCH_ROLES: Record<ColorRole, RoleColor> = {
  blue: { tint: "#DDEBFA", line: "#2B2B2B", accent: "#1F5FA8", disc: "#BFD8F2" },
  green: { tint: "#DEF2D9", line: "#2B2B2B", accent: "#2E7D32", disc: "#C4E6BB" },
  orange: { tint: "#FCE5CB", line: "#2B2B2B", accent: "#C25E00", disc: "#F8D2A8" },
  purple: { tint: "#E9DEF6", line: "#2B2B2B", accent: "#6A3FA0", disc: "#D8C5EE" },
  rose: { tint: "#F9DAE2", line: "#2B2B2B", accent: "#B0306A", disc: "#F2BFCD" },
  teal: { tint: "#D6EFEF", line: "#2B2B2B", accent: "#1C7C80", disc: "#B8E2E2" },
  grey: { tint: "#E9E9E9", line: "#2B2B2B", accent: "#444444", disc: "#D6D6D6" },
};

const INTER = { fontCss: "Inter, 'Segoe UI', Helvetica, Arial, sans-serif", fontFiles: ["Inter-Regular.ttf", "Inter-Bold.ttf"], pngFamily: "Inter", measure: ["Inter-Regular.ttf", "Inter-Bold.ttf"] as [string, string] };

export const THEMES: Record<DiagramThemeId, DiagramTheme> = {
  classic: {
    id: "classic",
    label: "Classic",
    blurb: "Plain boxes, black lines, a serif face. Greyscale-safe; the look of an IEEE or ACM method figure.",
    fontCss: "'Latin Modern Roman', 'LM Roman 10', 'Times New Roman', Times, serif",
    fontFiles: ["lmroman10-regular.otf", "lmroman10-bold.otf"],
    pngFamily: "Latin Modern Roman",
    measure: ["lmroman10-regular.otf", "lmroman10-bold.otf"],
    bg: "#FFFFFF",
    ink: "#000000",
    subInk: "#000000",
    line: "#000000",
    roles: CLASSIC_ROLES,
    node: { fill: "#FFFFFF", stroke: "#000000", strokeW: 0.07, radius: 0, shadow: false, labelBold: false },
    icon: { style: "none", size: 0, rim: "#FFFFFF" },
    panel: { radius: 0, fill: false, strokeW: 0.06, dash: "0.5 0.35", pill: "plain" },
    edge: { width: 0.07, routing: "straight", arrow: "filled", labelPill: false },
    rough: 0,
    metrics: { padX: 0.8, padY: 0.6, gap: 0.6, nodeSep: 1.5, rankSep: 2.4, panelPad: 0.9, maxTextW: 9.5, minW: 5.5 },
  },
  clean: {
    id: "clean",
    label: "Clean",
    blurb: "Rounded cards, thin lines, outline icons, one accent colour. Calm and modern; reads well at small sizes.",
    ...INTER,
    bg: "#FFFFFF",
    ink: "#0F172A",
    subInk: "#475569",
    line: "#475569",
    roles: CLEAN_ROLES,
    node: { fill: "#FFFFFF", stroke: "#CBD5E1", strokeW: 0.07, radius: 0.55, shadow: false, labelBold: true },
    icon: { style: "outline", size: 1.7, rim: "#FFFFFF" },
    panel: { radius: 0.9, fill: true, strokeW: 0.06, pill: "plain" },
    edge: { width: 0.09, routing: "curved", arrow: "filled", labelPill: true },
    rough: 0,
    metrics: { padX: 0.9, padY: 0.7, gap: 0.7, nodeSep: 1.5, rankSep: 2.6, panelPad: 1.0, maxTextW: 9.5, minW: 6 },
  },
  illustrated: {
    id: "illustrated",
    label: "Illustrated",
    blurb: "Tinted stages with numbered headings, white cards with soft shadows, round colour stickers. The look of recent ML papers.",
    ...INTER,
    bg: "#FFFFFF",
    ink: "#22304D",
    subInk: "#5E6B85",
    line: "#4B5A78",
    roles: ILLUSTRATED_ROLES,
    node: { fill: "#FFFFFF", stroke: "#E1E6F0", strokeW: 0.07, radius: 1, shadow: true, labelBold: true },
    icon: { style: "sticker", size: 2.7, rim: "#FFFFFF" },
    panel: { radius: 1.4, fill: true, strokeW: 0.075, pill: "pill" },
    edge: { width: 0.12, routing: "curved", arrow: "filled", labelPill: true },
    rough: 0,
    metrics: { padX: 0.9, padY: 0.8, gap: 0.75, nodeSep: 1.7, rankSep: 2.8, panelPad: 1.2, maxTextW: 9.5, minW: 6.4 },
  },
  "3d": {
    id: "3d",
    label: "3D",
    blurb: "The illustrated layout with glossy 3D stickers. Uses the optional 3D icon pack (about 0.6 MB); icons without a 3D picture fall back to flat colour.",
    ...INTER,
    bg: "#FFFFFF",
    ink: "#1E2A44",
    subInk: "#5A6785",
    line: "#4B5A78",
    roles: ILLUSTRATED_ROLES,
    node: { fill: "#FFFFFF", stroke: "#E1E6F0", strokeW: 0.07, radius: 1, shadow: true, labelBold: true },
    icon: { style: "3d", size: 2.9, rim: "#FFFFFF" },
    panel: { radius: 1.4, fill: true, strokeW: 0.075, pill: "pill" },
    edge: { width: 0.12, routing: "curved", arrow: "filled", labelPill: true },
    rough: 0,
    metrics: { padX: 0.9, padY: 0.8, gap: 0.75, nodeSep: 1.7, rankSep: 2.8, panelPad: 1.2, maxTextW: 9.5, minW: 6.4 },
  },
  sketch: {
    id: "sketch",
    label: "Sketch",
    blurb: "Wobbly pencil lines and a handwriting face, drawn from a fixed seed so it never changes between runs. For talks, preprints and posters.",
    fontCss: "'Patrick Hand', 'Segoe Print', 'Comic Sans MS', cursive",
    fontFiles: ["PatrickHand-Regular.ttf"],
    pngFamily: "Patrick Hand",
    measure: ["PatrickHand-Regular.ttf", "PatrickHand-Regular.ttf"],
    bg: "#FFFFFF",
    ink: "#222222",
    subInk: "#444444",
    line: "#2B2B2B",
    roles: SKETCH_ROLES,
    node: { fill: "#FFFFFF", stroke: "#2B2B2B", strokeW: 0.1, radius: 0.5, shadow: false, labelBold: false },
    icon: { style: "outline", size: 1.8, rim: "#FFFFFF" },
    panel: { radius: 0.8, fill: true, strokeW: 0.09, dash: "0.7 0.45", pill: "plain" },
    edge: { width: 0.11, routing: "curved", arrow: "open", labelPill: false },
    rough: 0.13,
    metrics: { padX: 0.9, padY: 0.7, gap: 0.7, nodeSep: 1.6, rankSep: 2.7, panelPad: 1.1, maxTextW: 9.5, minW: 6 },
  },
};

export function findTheme(id: string | undefined): DiagramTheme {
  const t = THEMES[(id ?? "clean") as DiagramThemeId];
  if (!t) throw new Error(`Unknown diagram theme "${id}". Choose one of: ${DIAGRAM_THEMES.join(", ")}.`);
  return t;
}

// ---------- colour-blind and greyscale proofing ----------

type Vec = [number, number, number];
const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);

/** Machado, Oliveira and Fernandes (2009) matrices at full severity, applied in linear RGB. */
export const CVD_MATRICES = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
} as const;
export type Vision = keyof typeof CVD_MATRICES | "greyscale" | "normal";

export function simulate(hex: string, vision: Vision): string {
  const [r, g, b] = hexToRgb(hex);
  let out: Vec;
  if (vision === "normal") out = [r, g, b];
  else if (vision === "greyscale") {
    const y = gam(luminance(hex));
    out = [y, y, y];
  } else {
    const m = CVD_MATRICES[vision];
    const l: Vec = [lin(r), lin(g), lin(b)];
    out = [0, 1, 2].map((i) => gam(m[i]![0]! * l[0] + m[i]![1]! * l[1] + m[i]![2]! * l[2])) as Vec;
  }
  return `#${out.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** CIE L*a*b* of a hex colour (D65). */
function lab(hex: string): Vec {
  const [r, g, b] = hexToRgb(hex).map(lin) as Vec;
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
export function deltaE(a: string, b: string): number {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** Colour distance below which two accents are called alike (CIE76; about "noticeable at a glance" is 20-25). */
export const ALIKE = 18;

export interface PaletteReport {
  /** Text on the node fill, as a contrast ratio (WCAG). */
  textContrast: number;
  /** Pairs of roles whose accents look alike to some kind of colour-blind reader, or in greyscale (by lightness alone). */
  alike: { a: ColorRole; b: ColorRole; vision: Vision; distance: number }[];
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

/**
 * The proofing every theme gets: text contrast on the card fill, and which role pairs are hard to tell apart for
 * protanopes, deuteranopes, tritanopes and in greyscale. Greyscale compares lightness only (L* difference below 12).
 */
export function paletteReport(theme: DiagramTheme, roles: readonly ColorRole[] = COLOR_ROLES): PaletteReport {
  const alike: PaletteReport["alike"] = [];
  const visions: Vision[] = ["normal", "protanopia", "deuteranopia", "tritanopia", "greyscale"];
  for (let i = 0; i < roles.length; i++)
    for (let j = i + 1; j < roles.length; j++)
      for (const v of visions) {
        const a = simulate(theme.roles[roles[i]!].accent, v);
        const b = simulate(theme.roles[roles[j]!].accent, v);
        const d = v === "greyscale" ? Math.abs(lab(a)[0] - lab(b)[0]) * (ALIKE / 12) : deltaE(a, b);
        if (d < ALIKE) alike.push({ a: roles[i]!, b: roles[j]!, vision: v, distance: Math.round(d * 10) / 10 });
      }
  return { textContrast: Math.round(contrast(theme.ink, theme.node.fill) * 10) / 10, alike };
}

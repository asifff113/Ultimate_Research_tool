// The bundled icon vocabulary (packages/core/assets/icons, written by scripts/build-icons.ts) and how a diagram draws it.
//   sticker  : Microsoft Fluent Emoji, flat style (MIT), inlined as vector paths
//   outline  : Lucide (ISC), inlined as stroked paths in any colour
//   3d       : Microsoft Fluent Emoji 3D (MIT), small PNGs embedded as images
// Icons are always vector paths or embedded images, never emoji font glyphs, so resvg's PNG matches the SVG.

import { readFileSync } from "node:fs";
import { el, n } from "./svg.ts";

interface IconRecord {
  k: string[];
  f: { v: string; b: string };
  l: string;
  d3?: string;
}

let loaded: Record<string, IconRecord> | undefined;
function icons(): Record<string, IconRecord> {
  loaded ??= (JSON.parse(readFileSync(new URL("../assets/icons/icons.json", import.meta.url), "utf8")) as { icons: Record<string, IconRecord> }).icons;
  return loaded;
}

export const iconIds = (): string[] => Object.keys(icons());
export const hasIcon = (id: string | undefined): id is string => !!id && id in icons();
export const iconKeywords = (id: string): string[] => icons()[id]?.k ?? [];
/** Icons that have a 3D picture in the optional pack. */
export const has3d = (id: string): boolean => !!icons()[id]?.d3;

const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, "");
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w.length > 1);

export interface IconMatch {
  id: string;
  /** True when the name was an icon id. */
  exact: boolean;
  /** Score of a keyword match (0-1). */
  score: number;
}

/**
 * An icon for a name or a phrase: the id itself, or the icon whose keywords match the words best.
 * Returns undefined when no word matches anything, so the caller can decide to draw no icon.
 */
export function matchIcon(name: string | undefined): IconMatch | undefined {
  if (!name?.trim()) return undefined;
  const all = icons();
  const direct = name.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (direct in all) return { id: direct, exact: true, score: 1 };
  const words = tokens(name);
  if (!words.length) return undefined;
  let best: IconMatch | undefined;
  for (const [id, rec] of Object.entries(all)) {
    let score = 0;
    const idWords = id.split("-");
    for (const w of words) {
      const sw = stem(w);
      if (idWords.some((x) => x === w || stem(x) === sw)) score += 2;
      else if (rec.k.some((k) => k === w)) score += 1.2;
      else if (sw.length > 3 && rec.k.some((k) => stem(k) === sw)) score += 1;
      else if (sw.length > 4 && rec.k.some((k) => k.startsWith(sw) || sw.startsWith(stem(k)) && stem(k).length > 4)) score += 0.5;
    }
    if (score > 0 && (!best || score > best.score)) best = { id, exact: false, score };
  }
  if (best) best = { ...best, score: Math.min(1, best.score / (2 * words.length)) };
  return best;
}

/** One line per icon, for a model's prompt: "id: keyword keyword ...". Only these ids may be used. */
export function iconVocabulary(): string {
  return Object.entries(icons())
    .map(([id, r]) => `${id}: ${r.k.filter((k) => k !== id).slice(0, 5).join(" ")}`)
    .join("\n");
}

// ---------- drawing ----------

let counter = 0;
/** Makes the ids inside an icon body unique in the page (clip paths), because several SVGs can share one document. */
function uniq(body: string): string {
  if (!/ id="/.test(body)) return body;
  const tag = `i${(counter++).toString(36)}`;
  return body.replace(/ id="([^"]+)"/g, ` id="${tag}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${tag}-$1)`);
}

/** The flat colour picture centred at (cx, cy), `size` units wide. */
export function stickerArt(id: string, cx: number, cy: number, size: number): string {
  const r = icons()[id];
  if (!r) return "";
  const s = size / 32;
  return el("g", { transform: `translate(${n(cx - size / 2)} ${n(cy - size / 2)}) scale(${n(s)})`, fill: "none", "data-icon": id }, uniq(r.f.b));
}

/** The outline picture centred at (cx, cy), `size` units wide, in one colour with the given line width (in output units). */
export function outlineArt(id: string, cx: number, cy: number, size: number, color: string, strokeWidth: number): string {
  const r = icons()[id];
  if (!r) return "";
  const s = size / 24;
  return el(
    "g",
    { transform: `translate(${n(cx - size / 2)} ${n(cy - size / 2)}) scale(${n(s)})`, fill: "none", stroke: color, "stroke-width": strokeWidth / s, "stroke-linecap": "round", "stroke-linejoin": "round", "data-icon": id },
    r.l,
  );
}

const png = new Map<string, string>();
/** The 3D picture centred at (cx, cy), or undefined when the icon has none (the caller then draws the flat one). */
export function art3d(id: string, cx: number, cy: number, size: number): string | undefined {
  const slug = icons()[id]?.d3;
  if (!slug) return undefined;
  let data = png.get(slug);
  if (!data) {
    data = `data:image/png;base64,${readFileSync(new URL(`../assets/icons/3d/${slug}.png`, import.meta.url)).toString("base64")}`;
    png.set(slug, data);
  }
  return el("image", { x: cx - size / 2, y: cy - size / 2, width: size, height: size, "xlink:href": data, "data-icon": id });
}

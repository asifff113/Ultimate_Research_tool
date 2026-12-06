// Text measurement from the bundled font files, so the layout knows how wide a label really is in the font that
// resvg (and a reader's browser, when the font is installed) will draw it in. A small sfnt reader: units per em,
// the character map (formats 4 and 12) and the advance widths. Kerning is ignored; the error is a percent or two
// and on the safe side for Inter, whose pairs mostly tighten.

import { readFileSync } from "node:fs";

export interface FontFace {
  family: string;
  file: string;
  unitsPerEm: number;
  weight: number;
  /** Height of a capital letter as a fraction of the font size (to centre text on a line). */
  capHeight: number;
  /** Advance width of a character as a fraction of the font size. */
  em(ch: string): number;
  /** Width of a string in the same unit as `size`. */
  width(s: string, size: number): number;
  has(ch: string): boolean;
}

const cache = new Map<string, FontFace>();

export function loadFace(file: string): FontFace {
  const hit = cache.get(file);
  if (hit) return hit;
  const buf = readFileSync(new URL(`../fonts/${file}`, import.meta.url));
  const face = parseFace(buf, file);
  cache.set(file, face);
  return face;
}

function parseFace(buf: Buffer, file: string): FontFace {
  const numTables = buf.readUInt16BE(4);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < numTables; i++) {
    const at = 12 + i * 16;
    tables.set(buf.toString("latin1", at, at + 4), { offset: buf.readUInt32BE(at + 8), length: buf.readUInt32BE(at + 12) });
  }
  const table = (tag: string) => {
    const t = tables.get(tag);
    if (!t) throw new Error(`${file}: no ${tag} table`);
    return t;
  };

  const unitsPerEm = buf.readUInt16BE(table("head").offset + 18);
  const numberOfHMetrics = buf.readUInt16BE(table("hhea").offset + 34);
  const hmtx = table("hmtx").offset;
  const advanceOfGlyph = (g: number) => buf.readUInt16BE(hmtx + Math.min(g, numberOfHMetrics - 1) * 4);

  const weight = tables.has("OS/2") ? buf.readUInt16BE(table("OS/2").offset + 4) : 400;
  let capHeight = 0.7;
  if (tables.has("OS/2")) {
    const os2 = table("OS/2");
    if (buf.readUInt16BE(os2.offset) >= 2 && os2.length >= 90) capHeight = buf.readInt16BE(os2.offset + 88) / unitsPerEm || 0.7;
  }
  let family = file;
  if (tables.has("name")) {
    const n = table("name").offset;
    const count = buf.readUInt16BE(n + 2);
    const strings = n + buf.readUInt16BE(n + 4);
    for (let i = 0; i < count; i++) {
      const r = n + 6 + i * 12;
      const platform = buf.readUInt16BE(r);
      const id = buf.readUInt16BE(r + 6);
      if (id !== 1 || (platform !== 3 && platform !== 1)) continue;
      const len = buf.readUInt16BE(r + 8);
      const off = strings + buf.readUInt16BE(r + 10);
      family = platform === 3 ? Buffer.from(buf.subarray(off, off + len)).swap16().toString("utf16le") : buf.toString("latin1", off, off + len);
      break;
    }
  }

  // Character map: choose a Unicode subtable (3/10, 3/1, 0/x), formats 12 and 4.
  const cmap = table("cmap").offset;
  const subtables = buf.readUInt16BE(cmap + 2);
  let best: { offset: number; rank: number } | undefined;
  for (let i = 0; i < subtables; i++) {
    const platform = buf.readUInt16BE(cmap + 4 + i * 8);
    const encoding = buf.readUInt16BE(cmap + 6 + i * 8);
    const offset = cmap + buf.readUInt32BE(cmap + 8 + i * 8);
    const format = buf.readUInt16BE(offset);
    const rank = platform === 3 && encoding === 10 && format === 12 ? 3 : platform === 3 && encoding === 1 && format === 4 ? 2 : platform === 0 && (format === 4 || format === 12) ? 1 : 0;
    if (rank > (best?.rank ?? 0)) best = { offset, rank };
  }
  if (!best) throw new Error(`${file}: no usable character map`);
  const glyphs = new Map<number, number>();
  const sub = best.offset;
  if (buf.readUInt16BE(sub) === 12) {
    const groups = buf.readUInt32BE(sub + 12);
    for (let g = 0; g < groups; g++) {
      const at = sub + 16 + g * 12;
      const start = buf.readUInt32BE(at);
      const end = buf.readUInt32BE(at + 4);
      const first = buf.readUInt32BE(at + 8);
      for (let c = start; c <= Math.min(end, start + 70000); c++) glyphs.set(c, first + (c - start));
    }
  } else {
    const segX2 = buf.readUInt16BE(sub + 6);
    const ends = sub + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let s = 0; s < segX2 / 2; s++) {
      const end = buf.readUInt16BE(ends + s * 2);
      const start = buf.readUInt16BE(starts + s * 2);
      const delta = buf.readUInt16BE(deltas + s * 2);
      const range = buf.readUInt16BE(ranges + s * 2);
      for (let c = start; c <= end && c < 0xffff; c++) {
        let g: number;
        if (range === 0) g = (c + delta) & 0xffff;
        else {
          const at = ranges + s * 2 + range + (c - start) * 2;
          const raw = at + 2 <= buf.length ? buf.readUInt16BE(at) : 0;
          g = raw === 0 ? 0 : (raw + delta) & 0xffff;
        }
        if (g) glyphs.set(c, g);
      }
    }
  }

  const advance = new Map<number, number>();
  const em = (ch: string) => {
    const cp = ch.codePointAt(0)!;
    let a = advance.get(cp);
    if (a === undefined) {
      const g = glyphs.get(cp);
      a = (g !== undefined ? advanceOfGlyph(g) : advanceOfGlyph(glyphs.get(0x6e) ?? 0)) / unitsPerEm;
      advance.set(cp, a);
    }
    return a;
  };
  return {
    family,
    file,
    unitsPerEm,
    weight,
    capHeight,
    em,
    width: (s, size) => [...s].reduce((w, ch) => w + em(ch), 0) * size,
    has: (ch) => glyphs.has(ch.codePointAt(0)!),
  };
}

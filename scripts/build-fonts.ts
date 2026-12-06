// Regenerates the diagram fonts in packages/core/fonts: Inter (modern themes), Patrick Hand (sketch theme) and
// Latin Modern Roman (classic theme).
//
//   node scripts/build-fonts.ts [--cache <folder>]
//
// Both are SIL Open Font License 1.1. The Latin subsets come from the @fontsource packages (which publish static
// WOFF files already cut to Latin), are unwrapped to plain TrueType here because resvg reads TTF/OTF only, and are
// otherwise unchanged. Nothing is added as a runtime dependency. The licence texts are copied beside the fonts.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { inflateSync } from "node:zlib";

const { values } = parseArgs({ options: { cache: { type: "string" } } });
const cache = values.cache ?? join(tmpdir(), "urt-icon-cache");
const outDir = new URL("../packages/core/fonts/", import.meta.url);
const VERSION = "5.3.0";

const FILES: { pkg: string; from: string; to: string }[] = [
  { pkg: "inter", from: "inter-latin-400-normal", to: "Inter-Regular.ttf" },
  { pkg: "inter", from: "inter-latin-700-normal", to: "Inter-Bold.ttf" },
  { pkg: "patrick-hand", from: "patrick-hand-latin-400-normal", to: "PatrickHand-Regular.ttf" },
];

async function fetchCached(url: string, name: string): Promise<Buffer> {
  const file = join(cache, name);
  if (existsSync(file)) return readFileSync(file);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, data);
  return data;
}

/** WOFF 1.0 to sfnt: the tables are zlib-compressed one by one; the rest is a table directory. */
function woffToSfnt(woff: Buffer): Buffer {
  if (woff.toString("latin1", 0, 4) !== "wOFF") throw new Error("not a WOFF file");
  const flavor = woff.readUInt32BE(4);
  const count = woff.readUInt16BE(12);
  const tables: { tag: string; checksum: number; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    const at = 44 + i * 20;
    const offset = woff.readUInt32BE(at + 4);
    const comp = woff.readUInt32BE(at + 8);
    const orig = woff.readUInt32BE(at + 12);
    const raw = woff.subarray(offset, offset + comp);
    tables.push({ tag: woff.toString("latin1", at, at + 4), checksum: woff.readUInt32BE(at + 16), data: comp < orig ? inflateSync(raw) : Buffer.from(raw) });
  }
  tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const head = Buffer.alloc(12 + count * 16);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(count, 4);
  const entrySelector = Math.floor(Math.log2(count));
  head.writeUInt16BE(16 * 2 ** entrySelector, 6);
  head.writeUInt16BE(entrySelector, 8);
  head.writeUInt16BE(count * 16 - 16 * 2 ** entrySelector, 10);
  let offset = head.length;
  const parts: Buffer[] = [head];
  tables.forEach((t, i) => {
    const at = 12 + i * 16;
    head.write(t.tag, at, "latin1");
    head.writeUInt32BE(t.checksum, at + 4);
    head.writeUInt32BE(offset, at + 8);
    head.writeUInt32BE(t.data.length, at + 12);
    const padded = Buffer.concat([t.data, Buffer.alloc((4 - (t.data.length % 4)) % 4)]);
    parts.push(padded);
    offset += padded.length;
  });
  return Buffer.concat(parts);
}

mkdirSync(outDir, { recursive: true });
for (const f of FILES) {
  const woff = await fetchCached(`https://cdn.jsdelivr.net/npm/@fontsource/${f.pkg}@${VERSION}/files/${f.from}.woff`, `fonts/${f.from}.woff`);
  const ttf = woffToSfnt(woff);
  writeFileSync(new URL(f.to, outDir), ttf);
  console.log(`${f.to}: ${(ttf.length / 1024).toFixed(0)} KB`);
}
// Latin Modern Roman (GUST Font License, unmodified), for the classic theme; the licence text is already beside the fonts.
for (const f of ["lmroman10-regular.otf", "lmroman10-bold.otf"]) {
  writeFileSync(new URL(f, outDir), await fetchCached(`https://mirrors.ctan.org/fonts/lm/fonts/opentype/public/lm/${f}`, `fonts/${f}`));
  console.log(`${f}: copied`);
}
for (const [pkg, file] of [["inter", "OFL-Inter.txt"], ["patrick-hand", "OFL-PatrickHand.txt"]] as const) {
  const text = (await fetchCached(`https://cdn.jsdelivr.net/npm/@fontsource/${pkg}@${VERSION}/LICENSE`, `fonts/${pkg}-LICENSE`)).toString("utf8");
  writeFileSync(new URL(file, outDir), text.replace(/\r\n/g, "\n"));
}

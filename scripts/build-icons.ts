// Regenerates packages/core/assets/icons from the icon vocabulary in scripts/icon-manifest.ts.
//
//   node scripts/build-icons.ts [--cache <folder>] [--px 128]
//
// Downloads only the pictures the manifest names (never a whole icon pack), so it needs the network once; the
// downloads are cached in the folder. Nothing it fetches becomes a runtime dependency: the result is one JSON file
// of vector bodies plus a few small PNGs, committed to the repository.
//   sticker art : Microsoft Fluent Emoji, flat style (MIT)         -> icons.json  f
//   outline art : Lucide (ISC; some icons also Feather MIT)         -> icons.json  l
//   3D art      : Microsoft Fluent Emoji, 3D PNG, shrunk (MIT)      -> icons/3d/<slug>.png (the optional pack)
// The licences are written to packages/core/assets/LICENSES/ and listed in packages/core/assets/NOTICES.md (kept by hand).

import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ICONS } from "./icon-manifest.ts";
import { svgToPngPx } from "../packages/core/src/figure-png.ts";

const { values } = parseArgs({ options: { cache: { type: "string" }, px: { type: "string" } } });
const cache = values.cache ?? join(tmpdir(), "urt-icon-cache");
const PX = Number(values.px ?? 128);
const out = new URL("../packages/core/assets/", import.meta.url);
const outPath = (p: string) => new URL(p, out);

const FLUENT = "https://raw.githubusercontent.com/microsoft/fluentui-emoji/main";
const LUCIDE = "https://raw.githubusercontent.com/lucide-icons/lucide/main";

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

const snake = (emoji: string) => emoji.toLowerCase().replace(/ /g, "_");

/** Body of an SVG file without its <svg> wrapper, with the whitespace between tags removed. */
function body(svg: string): { viewBox: string; body: string } {
  const m = /<svg([^>]*)>([\s\S]*)<\/svg>/.exec(svg);
  if (!m) throw new Error("not an svg");
  const viewBox = /viewBox="([^"]+)"/.exec(m[1]!)?.[1] ?? "0 0 24 24";
  const inner = m[2]!
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s+/g, " ")
    .replace(/ \/>/g, "/>")
    .trim();
  return { viewBox, body: inner };
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        res[i] = await fn(items[i]!);
      }
    }),
  );
  return res;
}

const ids = new Set<string>();
for (const [id] of ICONS) {
  if (ids.has(id)) throw new Error(`duplicate icon id ${id}`);
  ids.add(id);
}

const icons: Record<string, { k: string[]; f: { v: string; b: string }; l: string; d3?: string }> = {};
const failures: string[] = [];
await pool(ICONS, 8, async ([id, keywords, emoji, lucide, d3]) => {
  try {
    const flat = body((await fetchCached(`${FLUENT}/assets/${encodeURIComponent(emoji)}/Flat/${snake(emoji)}_flat.svg`, `flat/${snake(emoji)}.svg`)).toString("utf8"));
    const line = body((await fetchCached(`${LUCIDE}/icons/${lucide}.svg`, `lucide/${lucide}.svg`)).toString("utf8"));
    icons[id] = { k: keywords.split(/\s+/), f: { v: flat.viewBox, b: flat.body }, l: line.body, ...(d3 ? { d3: snake(emoji) } : {}) };
  } catch (e) {
    failures.push(`${id}: ${(e as Error).message}`);
  }
});
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

const sorted = Object.fromEntries(Object.entries(icons).sort(([a], [b]) => a.localeCompare(b)));
mkdirSync(outPath("icons/"), { recursive: true });
writeFileSync(outPath("icons/icons.json"), JSON.stringify({ version: 1, icons: sorted }) + "\n");

// The 3D pack: every picture once, shrunk with the PNG renderer already in the project.
const slugs = [...new Set(Object.values(sorted).flatMap((i) => (i.d3 ? [i.d3] : [])))];
rmSync(outPath("icons/3d/"), { recursive: true, force: true });
mkdirSync(outPath("icons/3d/"), { recursive: true });
const emojiOf = new Map(ICONS.map(([, , emoji]) => [snake(emoji), emoji]));
await pool(slugs, 6, async (slug) => {
  const emoji = emojiOf.get(slug)!;
  const png = await fetchCached(`${FLUENT}/assets/${encodeURIComponent(emoji)}/3D/${slug}_3d.png`, `3d/${slug}.png`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${PX}" height="${PX}" viewBox="0 0 ${PX} ${PX}"><image width="${PX}" height="${PX}" xlink:href="data:image/png;base64,${png.toString("base64")}"/></svg>`;
  const small = await svgToPngPx(svg, PX, { background: null });
  writeFileSync(outPath(`icons/3d/${slug}.png`), small.data);
});

// Licences.
mkdirSync(outPath("LICENSES/"), { recursive: true });
const lic = async (url: string, name: string, file: string) => writeFileSync(outPath(`LICENSES/${file}`), (await fetchCached(url, name)).toString("utf8").replace(/\r\n/g, "\n"));
await lic(`${FLUENT}/LICENSE`, "fluent-LICENSE", "FLUENT-EMOJI-MIT.txt");
await lic(`${LUCIDE}/LICENSE`, "lucide-LICENSE", "LUCIDE-ISC-and-Feather-MIT.txt");

const size = (dir: URL) => readdirSync(dir).reduce((s, f) => s + statSync(new URL(f, dir)).size, 0);
console.log(`${Object.keys(sorted).length} icons; icons.json ${(statSync(outPath("icons/icons.json")).size / 1024).toFixed(0)} KB; ${slugs.length} 3D pictures at ${PX} px, ${(size(outPath("icons/3d/")) / 1024).toFixed(0)} KB`);

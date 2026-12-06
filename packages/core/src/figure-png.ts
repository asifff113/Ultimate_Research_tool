// SVG to PNG for Word, with @resvg/resvg-wasm (MPL-2.0, unmodified) and the fonts bundled in packages/core/fonts.
// resvg draws text only with the fonts it is given, so the figure's font-family names the bundled face first
// (svg.ts, FONT) and the PNG looks the same on every machine. System fonts are switched off on purpose.
// Diagrams bring their own fonts (Inter, Patrick Hand) through `fonts`; data figures keep Latin Modern Sans.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg, initWasm } from "@resvg/resvg-wasm";

/** Resolution of the PNG that Word shows when it cannot show the SVG. Journals ask for 300-600 dpi for line art. */
export const PNG_DPI = 300;

/** The font files (in packages/core/fonts) data figures are drawn with. */
export const LM_SANS_FILES = ["lmsans10-regular.otf", "lmsans10-bold.otf"];
const DEFAULT_FAMILY = "LM Sans 10";

/**
 * The WASM file sits in node_modules when running from source. The desktop app is one bundled file with no
 * node_modules, so the same file is staged at ../wasm (desktop/layout.ts).
 */
function wasmPath(): string {
  try {
    return fileURLToPath(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"));
  } catch {
    return fileURLToPath(new URL("../wasm/index_bg.wasm", import.meta.url));
  }
}

let wasmReady: Promise<void> | undefined;
const fontCache = new Map<string, Uint8Array>();

/** Starts the WASM module (once) and reads the named font files (once each). */
async function init(files: string[]): Promise<Uint8Array[]> {
  wasmReady ??= initWasm(readFileSync(wasmPath()));
  await wasmReady;
  return files.map((f) => {
    let data = fontCache.get(f);
    if (!data) {
      data = new Uint8Array(readFileSync(new URL(`../fonts/${f}`, import.meta.url)));
      fontCache.set(f, data);
    }
    return data;
  });
}

export interface Png {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface PngOptions {
  /** Font files in packages/core/fonts; default Latin Modern Sans. */
  fonts?: string[];
  /** The family used when the SVG names none the files hold. */
  family?: string;
  /** A colour, or null for a transparent background. Default white. */
  background?: string | null;
}

/** Renders an SVG to a PNG that is `widthPx` wide. */
export async function svgToPngPx(svg: string, widthPx: number, o: PngOptions = {}): Promise<Png> {
  const fontBuffers = await init(o.fonts ?? LM_SANS_FILES);
  const family = o.family ?? DEFAULT_FAMILY;
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: Math.round(widthPx) },
    background: o.background === null ? undefined : (o.background ?? "white"),
    font: { fontBuffers, loadSystemFonts: false, defaultFontFamily: family, sansSerifFamily: family },
  });
  const image = resvg.render();
  const out = { data: image.asPng(), width: image.width, height: image.height };
  image.free();
  resvg.free();
  return out;
}

/** Renders a figure SVG whose width is `widthMm` to a PNG of the same physical size at `dpi`. */
export function svgToPng(svg: string, widthMm: number, dpi = PNG_DPI, o: PngOptions = {}): Promise<Png> {
  return svgToPngPx(svg, (widthMm / 25.4) * dpi, o);
}

// SVG to PNG for Word, with @resvg/resvg-wasm (MPL-2.0, unmodified) and the font bundled in packages/core/fonts.
// resvg draws text only with the fonts it is given, so the figure's font-family names the bundled face first
// (svg.ts, FONT) and the PNG looks the same on every machine. System fonts are switched off on purpose.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg, initWasm } from "@resvg/resvg-wasm";

/** Resolution of the PNG that Word shows when it cannot show the SVG. Journals ask for 300-600 dpi for line art. */
export const PNG_DPI = 300;

const FONT_FILES = ["lmsans10-regular.otf", "lmsans10-bold.otf"];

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

let ready: Promise<Uint8Array[]> | undefined;

/** Starts the WASM module and reads the fonts, once. */
function init(): Promise<Uint8Array[]> {
  ready ??= (async () => {
    await initWasm(readFileSync(wasmPath()));
    return FONT_FILES.map((f) => new Uint8Array(readFileSync(new URL(`../fonts/${f}`, import.meta.url))));
  })();
  return ready;
}

export interface Png {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Renders a figure SVG whose width is `widthMm` to a PNG of the same physical size at `dpi`. */
export async function svgToPng(svg: string, widthMm: number, dpi = PNG_DPI): Promise<Png> {
  const fontBuffers = await init();
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: Math.round((widthMm / 25.4) * dpi) },
    background: "white",
    font: { fontBuffers, loadSystemFonts: false, defaultFontFamily: "LM Sans 10", sansSerifFamily: "LM Sans 10" },
  });
  const image = resvg.render();
  const out = { data: image.asPng(), width: image.width, height: image.height };
  image.free();
  resvg.free();
  return out;
}

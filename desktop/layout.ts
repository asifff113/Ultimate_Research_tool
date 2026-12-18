// Where things go inside the packaged app. The engine finds its files relative to its own source file, so
// the bundle keeps the repository's depth: from packages/engine/bin, "../skills" and "../../../benchmarks"
// mean in the app what they mean in the source folders.

import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const BUNDLE = "packages/engine/bin/main.js";

/** Files the engine reads while running: [in the repository, in the app]. Add new ones here. */
export const RUNTIME_FILES: [string, string][] = [
  ["packages/core/skills", "packages/engine/skills"],
  // Figures in Word: the bundled font, and the PNG renderer's WASM (read by packages/core/src/figure-png.ts).
  ["packages/core/fonts", "packages/engine/fonts"],
  // Diagrams: the icon vocabulary and the 3D pictures (read by packages/core/src/diagram-icons.ts), and their licences.
  ["packages/core/assets", "packages/engine/assets"],
  ["packages/core/node_modules/@resvg/resvg-wasm/index_bg.wasm", "packages/engine/wasm/index_bg.wasm"],
  ["packages/cli/web", "packages/engine/web"], // the page, and the screens of the tools beside it (web/tools/)
  ["benchmarks/leaderboard.json", "benchmarks/leaderboard.json"],
  ["LICENSE", "LICENSE"],
];

/** Copies everything the app needs besides the bundle into `app`, and writes its package.json files. */
export function stage(repo: string, app: string) {
  const version = (JSON.parse(readFileSync(join(repo, "packages/core/package.json"), "utf8")) as { version: string }).version;
  const write = (to: string, data: unknown) => {
    mkdirSync(dirname(join(app, to)), { recursive: true });
    writeFileSync(join(app, to), `${JSON.stringify(data, null, 2)}\n`);
  };
  for (const [from, to] of RUNTIME_FILES) {
    mkdirSync(dirname(join(app, to)), { recursive: true });
    cpSync(join(repo, from), join(app, to), { recursive: true });
  }
  // The engine reads its version from here, and "type" makes Node load the bundle as a module.
  write("packages/engine/package.json", { name: "@urt/engine", version, type: "module" });
  write("package.json", {
    name: "ultimate-research-tool",
    productName: "Ultimate Research Tool",
    version,
    description: "You do the research. It writes the paper.",
    author: "Ultimate Research Tool contributors",
    license: "Apache-2.0",
    type: "module",
    main: BUNDLE,
  });
  return { version };
}

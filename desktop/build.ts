// `pnpm desktop`: builds the Windows installer into dist/desktop/installer.
// `pnpm desktop --unpacked` stops at the unpacked app, which is quicker when trying a change.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import { Arch, build as pack, Platform } from "electron-builder";
import { BUNDLE, stage } from "./layout.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const out = join(repo, "dist", "desktop");
const app = join(out, "app");
const unpacked = process.argv.includes("--unpacked");
const require = createRequire(import.meta.url);

if (process.platform !== "win32") throw new Error("The installer is built on Windows.");

console.log("Checking types");
execFileSync(process.execPath, [join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", join(here, "tsconfig.json"), "--noEmit"], { stdio: "inherit" });

console.log("Bundling the app");
rmSync(app, { recursive: true, force: true });
const { version } = stage(repo, app);
const result = await bundle({
  absWorkingDir: repo,
  entryPoints: [join(here, "src", "main.ts")],
  outfile: join(app, BUNDLE),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["electron"],
  // Some libraries are CommonJS and call require() for Node's own modules.
  banner: { js: 'import { createRequire as bundleRequire } from "node:module";\nconst require = bundleRequire(import.meta.url);' },
  legalComments: "eof",
  metafile: true,
  logLevel: "warning",
});
writeFileSync(join(app, "THIRD_PARTY_LICENSES.txt"), licences(Object.keys(result.metafile.inputs)));

console.log(unpacked ? "Packaging the unpacked app" : "Packaging the installer");
const written = await pack({
  projectDir: here,
  targets: Platform.WINDOWS.createTarget(unpacked ? "dir" : "nsis", Arch.x64),
  publish: "never",
  config: {
    appId: "org.ultimate-research-tool.desktop",
    productName: "Ultimate Research Tool",
    copyright: "Apache-2.0",
    electronVersion: (require("electron/package.json") as { version: string }).version,
    directories: { app, output: join(out, "installer") },
    // Everything the app needs is in the bundle and the staged files: no node_modules to collect.
    files: ["**/*", "!**/node_modules/**"],
    npmRebuild: false,
    // The app is not an interpreter: it ignores the switches that would make it run other scripts.
    electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false },
    nsis: {
      artifactName: "Ultimate-Research-Tool-Setup-${version}.${ext}",
      // A short wizard: choose the folder, install, start. installer.nsh keeps it to the current user.
      oneClick: false,
      perMachine: false,
      include: join(here, "installer.nsh"),
      allowToChangeInstallationDirectory: true,
      // Uninstalling removes the program only: papers, keys and learning data stay.
      deleteAppDataOnUninstall: false,
    },
  },
});

console.log(`\nVersion ${version}`);
console.log(`Unpacked app: ${join(out, "installer", "win-unpacked", "Ultimate Research Tool.exe")}`);
for (const file of written.filter((f) => f.endsWith(".exe"))) console.log(`Installer:    ${file}`);
if (!unpacked) console.log("The installer is not signed, so Windows warns before running a downloaded copy.");

/** The licence texts of every library that ended up in the bundle, which their licences ask us to ship. */
function licences(inputs: string[]): string {
  const folders = new Set<string>();
  for (const input of inputs) {
    const m = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
    if (m) folders.add(join(repo, m[1]!));
  }
  // Libraries that were already built into another one, so the bundler does not see them. With pnpm they
  // sit beside the library that holds them.
  const inside: Record<string, string[]> = { docx: ["fflate", "nanoid"] };
  for (const folder of [...folders]) for (const dep of inside[basename(folder)] ?? []) folders.add(join(dirname(folder), dep));

  const entries = new Map<string, string>();
  for (const folder of folders) {
    const manifest = join(folder, "package.json");
    if (!existsSync(manifest)) continue;
    const { name, version, license } = JSON.parse(readFileSync(manifest, "utf8")) as { name: string; version: string; license?: string };
    const texts = readdirSync(folder)
      .filter((f) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(f))
      .map((f) => join(folder, f));
    // unpdf keeps the licences of the PDF engine it contains in a folder of their own.
    for (const more of [join(folder, "licenses"), join(folder, "dist", "licenses")])
      if (existsSync(more)) texts.push(...readdirSync(more).map((f) => join(more, f)));
    const text = texts.map((f) => readFileSync(f, "utf8").trim()).join("\n\n");
    entries.set(`${name}@${version}`, `${name} ${version} (${license ?? "licence not stated"})\n\n${text || "No licence file in the package."}`);
  }
  // The PNG renderer ships without its licence file, and the figure font is not a library.
  for (const [key, note] of entries) if (key.startsWith("@resvg/resvg-wasm@")) entries.set(key, `${note.replace("No licence file in the package.", "")}Mozilla Public License 2.0, https://www.mozilla.org/en-US/MPL/2.0/. Used unmodified; its source is at https://github.com/yisibl/resvg-js.`);
  const fonts = join(repo, "packages", "core", "fonts");
  const fontTexts = ["README-Latin-Modern.TXT", "GUST-FONT-LICENSE.TXT"].map((f) => readFileSync(join(fonts, f), "utf8").trim());
  entries.set("font:latin-modern-sans", ["Latin Modern Sans (the font in figures), GUST Font License, unmodified", ...fontTexts].join("\n\n"));
  const sorted = [...entries].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text);
  return `Libraries included in Ultimate Research Tool. Electron's own licences are beside the program.\n\n${sorted.join(`\n\n${"-".repeat(72)}\n\n`)}\n`;
}

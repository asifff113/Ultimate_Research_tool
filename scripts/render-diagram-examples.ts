// Renders the bundled example diagrams to PNG for a visual check.
// Usage: node scripts/render-diagram-examples.ts <outDir> [theme,theme] [name-filter]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DiagramSpec, DIAGRAM_THEMES, type DiagramThemeId } from "../packages/core/src/diagram.ts";
import { buildDiagramItem, diagramPng } from "../packages/core/src/diagram-export.ts";

const [out = "out-examples", themeArg = "illustrated,classic", filter = ""] = process.argv.slice(2);
const themes = themeArg.split(",") as DiagramThemeId[];
const dir = new URL("../packages/core/assets/diagram-examples/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const f of readdirSync(dir).filter((x) => /^\d+-.*\.json$/.test(x) && x.includes(filter))) {
  const raw = JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { diagrams: unknown[] };
  for (const theme of themes) {
    if (!DIAGRAM_THEMES.includes(theme)) throw new Error(`bad theme ${theme}`);
    const spec = DiagramSpec.parse({ ...(raw.diagrams[0] as object), theme });
    const item = await buildDiagramItem(spec, 1, { dir: fileURLToPath(new URL("../examples/diagram-demo", import.meta.url)) });
    const bad = item.issues.filter((i) => i.severity === "error" || ["DGM107", "DGM108", "DGM119"].includes(i.rule));
    const name = `${f.replace(/\.json$/, "")}-${theme}`;
    writeFileSync(join(out, `${name}.png`), (await diagramPng({ ...item, png: { ...item.png, dpi: 110 } })).data);
    console.log(name, `${Math.round(item.widthMm)}x${Math.round(item.heightMm)}mm`, item.fit.direction, `rows=${item.fit.rows}`, `pt=${item.fit.labelPt.toFixed(1)}`, bad.map((i) => `${i.rule}:${i.message}`).join(" | "));
  }
}

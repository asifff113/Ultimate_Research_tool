// Renders the demo diagrams in every theme to SVG and PNG, for looking at them.
//   node scripts/render-diagram-demo.ts <out folder> [diagram id] [theme] [LR|TB] [project folder]
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildDiagramItem, diagramPng, DIAGRAM_THEMES, loadDiagramSpecs, type DiagramThemeId } from "../packages/core/src/index.ts";

const [outArg, only, themeArg, dirArg, projectArg] = process.argv.slice(2);
const out = resolve(outArg ?? "diagram-out");
mkdirSync(out, { recursive: true });
const dir = resolve(projectArg ?? "examples/diagram-demo");
const { specs, issues } = loadDiagramSpecs(dir);
for (const i of issues) console.log(i.rule, i.message);
for (const spec of specs) {
  if (only && spec.id !== only) continue;
  for (const theme of DIAGRAM_THEMES) {
    if (themeArg && theme !== themeArg) continue;
    const item = await buildDiagramItem({ ...spec, theme: theme as DiagramThemeId }, 1, { dir }, { theme, direction: (dirArg === "-" ? undefined : dirArg) as "LR" | "TB" | undefined });
    const base = join(out, `${spec.id}-${theme}`);
    writeFileSync(`${base}.svg`, item.svg);
    const png = await diagramPng({ ...item, png: { ...item.png, dpi: 220 } });
    writeFileSync(`${base}.png`, png.data);
    console.log(`${spec.id} ${theme}: ${item.fit.direction} rows=${item.fit.rows} ${item.fit.column} ${Math.round(item.widthMm)}x${Math.round(item.heightMm)}mm label ${item.fit.labelPt.toFixed(1)}pt`, item.issues.filter((i) => i.severity !== "info").map((i) => `${i.rule}: ${i.message}`).join(" | "));
  }
}

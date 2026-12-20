// Writes an analysis into a paper's folder: the table to results/ (so the writer can cite {{name.row.column}}), the
// figures to out/figures/, and a JSON record of the method and options beside the table.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../project.ts";
import { slug } from "../tables.ts";
import type { Analysis, ResultTable } from "./analysis.ts";

const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
export const tableToCsv = (t: ResultTable): string => [t.header, ...t.rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export interface Saved {
  /** Files written, relative to the paper's folder. */
  files: string[];
  /** Whether results/<name>.csv replaced an earlier file. */
  replaced: boolean;
  /** A few references the writer can use, such as {{metaanalysis.pooled.estimate}}. */
  refs: string[];
}

export function saveAnalysis(dir: string, a: Analysis, o: { name?: string } = {}): Saved {
  const p = paths(dir);
  if (!existsSync(p.config)) throw new Error(`${dir} is not a paper folder (there is no urt.yaml). Choose one of your papers.`);
  const name = o.name ? slug(o.name) : a.name;
  if (!name) throw new Error("Give the result a name made of letters and digits.");
  mkdirSync(p.results, { recursive: true });
  const csv = join(p.results, `${name}.csv`);
  const replaced = existsSync(csv);
  writeFileSync(csv, tableToCsv(a.table), "utf8");
  const files = [join("results", `${name}.csv`)];
  const figures: Record<string, { file: string; caption: string }> = {};
  for (const f of a.figures) {
    const rel = join("out", "figures", `${name}-${f.name}.svg`);
    mkdirSync(join(dir, "out", "figures"), { recursive: true });
    writeFileSync(join(dir, rel), f.svg, "utf8");
    files.push(rel);
    figures[f.name] = { file: rel.replace(/\\/g, "/"), caption: f.caption };
  }
  const record = { ...a.record, table: `results/${name}.csv`, figures, summary: a.summary, created: new Date().toISOString() };
  const json = join("results", `${name}.json`);
  writeFileSync(join(dir, json), JSON.stringify(record, null, 2) + "\n", "utf8");
  files.push(json);
  const refs = a.table.rows.slice(0, 3).flatMap((r) => {
    const col = a.table.header.findIndex((h, i) => i > 0 && r[i] !== "");
    return col > 0 ? [`{{${slug(name)}.${slug(r[0]!)}.${slug(a.table.header[col]!)}}}`] : [];
  });
  return { files: files.map((f) => f.replace(/\\/g, "/")), replaced, refs };
}

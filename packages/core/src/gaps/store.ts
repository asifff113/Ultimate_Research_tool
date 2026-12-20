// The choices a person made for one matrix (axes, synonyms, which columns hold what) and the limitations a model
// quoted for it, in <workspace>/library/gaps/<matrix id>.json. The matrix file itself is never changed.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { libraryPaths } from "../library/db.ts";
import type { Matrix } from "../matrix/model.ts";
import { GapSettings } from "./model.ts";
import { statedColumns, statedFromMatrix, type StatedItem } from "./stated.ts";

export const gapsDir = (workspace: string) => join(libraryPaths(workspace).dir, "gaps");

const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const fileOf = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not a matrix id.`);
  return join(gapsDir(workspace), `${id}.json`);
};

const QuotedFile = z.object({
  settings: GapSettings,
  /** Limitations a model quoted, checked against the papers. Kept so the run need not be repeated. */
  quoted: z
    .object({ model: z.string(), time: z.string(), dropped: z.number().default(0), items: z.array(z.any()) })
    .nullable()
    .default(null),
});
export type GapFile = z.infer<typeof QuotedFile>;

export function readGapFile(workspace: string, matrixId: string): GapFile {
  const file = fileOf(workspace, matrixId);
  if (!existsSync(file)) return QuotedFile.parse({ settings: { matrixId } });
  const parsed = QuotedFile.safeParse(JSON.parse(readFileSync(file, "utf8")));
  return parsed.success ? parsed.data : QuotedFile.parse({ settings: { matrixId } });
}

export function writeGapFile(workspace: string, matrixId: string, f: GapFile): GapFile {
  const file = fileOf(workspace, matrixId);
  mkdirSync(gapsDir(workspace), { recursive: true });
  const next = QuotedFile.parse({ ...f, settings: { ...f.settings, matrixId } });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  return next;
}

export const readGapSettings = (workspace: string, matrixId: string) => readGapFile(workspace, matrixId).settings;

export function saveGapSettings(workspace: string, matrixId: string, settings: Partial<GapSettings>): GapSettings {
  const f = readGapFile(workspace, matrixId);
  return writeGapFile(workspace, matrixId, { ...f, settings: GapSettings.parse({ ...f.settings, ...settings, matrixId }) }).settings;
}

/** The stated items of a matrix: from its limitations column when it has one, else what a model quoted earlier (checked against the papers). */
export function statedOf(m: Matrix, f: GapFile): { items: StatedItem[]; source: "column" | "quoted" | "none"; columns: string[] } {
  const cols = statedColumns(m, f.settings.statedColumns);
  if (cols.length) return { items: statedFromMatrix(m, f.settings.statedColumns), source: "column", columns: cols.map((c) => c.name) };
  if (f.quoted) return { items: f.quoted.items as StatedItem[], source: "quoted", columns: [] };
  return { items: [], source: "none", columns: [] };
}

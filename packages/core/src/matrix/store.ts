// Matrices on disk: <workspace>/library/matrices/<id>.json, one file each. Not in the library database, which
// belongs to the library. Every change goes through `updateMatrix`, which reads the file again just before it
// writes, so a person's edit made while a run is going is never lost.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { libraryPaths } from "../library/db.ts";
import { Matrix, checkColumns, columnId, type Column } from "./model.ts";

export const matricesDir = (workspace: string) => join(libraryPaths(workspace).dir, "matrices");

const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const fileOf = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not a matrix id.`);
  return join(matricesDir(workspace), `${id}.json`);
};

export function readMatrix(workspace: string, id: string): Matrix {
  const file = fileOf(workspace, id);
  if (!existsSync(file)) throw new Error(`There is no matrix "${id}".`);
  return Matrix.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function saveMatrix(workspace: string, m: Matrix, now: Date = new Date()): Matrix {
  const file = fileOf(workspace, m.id);
  mkdirSync(matricesDir(workspace), { recursive: true });
  const next = Matrix.parse({ ...m, updated: now.toISOString() });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  return next;
}

/** Reads the matrix, lets `change` edit it, and writes it back, all at once (no waiting in between). */
export function updateMatrix(workspace: string, id: string, change: (m: Matrix) => void, now: Date = new Date()): Matrix {
  const m = readMatrix(workspace, id);
  change(m);
  return saveMatrix(workspace, m, now);
}

export interface MatrixSummary {
  id: string;
  title: string;
  works: number;
  columns: number;
  cells: number;
  updated: string;
}

export function listMatrices(workspace: string): MatrixSummary[] {
  const dir = matricesDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      try {
        const m = readMatrix(workspace, f.slice(0, -5));
        return [{ id: m.id, title: m.title, works: m.works.length, columns: m.columns.length, cells: Object.values(m.rows).reduce((n, r) => n + Object.keys(r).length, 0), updated: m.updated }];
      } catch {
        return []; // a file that cannot be read is left alone, not listed
      }
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

export interface NewMatrix {
  title: string;
  columns: Column[];
  works: number[];
}

export function createMatrix(workspace: string, input: NewMatrix, now: Date = new Date()): Matrix {
  const title = input.title.replace(/\s+/g, " ").trim() || "Untitled matrix";
  if (!input.columns.length) throw new Error("Choose at least one column.");
  checkColumns(input.columns);
  const base = columnId(title).slice(0, 40);
  let id = base;
  for (let n = 2; existsSync(fileOf(workspace, id)); n++) id = `${base}-${n}`;
  const stamp = now.toISOString();
  return saveMatrix(workspace, { version: 1, id, title, created: stamp, updated: stamp, columns: input.columns, works: [...new Set(input.works)], rows: {}, model: "" }, now);
}

export function deleteMatrix(workspace: string, id: string): void {
  rmSync(fileOf(workspace, id), { force: true });
}

// Projects on disk: <workspace>/library/screening/<id>.json, one file each. Not in the library database. The file
// is rewritten whole each time (through a temporary file), and `updateProject` reads it again just before it writes.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { libraryPaths } from "../library/db.ts";
import { slug } from "../tables.ts";
import { Criterion, MODEL_REVIEWER, ScreeningProject, ScreenRecord, STAGES, type Stage } from "./model.ts";

export const screeningDir = (workspace: string) => join(libraryPaths(workspace).dir, "screening");

const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const fileOf = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not a screening project id.`);
  return join(screeningDir(workspace), `${id}.json`);
};

export function readProject(workspace: string, id: string): ScreeningProject {
  const file = fileOf(workspace, id);
  if (!existsSync(file)) throw new Error(`There is no screening project "${id}".`);
  return ScreeningProject.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function saveProject(workspace: string, p: ScreeningProject, now: Date = new Date()): ScreeningProject {
  const file = fileOf(workspace, p.id);
  mkdirSync(screeningDir(workspace), { recursive: true });
  const next = ScreeningProject.parse({ ...p, updated: now.toISOString() });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next)}\n`, "utf8");
  renameSync(tmp, file);
  return next;
}

/** Reads the project, lets `change` edit it, and writes it back at once. */
export function updateProject<T = void>(workspace: string, id: string, change: (p: ScreeningProject) => T, now: Date = new Date()): { project: ScreeningProject; result: T } {
  const p = readProject(workspace, id);
  const result = change(p);
  return { project: saveProject(workspace, p, now), result };
}

export interface ProjectSummary {
  id: string;
  title: string;
  stage: Stage;
  records: number;
  decisions: number;
  reviewers: string[];
  updated: string;
}

export function listProjects(workspace: string): ProjectSummary[] {
  const dir = screeningDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      try {
        const p = readProject(workspace, f.slice(0, -5));
        return [{ id: p.id, title: p.title, stage: p.stage, records: p.records.length, decisions: p.decisions.length, reviewers: p.reviewers, updated: p.updated }];
      } catch {
        return []; // a file that cannot be read is left alone, not listed
      }
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

export interface NewProject {
  title: string;
  /** "Adults only", or { kind: "exclude", text: "Animal studies" }. A bare sentence is an inclusion criterion. */
  criteria?: (string | { kind: "include" | "exclude"; text: string })[];
  stage?: Stage;
  reviewers?: string[];
  blind?: boolean;
  seed?: number;
  target?: number;
  confidence?: number;
  records: Omit<ScreenRecord, "id">[];
  source: { kind: "library" | "csv" | "ris" | "list"; detail?: string };
}

/** Ids i1, i2 … for inclusion and e1, e2 … for exclusion criteria. */
export function normalizeCriteria(input: NewProject["criteria"] = []): Criterion[] {
  let i = 0;
  let e = 0;
  return input.flatMap((c) => {
    const kind = typeof c === "string" ? "include" : c.kind;
    const text = (typeof c === "string" ? c : c.text).trim();
    return text ? [Criterion.parse({ id: kind === "include" ? `i${++i}` : `e${++e}`, kind, text })] : [];
  });
}

export function createProject(workspace: string, input: NewProject, now: Date = new Date()): ScreeningProject {
  if (!input.records.length) throw new Error("There are no records to screen.");
  const reviewers = (input.reviewers?.length ? input.reviewers : ["reviewer"]).map((r) => r.trim());
  if (reviewers.some((r) => r.toLowerCase() === MODEL_REVIEWER)) throw new Error(`"${MODEL_REVIEWER}" is the name of the model reviewer; choose another name.`);
  if (new Set(reviewers.map((r) => r.toLowerCase())).size !== reviewers.length) throw new Error("The two reviewers need different names.");
  const base = slug(input.title).replace(/_/g, "-").slice(0, 40) || "screening";
  let id = base;
  for (let n = 2; existsSync(fileOf(workspace, id)); n++) id = `${base}-${n}`;
  const p = ScreeningProject.parse({
    id,
    title: input.title.trim() || "Screening",
    stage: input.stage ?? "title-abstract",
    criteria: normalizeCriteria(input.criteria),
    reviewers,
    blind: input.blind ?? reviewers.length === 2,
    ...(input.seed === undefined ? {} : { seed: input.seed }),
    ...(input.target === undefined ? {} : { target: input.target }),
    ...(input.confidence === undefined ? {} : { confidence: input.confidence }),
    source: { kind: input.source.kind, detail: input.source.detail ?? "" },
    records: input.records.map((r, i) => ScreenRecord.parse({ ...r, id: i + 1 })),
    carried: input.stage === "full-text" ? input.records.map((_, i) => i + 1) : null,
    created: now.toISOString(),
    updated: now.toISOString(),
  });
  if (!STAGES.includes(p.stage)) throw new Error("Unknown stage.");
  return saveProject(workspace, p, now);
}

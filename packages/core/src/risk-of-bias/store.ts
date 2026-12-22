// Assessments on disk: <workspace>/library/risk-of-bias/<id>.json, one file each (one reviewer, one study, one
// outcome). Every change goes through `updateAssessment`, which reads the file again just before it writes, so
// a person's edit made while a pre-fill is running is never lost. Same pattern as the extraction matrix.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { libraryPaths } from "../library/db.ts";
import { Assessment, robSlug } from "./model.ts";
import { loadTool } from "./tools.ts";

export const robDir = (workspace: string) => join(libraryPaths(workspace).dir, "risk-of-bias");

const ID = /^[a-z0-9][a-z0-9-]{0,100}$/;
const fileOf = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not an assessment id.`);
  return join(robDir(workspace), `${id}.json`);
};

export function readAssessment(workspace: string, id: string): Assessment {
  const file = fileOf(workspace, id);
  if (!existsSync(file)) throw new Error(`There is no assessment "${id}".`);
  return Assessment.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function saveAssessment(workspace: string, a: Assessment, now: Date = new Date()): Assessment {
  const file = fileOf(workspace, a.id);
  mkdirSync(robDir(workspace), { recursive: true });
  const previous = existsSync(file) ? readAssessment(workspace, a.id) : undefined;
  const next = Assessment.parse({ ...a, updated: now.toISOString(), history: previous?.history });
  if (previous) {
    const changes: NonNullable<Assessment["history"]> = [];
    for (const field of ["answers", "overrides", "variants", "domainNotes", "note", "finished"] as const) {
      const before = typeof previous[field] === "object" ? previous[field] : { "": previous[field] };
      const after = typeof next[field] === "object" ? next[field] : { "": next[field] };
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const from = (before as Record<string, (typeof changes)[number]["before"]>)[key] ?? null;
        const to = (after as Record<string, (typeof changes)[number]["after"]>)[key] ?? null;
        if (JSON.stringify(from) !== JSON.stringify(to)) changes.push({ time: next.updated, field, key, before: from, after: to });
      }
    }
    if (changes.length) next.history = [...(previous.history ?? []), ...changes];
  }
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  return next;
}

/** Reads the assessment, lets `change` edit it, and writes it back, all at once (no waiting in between). */
export function updateAssessment(workspace: string, id: string, change: (a: Assessment) => void, now: Date = new Date()): Assessment {
  const a = readAssessment(workspace, id);
  change(a);
  return saveAssessment(workspace, a, now);
}

export interface AssessmentSummary {
  id: string;
  workId: number;
  outcome: string;
  tool: string;
  reviewer: string;
  finished: boolean;
  answers: number;
  confirmed: number;
  updated: string;
}

export function listAssessments(workspace: string): Assessment[] {
  const dir = robDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      try {
        return [readAssessment(workspace, f.slice(0, -5))];
      } catch {
        return []; // a file that cannot be read is left alone, not listed
      }
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

export const summarizeAssessment = (a: Assessment): AssessmentSummary => ({
  id: a.id,
  workId: a.workId,
  outcome: a.outcome,
  tool: a.tool,
  reviewer: a.reviewer,
  finished: a.finished,
  answers: Object.keys(a.answers).length,
  confirmed: Object.values(a.answers).filter((x) => x.confirmed).length,
  updated: a.updated,
});

export interface NewAssessment {
  workId: number;
  tool: string;
  outcome?: string;
  reviewer?: string;
  variants?: Record<string, string>;
}

export function createAssessment(workspace: string, input: NewAssessment, now: Date = new Date()): Assessment {
  const tool = loadTool(input.tool);
  const outcome = (input.outcome ?? "").replace(/\s+/g, " ").trim();
  const reviewer = (input.reviewer ?? "").replace(/\s+/g, " ").trim() || "reviewer-1";
  const id = [robSlug(outcome) || "result", `w${input.workId}`, tool.id, robSlug(reviewer) || "reviewer-1"].join("-").slice(0, 100);
  if (existsSync(fileOf(workspace, id))) throw new Error(`There is already an assessment of work ${input.workId} with ${tool.name} for this outcome by ${reviewer}. Open it instead.`);
  const stamp = now.toISOString();
  return saveAssessment(workspace, { version: 1, id, workId: input.workId, outcome, tool: tool.id, toolVersion: tool.version, reviewer, created: stamp, updated: stamp, variants: input.variants ?? {}, answers: {}, overrides: {}, domainNotes: {}, note: "", finished: false, model: "" }, now);
}

export function deleteAssessment(workspace: string, id: string): void {
  rmSync(fileOf(workspace, id), { force: true });
}

/** The other reviewers' assessments of the same work, outcome and tool. */
export function partnersOf(workspace: string, a: Assessment): Assessment[] {
  return listAssessments(workspace).filter((x) => x.id !== a.id && x.workId === a.workId && x.tool === a.tool && x.outcome === a.outcome);
}

// Drawing a diagram needs Graphviz (WebAssembly, loaded asynchronously) while the export functions that place figures
// are synchronous. So the diagrams are drawn first (diagram-plan.ts: prepareDiagrams) and parked here; the figure plan
// reads them from here. The key says which version of the inputs they were drawn from.

import { existsSync, readFileSync } from "node:fs";
import type { DiagramIssue } from "./diagram.ts";
import type { DiagramItem } from "./diagram-export.ts";
import { type Project, paths } from "./project.ts";

export interface DiagramPlan {
  /** Drawn diagrams, numbered from 1 in diagrams.json order. */
  items: DiagramItem[];
  /** Diagrams that were not drawn, with the errors that stopped them. */
  skipped: { id: string; issues: DiagramIssue[] }[];
  /** Every finding, drawn or not. */
  issues: DiagramIssue[];
  /** How many diagrams diagrams.json holds (the figure numbers of the charts start after them). */
  count: number;
}

export const EMPTY_DIAGRAMS: DiagramPlan = { items: [], skipped: [], issues: [], count: 0 };

const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");

/** Everything a drawn diagram depends on in the project folder, as one string. */
export function diagramKey(p: Pick<Project, "dir" | "config" | "venue">): string {
  const st = paths(p.dir);
  return [read(st.diagrams), read(st.ledger), String(p.config.disclosure), p.venue?.id ?? ""].join("\u0001");
}

const cache = new Map<string, { key: string; plan: DiagramPlan }>();

export const storeDiagrams = (dir: string, key: string, plan: DiagramPlan) => void cache.set(dir, { key, plan });

/** The diagrams drawn from the project's current files, or none if `prepareDiagrams` has not run since they changed. */
export function cachedDiagrams(p: Pick<Project, "dir" | "config" | "venue">): DiagramPlan {
  const hit = cache.get(p.dir);
  if (hit && hit.key === diagramKey(p)) return hit.plan;
  // not drawn yet: no diagrams, but the figure numbers must still leave room for them
  return EMPTY_DIAGRAMS;
}

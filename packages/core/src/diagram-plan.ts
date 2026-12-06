// A project's diagrams as a plan: validated, drawn, numbered (diagrams come before charts), with the venue's
// AI-use disclosure when a model proposed the structure. The CLI, the exports and the checks all start here.

import { existsSync, readFileSync } from "node:fs";
import { type DiagramSpec, type DiagramIssue, loadDiagramSpecs } from "./diagram.ts";
import { type DiagramPlan, diagramKey, storeDiagrams } from "./diagram-cache.ts";
import { type DiagramBuildContext, type DiagramItem, buildDiagramItem } from "./diagram-export.ts";
import { checkDiagramSpec } from "./diagram-checks.ts";
import { figurePlace } from "./figure-export.ts";
import { type Project, paths } from "./project.ts";

type PlanContext = Pick<Project, "dir" | "config" | "venue">;

/** The ledger's claims (id and type are all the checks need), or undefined when there is no ledger yet. */
export function ledgerClaims(dir: string): { claims: { id: string; type: string }[] } | undefined {
  const file = paths(dir).ledger;
  if (!existsSync(file)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { claims?: { id?: unknown; type?: unknown }[] };
    if (!Array.isArray(raw.claims)) return undefined;
    return { claims: raw.claims.filter((c) => typeof c.id === "string").map((c) => ({ id: c.id as string, type: String(c.type ?? "") })) };
  } catch {
    return undefined;
  }
}

/** A sentence for the caption (Elsevier) or the figure legend (PLOS) of a diagram whose structure a model proposed. */
export function diagramDisclosure(p: Pick<Project, "venue" | "config">, spec: DiagramSpec): string | undefined {
  const place = figurePlace(p);
  if (spec.structureBy !== "model" || !p.config.disclosure || (place !== "caption" && place !== "legend")) return undefined;
  return `The steps and connections were proposed with ${spec.aiModel ?? "a language model"} from the authors' notes; the authors checked each one, and the diagram was drawn by code.`;
}

/** A sentence for the AI-use statement or the acknowledgements, covering the diagrams a model had a part in. */
export function diagramStatementLine(p: Pick<Project, "dir" | "venue" | "config">, specs: DiagramSpec[] = loadDiagramSpecs(p.dir).specs): string | undefined {
  if (!p.config.disclosure) return undefined;
  const place = figurePlace(p);
  if (place === "caption" || place === "legend") return undefined;
  const used = specs.filter((s) => s.structureBy === "model");
  if (!used.length) return undefined;
  const models = [...new Set(used.map((s) => s.aiModel ?? "a language model"))].join("; ");
  const n = used.length;
  return `For ${n === 1 ? "one diagram" : `${n} diagrams`}, the steps and connections were proposed with ${models} from the authors' notes; each was checked by the authors and drawn by code.`;
}

/**
 * Checks, draws and numbers every diagram in diagrams.json, and parks the result for the figure plan (the exports read
 * it from there). Errors keep a diagram out of the paper; warnings are reported and it is drawn.
 */
export async function prepareDiagrams(p: PlanContext, o: { specs?: DiagramSpec[] } = {}): Promise<DiagramPlan> {
  const loaded = o.specs ? { specs: o.specs, issues: [] as DiagramIssue[] } : loadDiagramSpecs(p.dir);
  const ledger = ledgerClaims(p.dir);
  const items: DiagramItem[] = [];
  const skipped: DiagramPlan["skipped"] = [];
  const issues: DiagramIssue[] = [...loaded.issues];
  for (const [i, spec] of loaded.specs.entries()) {
    const before = checkDiagramSpec(spec, { dir: p.dir, ledger });
    const stop = before.filter((x) => x.severity === "error");
    if (stop.length) {
      issues.push(...before);
      skipped.push({ id: spec.id, issues: stop });
      continue;
    }
    const ctx: DiagramBuildContext = { dir: p.dir, ledger, disclosure: diagramDisclosure(p, spec) };
    try {
      const item = await buildDiagramItem(spec, i + 1, ctx);
      const errors = item.issues.filter((x) => x.severity === "error");
      issues.push(...item.issues);
      if (errors.length) skipped.push({ id: spec.id, issues: errors });
      else items.push(item);
    } catch (e) {
      const issue: DiagramIssue = { rule: "DGM100", severity: "error", message: `Could not draw: ${(e as Error).message}`, diagram: spec.id };
      issues.push(issue);
      skipped.push({ id: spec.id, issues: [issue] });
    }
  }
  const plan: DiagramPlan = { items, skipped, issues, count: loaded.specs.length };
  if (!o.specs) storeDiagrams(p.dir, diagramKey(p), plan);
  return plan;
}

// PRISMA counts of a project, in the shape the flow-chart code takes (`PrismaCounts` in diagram-flow.ts).

import { PrismaCounts } from "../diagram-flow.ts";
import { finalStandings, isDecided } from "./decisions.ts";
import { screeningScopeOf, type ScreeningProject } from "./model.ts";

export interface PrismaResult {
  counts: PrismaCounts;
  /** Every record of both stages has its answer, so the counts add up. */
  complete: boolean;
  /** Plain sentences about what is still open. */
  notes: string[];
}

const shortReason = (t: string) => (t.length > 60 ? `${t.slice(0, 57)}…` : t);

/**
 * Records identified, screened and excluded at title and abstract, full texts assessed, excluded with reasons
 * (counted per reason) and included. Records not yet decided are not counted as excluded. "Maybe" at the last
 * stage is not an answer yet.
 */
export function prismaCounts(p: ScreeningProject): PrismaResult {
  const notes: string[] = [];
  const ta = finalStandings(p, "title-abstract");
  const taDecided = p.records.filter((r) => isDecided(ta.get(r.id)));
  const taExcluded = taDecided.filter((r) => ta.get(r.id)!.standing === "exclude").length;
  if (taDecided.length < p.records.length) notes.push(`${p.records.length - taDecided.length} records have no settled answer at title and abstract.`);
  const forwarded = p.records.filter((r) => ["include", "maybe"].includes(ta.get(r.id)?.standing ?? ""));
  let assessed = 0;
  let included = 0;
  const reasons = new Map<string, number>();
  if (p.stage === "full-text") {
    const ft = finalStandings(p, "full-text");
    const scope = screeningScopeOf(p, "full-text");
    const settled = scope.filter((r) => isDecided(ft.get(r.id)));
    assessed = settled.length;
    for (const r of settled) {
      const f = ft.get(r.id)!;
      if (f.standing === "exclude") reasons.set(shortReason(f.reason || "No reason given"), (reasons.get(shortReason(f.reason || "No reason given")) ?? 0) + 1);
      else if (f.standing === "include") included++;
    }
    const maybes = settled.filter((r) => ft.get(r.id)!.standing === "maybe").length;
    if (maybes) notes.push(`${maybes} full texts are still "maybe".`);
    if (settled.length < scope.length) notes.push(`${scope.length - settled.length} full texts have no settled answer.`);
  } else notes.push("The full-text stage has not started.");
  const excludedFullText = [...reasons].map(([reason, n]) => ({ reason, n }));
  const counts = PrismaCounts.parse({
    databases: p.records.length,
    screened: taDecided.length,
    excludedScreening: taExcluded,
    sought: forwarded.length,
    assessed,
    excludedFullText,
    includedStudies: included,
  });
  const arithmetic = p.records.length === taDecided.length && forwarded.length === assessed && assessed - excludedFullText.reduce((s, r) => s + r.n, 0) === included;
  return { counts, complete: p.stage === "full-text" && arithmetic && notes.length === 0, notes };
}

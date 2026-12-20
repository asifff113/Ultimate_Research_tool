// Exports: the whole decision history (nothing overwritten), the standing of every record, and the model's votes.

import { conflictsOf, finalStandings, latestVotes } from "./decisions.ts";
import { STAGES, type ScreeningProject } from "./model.ts";

const line = (cells: (string | number | boolean)[]) => cells.map((c) => (typeof c === "string" && /[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : String(c))).join(",");

/** Every decision ever made, oldest first: who, when, which stage, in which order, from where, and why. Resolutions are rows too. */
export function historyCsv(p: ScreeningProject): string {
  const rows = [
    ...p.decisions.map((d) => ({ seq: d.seq, row: [d.seq, d.recordId, p.records[d.recordId - 1]?.title ?? "", d.reviewer, d.stage, d.decision, d.reason, d.order, d.via, d.at, ""] })),
    ...p.resolutions.map((r) => ({ seq: r.seq, row: [r.seq, r.recordId, p.records[r.recordId - 1]?.title ?? "", r.by, r.stage, r.decision, r.reason, "", "resolution", r.at, r.note] })),
  ].sort((a, b) => a.seq - b.seq);
  return `${line(["seq", "record", "title", "reviewer", "stage", "decision", "reason", "order", "via", "time", "note"])}\n${rows.map((r) => line(r.row)).join("\n")}${rows.length ? "\n" : ""}`;
}

/** Every record with its standing at each stage and the model's vote. */
export function standingsCsv(p: ScreeningProject): string {
  const per = STAGES.map((s) => ({ s, f: finalStandings(p, s), v: latestVotes(p, s) }));
  const head = ["record", "title", "year", "doi", ...per.flatMap(({ s }) => [`${s} standing`, `${s} reason`, `${s} model vote`])];
  const body = p.records.map((r) => line([r.id, r.title, r.year, r.doi, ...per.flatMap(({ s, f, v }) => (s === "full-text" && !p.carried?.includes(r.id) ? ["", "", ""] : [f.get(r.id)?.standing ?? "", f.get(r.id)?.reason ?? "", v.get(r.id)?.vote ?? ""]))]));
  return `${line(head)}\n${body.join("\n")}\n`;
}

/** The conflicts of both stages and how they were settled. */
export function conflictsCsv(p: ScreeningProject): string {
  const rows = STAGES.flatMap((s) => conflictsOf({ ...p, stage: s }, s).map((c) => line([s, c.recordId, p.records[c.recordId - 1]?.title ?? "", c.kind, c.decisions.map((d) => `${d.reviewer}: ${d.decision}`).join("; "), c.vote ?? "", c.resolution ? `${c.resolution.by}: ${c.resolution.decision}` : "open"])));
  return `${line(["stage", "record", "title", "kind", "decisions", "model vote", "resolution"])}\n${rows.join("\n")}${rows.length ? "\n" : ""}`;
}

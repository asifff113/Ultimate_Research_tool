import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { csvCell } from "../library/export.ts";
import { Assessment, compareAssessments, loadTool, readAssessment } from "../risk-of-bias/index.ts";
import { conflictsOf, readProject, ScreeningProject, STAGES } from "../screening/index.ts";
import { eventDir, readReviewJson, type ReviewEvent } from "./state.ts";

const csv = (rows: (string | number)[][]) => rows.map((line) => line.map(csvCell).join(",")).join("\n") + "\n";
function groupBy<T>(items: Iterable<T>, key: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}
const label = (id: string) => id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/-/g, " ").toLowerCase();
const validations = (data: ReviewEvent["validation"]) => Object.entries(data).flatMap(([key, value]) => value === null ? [] : [label(key) + " " + value]);

export function reviewMethods(events: ReviewEvent[]) {
  if (!events.length) return "No review stages have been completed.";
  return events.map((e) => {
    const modelGroups = groupBy(e.models, (m) => m.model + (m.temperature === null ? "" : " at temperature " + m.temperature));
    const models = [...modelGroups].map(([name, prompts]) => name + " (" + new Set(prompts.map((p) => p.promptId)).size + " recorded prompts)");
    const details = [...models, ...validations(e.validation)];
    return "For " + label(e.stage) + ", " + e.tool + " " + e.version + " ran on " + e.date.slice(0, 10) + ". " +
      (e.detail.endsWith(".") ? e.detail : e.detail + ".") + (details.length ? " The log recorded " + details.join(", ") + "." : "");
  }).join(" ");
}

export function reviewSupplement(events: ReviewEvent[]) {
  const rows = events.flatMap((e) => {
    const base = [e.id, e.stage, e.tool, e.version, e.date, e.status, e.detail, JSON.stringify(e.counts), JSON.stringify(e.validation)];
    return e.models.length ? e.models.map((m) => [...base, m.model, m.promptId, m.temperature ?? "", m.runId ?? "", m.calls ?? ""]) :
      [[...base, "", "", "", "", ""]];
  });
  return csv([["stage run", "stage", "tool", "version", "date", "status", "detail", "counts", "validation", "model", "prompt id", "temperature", "model run", "model calls"], ...rows]);
}

export function reviewDecisions(workspace: string, dir: string, log: ReviewEvent[]) {
  const rows: (string | number)[][] = [];
  const screenings = new Map<string, ScreeningProject>();
  const assessments = new Map<string, Assessment>();
  for (const e of log) {
    const screeningFile = join(eventDir(dir, e), "screening.json");
    if (e.screening && existsSync(screeningFile)) screenings.set(e.screening, readReviewJson(screeningFile, ScreeningProject));
    const assessmentFile = join(eventDir(dir, e), "assessments.json");
    if (existsSync(assessmentFile)) {
      for (const a of readReviewJson(assessmentFile, z.array(Assessment))) assessments.set(a.id, a);
    }
  }
  for (const id of new Set(log.flatMap((e) => e.screening ? [e.screening] : []))) {
    try { screenings.set(id, readProject(workspace, id)); } catch (e) {
      if (!screenings.has(id)) throw e;
    }
  }

  for (const [id, p] of screenings) {
    for (const d of p.decisions) {
      const rec = p.records.find((r) => r.id === d.recordId);
      rows.push(["screening", d.stage, id, rec?.workId ?? d.recordId, rec?.title ?? "", d.at, d.reviewer, "decision", d.decision, d.reason, d.criterionId ?? "", d.via, d.order, d.seq]);
    }
    for (const d of p.resolutions) {
      const rec = p.records.find((r) => r.id === d.recordId);
      rows.push(["screening", d.stage, id, rec?.workId ?? d.recordId, rec?.title ?? "", d.at, d.by, "resolution", d.decision, d.reason, d.criterionId ?? "", d.note, "", d.seq]);
    }
    for (const d of p.model.votes) {
      const rec = p.records.find((r) => r.id === d.recordId);
      rows.push(["screening", d.stage, id, rec?.workId ?? d.recordId, rec?.title ?? "", d.at, "model", "model vote", d.vote, d.reason, d.quote, d.claimed, "", ""]);
    }
    for (const stage of STAGES) {
      if (p.blind && p.reviewers.length === 2 &&
        p.records.some((rec) => (stage === "title-abstract" || p.carried?.includes(rec.id)) &&
          p.reviewers.some((reviewer) => !p.decisions.some((d) => d.stage === stage && d.recordId === rec.id && d.reviewer === reviewer)))) continue;
      for (const conflict of conflictsOf(p, stage)) {
        const rec = p.records.find((r) => r.id === conflict.recordId);
        rows.push(["screening", stage, id, rec?.workId ?? conflict.recordId, rec?.title ?? "", conflict.resolution?.at ?? "",
          conflict.resolution?.by ?? "", "conflict", conflict.decisions.map((d) => d.reviewer + "=" + d.decision).join(", "),
          conflict.kind, conflict.vote ?? "", conflict.resolution ? conflict.resolution.decision + " " + conflict.resolution.note : "open", "", ""]);
      }
    }
  }

  const ids = new Set(log.flatMap((e) => e.assessments ?? []));
  for (const id of ids) {
    try { assessments.set(id, readAssessment(workspace, id)); } catch (e) {
      if (!assessments.has(id)) throw e;
    }
  }
  for (const a of assessments.values()) {
    const base = ["risk-of-bias", "risk-of-bias", a.id, a.workId, a.outcome];
    for (const change of a.history ?? []) {
      rows.push([...base, change.time, a.reviewer, change.field, JSON.stringify(change.after), "", change.key, JSON.stringify(change.before), "", ""]);
    }
    for (const [key, answer] of Object.entries(a.answers)) {
      if (answer.confirmed) rows.push([...base, answer.confirmed.time, a.reviewer, "confirmed answer", answer.confirmed.value, answer.note, key, answer.confirmed.quote, "", ""]);
    }
    for (const [key, judgement] of Object.entries(a.overrides)) {
      rows.push([...base, a.updated, a.reviewer, "override", judgement.level, judgement.reason, key, "", "", ""]);
    }
  }
  const groups = groupBy(assessments.values(), (a) => JSON.stringify([a.workId, a.outcome, a.tool]));
  for (const group of groups.values()) {
    const [a, b] = group.filter((a) => a.reviewer !== "consensus");
    if (!a || !b || !a.finished || !b.finished) continue;
    const consensus = group.find((a) => a.reviewer === "consensus" && a.finished && a.note.trim());
    const base = ["risk-of-bias", "risk-of-bias", a.id, a.workId, a.outcome, consensus?.updated ?? "", consensus?.reviewer ?? "", "conflict"];
    const compare = compareAssessments(loadTool(a.tool), a, b);
    for (const d of [...compare.disagreements, ...compare.judgements.map((j) => ({ ...j, key: j.domain })),
      ...(compare.overall.a !== compare.overall.b ? [{ ...compare.overall, key: "overall" }] : [])]) {
      rows.push([...base, a.reviewer + "=" + (d.a ?? "") + ", " + b.reviewer + "=" + (d.b ?? ""),
        consensus?.note ?? "open", d.key, consensus?.id ?? "", "", ""]);
    }
  }
  rows.sort((a, b) => String(a[5]).localeCompare(String(b[5])) || Number(a[13] || 0) - Number(b[13] || 0));
  return csv([["tool", "stage", "project", "work", "title or outcome", "date", "reviewer", "event", "decision or after", "reason", "criterion, question or quote", "note or before", "order", "sequence"], ...rows]);
}

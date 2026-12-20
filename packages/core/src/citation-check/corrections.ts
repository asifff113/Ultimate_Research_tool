// Corrections: a label the user changed. One JSON line per change in <workspace>/library/citation-check/labels.jsonl,
// appended and never rewritten, so a new run of the check can never overwrite one. The last line for an id wins;
// a line with an empty label takes the correction back. No sentence of a third party is stored: citing statements
// are kept by an id (a hash), draft pairs by an id made from your own sentence.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { libraryPaths } from "../library/db.ts";
import { flat } from "../grounding/quotes.ts";
import { citationLabelsOf, type CitationCheckKind, type CitationLabel, type CitingItem, type CitingLabel, type DraftFinding, type DraftLabel, type DraftReport } from "./model.ts";

export interface CitationCorrection {
  kind: CitationCheckKind;
  /** The id of the finding (`DraftFinding.id`) or of the citing statement (`CitingItem.id`). */
  id: string;
  /** The label you chose; "" takes an earlier correction back. */
  label: string;
  /** The label the check had given. */
  was: string;
  note: string;
  time: string;
}

export const citationLabelsFile = (workspace: string) => join(libraryPaths(workspace).dir, "citation-check", "labels.jsonl");

/** A short stable id for a text: the same words always give the same id. */
export const citationIdOf = (...parts: string[]) => createHash("sha256").update(parts.map((p) => flat(p)).join("\u0000")).digest("hex").slice(0, 12);

/** The corrections in force (the last line of each id wins), keyed by kind and id. Lines that cannot be read are skipped. */
export function readCitationCorrections(workspace: string): Map<string, CitationCorrection> {
  const file = citationLabelsFile(workspace);
  const out = new Map<string, CitationCorrection>();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const c = JSON.parse(line) as CitationCorrection;
      if ((c.kind !== "draft" && c.kind !== "citing") || typeof c.id !== "string" || typeof c.label !== "string") continue;
      const key = `${c.kind}:${c.id}`;
      if (c.label === "") out.delete(key);
      else out.set(key, c);
    } catch {
      // a damaged line is left alone
    }
  }
  return out;
}

/** Every line ever written, oldest first: the history of your corrections. */
export function citationCorrectionHistory(workspace: string): CitationCorrection[] {
  const file = citationLabelsFile(workspace);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line) as CitationCorrection] : [];
    } catch {
      return [];
    }
  });
}

/** Records a correction. `label` must be one of the labels of the kind, or "" to take the correction back. */
export function recordCitationCorrection(workspace: string, input: { kind: CitationCheckKind; id: string; label: string; was?: string; note?: string }, now: Date = new Date()): CitationCorrection {
  if (input.kind !== "draft" && input.kind !== "citing") throw new Error(`"${input.kind}" is not a kind of label. Use draft or citing.`);
  if (!/^[0-9a-f]{12}$/.test(input.id)) throw new Error(`"${input.id}" is not the id of a finding.`);
  if (input.label !== "" && !citationLabelsOf(input.kind).includes(input.label)) throw new Error(`"${input.label}" is not a label of the ${input.kind} check. Labels: ${citationLabelsOf(input.kind).join(", ")}.`);
  const record: CitationCorrection = { kind: input.kind, id: input.id, label: input.label, was: input.was ?? "", note: (input.note ?? "").slice(0, 500), time: now.toISOString() };
  const file = citationLabelsFile(workspace);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}

/** The report with your corrections on top: each corrected finding shows your label and keeps the check's as `auto`. */
export function applyDraftCorrections(report: DraftReport, corrections: Map<string, CitationCorrection>): DraftReport {
  const findings = report.findings.map((f): DraftFinding => {
    const c = corrections.get(`draft:${f.id}`);
    return c ? { ...f, label: c.label as DraftLabel, correction: { label: c.label as DraftLabel, was: f.auto, time: c.time, note: c.note } } : { ...f, label: f.auto, correction: null };
  });
  return { ...report, findings, coverage: { ...report.coverage, byLabel: countCitationLabels(findings.map((f) => f.label)) } };
}

export function applyCitingCorrections(items: CitingItem[], corrections: Map<string, CitationCorrection>): CitingItem[] {
  return items.map((it): CitingItem => {
    const c = corrections.get(`citing:${it.id}`);
    return c ? { ...it, label: c.label as CitingLabel, correction: { label: c.label as CitingLabel, was: it.auto, time: c.time, note: c.note } } : { ...it, label: it.auto, correction: null };
  });
}

export function countCitationLabels(labels: CitationLabel[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of labels) out[l] = (out[l] ?? 0) + 1;
  return out;
}

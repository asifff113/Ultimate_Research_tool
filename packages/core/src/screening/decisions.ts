// Decisions: who decided what, in which order, and what the record's standing is. The history is only ever
// added to. A record's standing is worked out from it each time, so nothing is stored twice.

import { SCREEN_DECISIONS, isRelevant, screeningScopeOf, type ScreenDecision, type HumanDecision, type ScreeningProject, type Resolution, type ScreenRecord, type Stage, type Via } from "./model.ts";
import { featuresOf, rankUndecided, shuffled, type Ranked } from "./rank.ts";

/** What a record stands at, at one stage. */
export type Standing = "include" | "exclude" | "maybe" | "conflict" | "pending";

export interface Final {
  standing: Standing;
  criterionId?: string;
  reason: string;
  /** A person settled a conflict. */
  resolved: boolean;
  /** The model included or was unsure, and so the record goes on although the humans excluded it. */
  modelOverride: boolean;
}

/** The latest decision of each reviewer, per record. */
export function latestByReviewer(p: ScreeningProject, stage: Stage = p.stage): Map<number, Map<string, HumanDecision>> {
  const out = new Map<number, Map<string, HumanDecision>>();
  for (const d of p.decisions) {
    if (d.stage !== stage) continue;
    let m = out.get(d.recordId);
    if (!m) out.set(d.recordId, (m = new Map()));
    m.set(d.reviewer, d); // later rows replace earlier ones
  }
  return out;
}

const latestResolution = (p: ScreeningProject, stage: Stage) => {
  const m = new Map<number, Resolution>();
  for (const r of p.resolutions) if (r.stage === stage) m.set(r.recordId, r);
  return m;
};

/** The model's latest vote per record at a stage. */
export function latestVotes(p: ScreeningProject, stage: Stage = p.stage) {
  const m = new Map<number, (typeof p.model.votes)[number]>();
  for (const v of p.model.votes) if (v.stage === stage) m.set(v.recordId, v);
  return m;
}

const binary = (d: ScreenDecision) => (isRelevant(d) ? "in" : "out");

/**
 * The standing of every record of the stage.
 * - A settled conflict stands as the person settled it.
 * - With two reviewers, a record waits until both have decided; two exclusions exclude, an include (or maybe) from
 *   either one that the other did not share is a conflict, and include or maybe from both is include or maybe.
 * - When the model reviewer is on, a record the humans exclude still goes on if the model said include or unsure
 *   ("include if either reviewer includes, unsure means include"), and is listed so a person can settle it.
 * Only a human decision can make a record "exclude".
 */
export function finalStandings(p: ScreeningProject, stage: Stage = p.stage): Map<number, Final> {
  const latest = latestByReviewer(p, stage);
  const resolutions = latestResolution(p, stage);
  const votes = p.model.enabled ? latestVotes(p, stage) : new Map();
  const out = new Map<number, Final>();
  for (const r of screeningScopeOf(p, stage)) {
    const res = resolutions.get(r.id);
    if (res) {
      out.set(r.id, { standing: res.decision, ...(res.criterionId ? { criterionId: res.criterionId } : {}), reason: res.reason, resolved: true, modelOverride: false });
      continue;
    }
    const ds = p.reviewers.map((rv) => latest.get(r.id)?.get(rv));
    if (ds.some((d) => !d)) {
      out.set(r.id, { standing: "pending", reason: "", resolved: false, modelOverride: false });
      continue;
    }
    const [a, b] = ds as HumanDecision[];
    let standing: Standing;
    const from: HumanDecision = a!;
    if (!b || binary(a!.decision) === binary(b.decision)) {
      standing = !b ? a!.decision : a!.decision === "include" || b.decision === "include" ? "include" : a!.decision;
    } else standing = "conflict";
    let modelOverride = false;
    const vote = votes.get(r.id);
    if (standing === "exclude" && vote && vote.vote !== "exclude") {
      standing = "include";
      modelOverride = true;
    }
    out.set(r.id, { standing, ...(from.criterionId && standing === "exclude" ? { criterionId: from.criterionId } : {}), reason: standing === "exclude" ? from.reason : "", resolved: false, modelOverride });
  }
  return out;
}

/** True for include and maybe: the record is relevant as far as the stage can tell. */
export const isDecided = (f: Final | undefined): f is Final => !!f && f.standing !== "pending" && f.standing !== "conflict";
export const relevant = (f: Final) => f.standing === "include" || f.standing === "maybe";

export interface DecideInput {
  recordId: number;
  reviewer: string;
  decision: ScreenDecision;
  /** Required for an exclusion: one of the criteria. */
  criterionId?: string;
  via?: Via;
}

/** Adds a decision. An exclusion must name the criterion that is the reason. */
export function decide(p: ScreeningProject, input: DecideInput, now: Date = new Date()): HumanDecision {
  if (!p.reviewers.includes(input.reviewer)) throw new Error(`"${input.reviewer}" is not a reviewer of this project (${p.reviewers.join(", ")}).`);
  if (!SCREEN_DECISIONS.includes(input.decision)) throw new Error(`A decision is include, exclude or maybe, not "${input.decision}".`);
  const scope = new Set(screeningScopeOf(p).map((r) => r.id));
  if (!scope.has(input.recordId)) throw new Error(`Record ${input.recordId} is not part of the ${p.stage} stage.`);
  let criterionId: string | undefined;
  let reason = "";
  if (input.decision === "exclude") {
    const c = p.criteria.find((x) => x.id === input.criterionId);
    if (!c) throw new Error(p.criteria.length ? `Say why: an exclusion needs one of the criteria (${p.criteria.map((x) => x.id).join(", ")}).` : "Add criteria to the project first: an exclusion needs one of them as its reason.");
    criterionId = c.id;
    reason = c.text;
  }
  const mine = p.decisions.filter((d) => d.reviewer === input.reviewer && d.stage === p.stage);
  const before = mine.find((d) => d.recordId === input.recordId);
  const order = before ? before.order : new Set(mine.map((d) => d.recordId)).size + 1;
  const row: HumanDecision = { seq: p.nextSeq++, recordId: input.recordId, reviewer: input.reviewer, stage: p.stage, decision: input.decision, ...(criterionId ? { criterionId } : {}), reason, order, via: input.via ?? "manual", at: now.toISOString() };
  p.decisions.push(row);
  return row;
}

export interface Conflict {
  recordId: number;
  kind: "reviewers" | "model";
  decisions: { reviewer: string; decision: ScreenDecision; criterionId?: string }[];
  /** The model's vote, for a conflict with the model. */
  vote?: string;
  resolved: boolean;
  resolution?: Resolution;
}

/** Records the reviewers disagree about, or where the model's vote kept a human exclusion from standing. */
export function conflictsOf(p: ScreeningProject, stage: Stage = p.stage): Conflict[] {
  const latest = latestByReviewer(p, stage);
  const resolutions = latestResolution(p, stage);
  const votes = p.model.enabled ? latestVotes(p, stage) : new Map();
  const out: Conflict[] = [];
  for (const r of screeningScopeOf(p, stage)) {
    const per = latest.get(r.id);
    const ds = p.reviewers.map((rv) => per?.get(rv));
    if (ds.some((d) => !d)) continue;
    const list = (ds as HumanDecision[]).map((d) => ({ reviewer: d.reviewer, decision: d.decision, ...(d.criterionId ? { criterionId: d.criterionId } : {}) }));
    const res = resolutions.get(r.id);
    const between = list.length === 2 && binary(list[0]!.decision) !== binary(list[1]!.decision);
    const vote = votes.get(r.id);
    const humansExclude = list.every((d) => d.decision === "exclude");
    if (between) out.push({ recordId: r.id, kind: "reviewers", decisions: list, resolved: !!res, ...(res ? { resolution: res } : {}) });
    else if (humansExclude && vote && vote.vote !== "exclude") out.push({ recordId: r.id, kind: "model", decisions: list, vote: vote.vote, resolved: !!res, ...(res ? { resolution: res } : {}) });
  }
  return out;
}

/** A person settles a conflict. The earlier decisions stay in the history. */
export function resolveConflict(p: ScreeningProject, input: { recordId: number; decision: ScreenDecision; criterionId?: string; by: string; note?: string }, now: Date = new Date()): Resolution {
  if (!conflictsOf(p).some((c) => c.recordId === input.recordId)) throw new Error(`Record ${input.recordId} has no conflict to settle.`);
  let criterionId: string | undefined;
  let reason = "";
  if (input.decision === "exclude") {
    const c = p.criteria.find((x) => x.id === input.criterionId);
    if (!c) throw new Error("Excluding needs one of the criteria as the reason.");
    criterionId = c.id;
    reason = c.text;
  }
  const row: Resolution = { seq: p.nextSeq++, recordId: input.recordId, stage: p.stage, decision: input.decision, ...(criterionId ? { criterionId } : {}), reason, by: input.by, note: input.note ?? "", at: now.toISOString() };
  p.resolutions.push(row);
  return row;
}

// ---------- agreement ----------

export interface Agreement {
  /** Records both reviewers have decided. */
  n: number;
  agree: number;
  /** Share of those records on which they agree (maybe counts as include). */
  percent: number | null;
  /** Cohen's kappa on include (with maybe) against exclude. null when it is undefined (no records, or one answer only). */
  kappa: number | null;
  /** Cohen's kappa on the three answers. */
  kappaThree: number | null;
  /** Rows: first reviewer; columns: second. Order: include, maybe, exclude. */
  table: number[][];
}

/** Cohen's kappa of two lists of labels of the same length: (po - pe) / (1 - pe). */
export function cohenKappa(a: string[], b: string[]): number | null {
  const n = a.length;
  if (!n || n !== b.length) return null;
  const labels = [...new Set([...a, ...b])];
  const po = a.filter((x, i) => x === b[i]).length / n;
  const pe = labels.reduce((s, l) => s + (a.filter((x) => x === l).length / n) * (b.filter((x) => x === l).length / n), 0);
  if (pe === 1) return po === 1 ? null : 0; // everyone said the same thing: kappa is not defined
  return (po - pe) / (1 - pe);
}

export function agreement(p: ScreeningProject, stage: Stage = p.stage): Agreement | null {
  if (p.reviewers.length !== 2) return null;
  const latest = latestByReviewer(p, stage);
  const pairs: [ScreenDecision, ScreenDecision][] = [];
  for (const m of latest.values()) {
    const a = m.get(p.reviewers[0]!);
    const b = m.get(p.reviewers[1]!);
    if (a && b) pairs.push([a.decision, b.decision]);
  }
  const order = ["include", "maybe", "exclude"];
  const table = order.map(() => order.map(() => 0));
  for (const [a, b] of pairs) table[order.indexOf(a)]![order.indexOf(b)]!++;
  const agree = pairs.filter(([a, b]) => binary(a) === binary(b)).length;
  return {
    n: pairs.length,
    agree,
    percent: pairs.length ? agree / pairs.length : null,
    kappa: cohenKappa(pairs.map(([a]) => binary(a)), pairs.map(([, b]) => binary(b))),
    kappaThree: cohenKappa(pairs.map(([a]) => a), pairs.map(([, b]) => b)),
    table,
  };
}

// ---------- what to show next ----------

export interface NextRecord {
  record: ScreenRecord;
  /** The place it will have among this reviewer's decisions. */
  order: number;
  score: number;
  via: Via;
}

/** The labels this reviewer's order is learned from, in the order the decisions were made. */
function labelsFor(p: ScreeningProject, reviewer: string, stage: Stage): [number, 1 | 0][] {
  const latest = latestByReviewer(p, stage);
  const out = new Map<number, 1 | 0>();
  for (const d of p.decisions) {
    if (d.stage !== stage || out.has(d.recordId)) continue;
    // Without blinding the other reviewer's decisions teach too; with it, only the reviewer's own.
    const from = d.reviewer === reviewer ? latest.get(d.recordId)?.get(reviewer) : p.blind ? undefined : latest.get(d.recordId)?.get(d.reviewer);
    if (from) out.set(d.recordId, isRelevant(from.decision) ? 1 : 0);
  }
  return [...out];
}

/**
 * The next records for one reviewer, best first. An open stop check comes first (its sample is shown in the random
 * order it was drawn in), then the active-learning order. `count` records are returned.
 */
export function nextRecords(p: ScreeningProject, reviewer: string, count = 1): NextRecord[] {
  if (!p.reviewers.includes(reviewer)) throw new Error(`"${reviewer}" is not a reviewer of this project.`);
  const stage = p.stage;
  const scope = screeningScopeOf(p, stage);
  const latest = latestByReviewer(p, stage);
  const decidedByMe = (id: number) => latest.get(id)?.has(reviewer) ?? false;
  const settled = latestResolution(p, stage);
  const byId = new Map(scope.map((r) => [r.id, r]));
  const done = new Set(p.decisions.filter((d) => d.stage === stage && d.reviewer === reviewer).map((d) => d.recordId));
  const queue: NextRecord[] = [];
  const order = () => done.size + queue.length + 1;
  const open = openCheck(p);
  if (open) {
    for (const id of open.sample) {
      if (queue.length >= count) break;
      if (!decidedByMe(id) && !settled.has(id) && byId.has(id)) queue.push({ record: byId.get(id)!, order: order(), score: 0, via: "stop-check" });
    }
    if (queue.length) return queue;
  }
  const ranked: Ranked[] = rankUndecided({ records: scope.filter((r) => !decidedByMe(r.id)), features: featuresOf(p), labelled: labelsFor(p, reviewer, stage), seed: p.seed, });
  for (const x of ranked) {
    if (queue.length >= count) break;
    queue.push({ record: byId.get(x.id)!, order: order(), score: x.score, via: x.source });
  }
  return queue;
}

/** The sample of the stop check that is being screened, if any: drawn, and not yet fully decided. */
export function openCheck(p: ScreeningProject) {
  const check = p.stopChecks.filter((c) => c.stage === p.stage).at(-1);
  if (!check) return null;
  const standing = finalStandings(p);
  return check.sample.some((id) => !isDecided(standing.get(id))) ? check : null;
}

/** A random sample of the records with a model vote of "exclude", for a person to check. */
export function modelExclusionSample(p: ScreeningProject, n = 20, stage: Stage = p.stage): ScreenRecord[] {
  const votes = latestVotes(p, stage);
  const excluded = screeningScopeOf(p, stage).filter((r) => votes.get(r.id)?.vote === "exclude");
  return shuffled(excluded, p.seed + 7919 + p.model.votes.length).slice(0, n);
}

/**
 * Moves to the full-text stage. The records carried forward are those that stand at include or maybe ("maybe counts
 * as include for the next stage"). Every record needs a settled answer first; the title-and-abstract decisions stay.
 */
export function startFullText(p: ScreeningProject): { carried: number } {
  if (p.stage !== "title-abstract") throw new Error("The project is already at the full-text stage.");
  const standing = finalStandings(p);
  const open = p.records.filter((r) => !isDecided(standing.get(r.id))).length;
  if (open) throw new Error(`${open} records have no settled answer yet (a decision from every reviewer, and no open conflict).`);
  p.carried = p.records.filter((r) => relevant(standing.get(r.id)!)).map((r) => r.id);
  p.stage = "full-text";
  return { carried: p.carried.length };
}

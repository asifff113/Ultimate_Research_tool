// Where a project stands: progress, the stopping test, conflicts, agreement and PRISMA counts. Pure.

import { evaluateCheck, suggestedSampleSize, type CheckResult } from "./check.ts";
import { agreement, conflictsOf, finalStandings, isDecided, latestByReviewer, latestVotes, modelExclusionSample, openCheck, relevant, type Agreement, type Conflict } from "./decisions.ts";
import { prismaCounts, type PrismaResult } from "./prisma.ts";
import { screeningScopeOf, type Calibration, type ScreeningProject, type ScreenRecord, type Stage } from "./model.ts";
import { SEED_SIZE } from "./rank.ts";
import { irrelevantInARow, quasiSampling, sampleStartThreshold, type StopTestResult } from "./stopping.ts";

const pct = (x: number) => `${Math.floor(x * 1000 + 1e-9) / 10}%`;

export interface StopStatus {
  target: number;
  confidence: number;
  /** True only when a stop check has passed the hypergeometric test. */
  canStop: boolean;
  message: string;
  /** The test that passed, with the risk left over. */
  passed: StopTestResult | null;
  /** The latest stop check, open or finished. */
  check: { id: number; size: number; decided: number; waiting: string | null; test: StopTestResult | null } | null;
  /** The smallest sample that would pass if none of it were relevant. */
  suggestedSample: { size: number; remaining: number } | null;
  /** The ranked-list heuristic of the paper: says when the real sample is worth drawing. It is not a guarantee. */
  quasi: { pMin: number; startSampling: boolean } | null;
  /** Rules of thumb that carry no guarantee. */
  warnings: string[];
}

export interface ScreeningStatus {
  id: string;
  title: string;
  stage: Stage;
  reviewers: string[];
  blind: boolean;
  /** The stage is blind and not finished, so the other reviewer's results are hidden from `viewer`. */
  blinded: boolean;
  records: number;
  /** Records with one settled answer. */
  screened: number;
  pending: number;
  include: number;
  maybe: number;
  exclude: number;
  conflicts: Conflict[] | null;
  progress: { reviewer: string; decided: number }[];
  agreement: Agreement | null;
  stop: StopStatus;
  model: { enabled: boolean; calibration: Calibration | null; votes: number; exclusions: number; modelOverrides: number; warning: string };
  prisma: PrismaResult;
}

const sentenceOf = (t: StopTestResult, target: number, confidence: number) =>
  `You can stop: recall ≥ ${pct(target)} with ${pct(confidence)} confidence (p = ${t.p < 0.0001 ? "<0.0001" : t.p.toFixed(4)}). About ${t.unseenExpected} relevant records may still be unseen; at most ${t.unseenMax} at this confidence, so recall is at least ${pct(t.recallLower)}.`;

export function stopStatus(p: ScreeningProject): StopStatus {
  const base = { target: p.target, confidence: p.confidence };
  const standing = finalStandings(p);
  const scope = screeningScopeOf(p);
  const checks = p.stopChecks.filter((c) => c.stage === p.stage).map((c) => evaluateCheck(p, c));
  const passed = [...checks].reverse().find((c) => c.test?.passed) ?? null;
  const latest: CheckResult | undefined = checks.at(-1);
  // Screened records in the order they were first decided: the history the heuristic looks at.
  const first: number[] = [];
  for (const d of p.decisions) if (d.stage === p.stage && !first.includes(d.recordId)) first.push(d.recordId);
  const history = first.filter((id) => isDecided(standing.get(id))).map((id) => relevant(standing.get(id)!));
  const q = quasiSampling(history, scope.length, p.target, p.confidence);
  const row = irrelevantInARow(history);
  const warnings: string[] = [];
  if (row >= 20) warnings.push(`The last ${row} records you screened were all irrelevant. That is a rule of thumb, not a test: it gives no guarantee about recall.`);
  const open = openCheck(p);
  const left = scope.filter((r) => !isDecided(standing.get(r.id))).length;
  let message: string;
  if (passed?.test) message = sentenceOf(passed.test, passed.check.target, passed.check.confidence);
  else if (!left) message = "Every record is screened.";
  else if (open) message = "Screen the records of the stop check, then the test runs.";
  else if (latest?.test) message = `The last stop check did not show recall ≥ ${pct(p.target)} with ${pct(p.confidence)} confidence (p = ${latest.test.p.toFixed(4)}). Keep screening: nothing says you can stop.`;
  else message = `Keep screening. Nothing yet says you can stop: that needs a stop check (a random sample of the ${left} unscreened records) that passes the test.`;
  const suggestion = !left || open || !history.length ? null : suggestedSampleSize(p);
  return {
    ...base,
    canStop: !!passed?.test,
    message,
    passed: passed?.test ?? null,
    check: latest ? { id: latest.check.id, size: latest.check.sample.length, decided: latest.check.sample.filter((id) => isDecided(standing.get(id))).length, waiting: latest.waiting, test: latest.test } : null,
    suggestedSample: suggestion ? { size: suggestion.size, remaining: suggestion.remaining } : null,
    quasi: q ? { pMin: q.pMin, startSampling: q.pMin < sampleStartThreshold(p.confidence) && history.length >= SEED_SIZE } : null,
    warnings,
  };
}

export function screeningStatus(p: ScreeningProject, o: { viewer?: string } = {}): ScreeningStatus {
  const standing = finalStandings(p);
  const scope = screeningScopeOf(p);
  const latest = latestByReviewer(p);
  const count = (s: string) => scope.filter((r) => standing.get(r.id)?.standing === s).length;
  const finished = scope.length > 0 && scope.every((r) => p.reviewers.every((rv) => latest.get(r.id)?.has(rv)));
  const blinded = p.blind && p.reviewers.length === 2 && !finished && !!o.viewer;
  const votes = latestVotes(p);
  const cal = p.model.calibration;
  const status: ScreeningStatus = {
    id: p.id,
    title: p.title,
    stage: p.stage,
    reviewers: p.reviewers,
    blind: p.blind,
    blinded,
    records: scope.length,
    screened: scope.filter((r) => isDecided(standing.get(r.id))).length,
    pending: count("pending"),
    include: count("include"),
    maybe: count("maybe"),
    exclude: count("exclude"),
    conflicts: conflictsOf(p),
    progress: p.reviewers.map((rv) => ({ reviewer: rv, decided: scope.filter((r) => latest.get(r.id)?.has(rv)).length })),
    agreement: agreement(p),
    stop: stopStatus(p),
    model: {
      enabled: p.model.enabled,
      calibration: cal,
      votes: scope.filter((r) => votes.has(r.id)).length,
      exclusions: scope.filter((r) => votes.get(r.id)?.vote === "exclude").length,
      modelOverrides: scope.filter((r) => standing.get(r.id)?.modelOverride).length,
      warning: cal && cal.sensitivity !== null && cal.sensitivity < 0.95 ? `The model kept only ${pct(cal.sensitivity)} of the records you included (${cal.n} compared). Records it would exclude may be relevant: check its sample.` : "",
    },
    prisma: prismaCounts(p),
  };
  if (!blinded) return status;
  // Two reviewers screening blind: what they decided, and what follows from it, stays hidden until both are done.
  return {
    ...status,
    include: 0,
    maybe: 0,
    exclude: 0,
    screened: 0,
    pending: scope.length,
    conflicts: null,
    agreement: null,
    stop: { ...status.stop, canStop: false, passed: null, check: null, suggestedSample: null, quasi: null, warnings: [], message: "Hidden while the two reviewers are screening blind. It appears when both have decided every record." },
  };
}

/** The records of the project as the screen shows them: title, abstract, and what is decided. */
export function recordView(p: ScreeningProject, id: number): { record: ScreenRecord; decisions: { reviewer: string; decision: string; reason: string; at: string }[]; vote: { vote: string; quote: string; reason: string } | null } {
  const record = p.records.find((r) => r.id === id);
  if (!record) throw new Error(`There is no record ${id}.`);
  const v = latestVotes(p).get(id);
  return {
    record,
    decisions: p.decisions.filter((d) => d.recordId === id && d.stage === p.stage).map((d) => ({ reviewer: d.reviewer, decision: d.decision, reason: d.reason, at: d.at })),
    vote: v ? { vote: v.vote, quote: v.quote, reason: v.reason } : null,
  };
}

export { modelExclusionSample };

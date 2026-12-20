// The stop check: draw a random sample of the records not yet screened, have a human screen it, then run the
// hypergeometric test (stopping.ts). "You can stop" is said only when that test passes, with the risk left over.

import { finalStandings, isDecided, relevant, openCheck } from "./decisions.ts";
import { type ScreeningProject, type StopCheck, screeningScopeOf } from "./model.ts";
import { shuffled } from "./rank.ts";
import { sampleSizeFor, stopTest, type StopTestResult } from "./stopping.ts";

export interface CheckResult {
  check: StopCheck;
  /** The sample has not been fully screened, or a conflict is unsettled: the test is not run yet. */
  waiting: string | null;
  test: StopTestResult | null;
}

/** Records the humans had settled before the sample (the part ranked by the classifier), and how many of them are relevant now. */
function alCounts(p: ScreeningProject, check: StopCheck) {
  const standing = finalStandings(p, check.stage);
  let rho = 0;
  for (const id of check.alIds) {
    const f = standing.get(id);
    if (!isDecided(f)) return { rho: 0, unsettled: true };
    if (relevant(f)) rho++;
  }
  return { rho, unsettled: false };
}

/** Runs the test for a check, once its sample and the records before it are all decided and settled. */
export function evaluateCheck(p: ScreeningProject, check: StopCheck): CheckResult {
  const standing = finalStandings(p, check.stage);
  const open = check.sample.filter((id) => !isDecided(standing.get(id))).length;
  if (open) return { check, waiting: `${open} of the ${check.sample.length} records of the sample still need a decision or a settled conflict.`, test: null };
  const al = alCounts(p, check);
  if (al.unsettled) return { check, waiting: "A record screened before the sample has an unsettled conflict.", test: null };
  const k = check.sample.filter((id) => relevant(standing.get(id)!)).length;
  return { check, waiting: null, test: stopTest({ N: check.remaining, n: check.sample.length, k, rhoAL: al.rho, target: check.target, confidence: check.confidence }) };
}

/** The sample size that would pass if none of the sampled records is relevant, for the project as it stands. */
export function suggestedSampleSize(p: ScreeningProject): { size: number; remaining: number; rhoAL: number } {
  const standing = finalStandings(p);
  const decided = screeningScopeOf(p).filter((r) => isDecided(standing.get(r.id)));
  const rhoAL = decided.filter((r) => relevant(standing.get(r.id)!)).length;
  const remaining = screeningScopeOf(p).length - decided.length;
  return { size: sampleSizeFor({ N: remaining, rhoAL, target: p.target, confidence: p.confidence }), remaining, rhoAL };
}

/**
 * Draws the random sample (fixed by the project's seed) from the records nobody has settled. With no size given, the
 * smallest sample that passes when none of it is relevant. Everything screened so far is the active-learning part.
 */
export function drawStopCheck(p: ScreeningProject, opts: { size?: number } = {}, now: Date = new Date()): StopCheck {
  if (openCheck(p)) throw new Error("A stop check is already open: screen its records first.");
  const standing = finalStandings(p);
  const scope = screeningScopeOf(p);
  if (scope.some((r) => standing.get(r.id)?.standing === "conflict")) throw new Error("Settle the conflicts first: the test needs every screened record to have one answer.");
  const decided = scope.filter((r) => isDecided(standing.get(r.id)));
  const rest = scope.filter((r) => !isDecided(standing.get(r.id)));
  if (!rest.length) throw new Error("Every record is already screened: there is nothing left to check.");
  if (!decided.length) throw new Error("Screen some records first.");
  const suggestion = suggestedSampleSize(p);
  const size = opts.size ?? suggestion.size;
  if (!Number.isInteger(size) || size < 1 || size > rest.length) throw new Error(`The sample must be between 1 and ${rest.length} records.`);
  const id = p.stopChecks.length + 1;
  const check: StopCheck = {
    id,
    stage: p.stage,
    drawn: now.toISOString(),
    alIds: decided.map((r) => r.id),
    sample: shuffled(rest.map((r) => r.id), p.seed + 1000 * id).slice(0, size),
    remaining: rest.length,
    target: p.target,
    confidence: p.confidence,
  };
  p.stopChecks.push(check);
  return check;
}

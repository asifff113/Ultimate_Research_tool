// Simulation for benchmarking: replay a labelled dataset (title, abstract, label) through the same active-learning
// order as the screen, with the labels standing in for the human. Reports the work saved at 95% recall (WSS@95)
// and where the stopping test fires. The datasets are the user's own (SYNERGY, for example); none is in the repository.

import { featurize, rankUndecided, shuffled, SEED_SIZE } from "./rank.ts";
import { quasiSampling, sampleSizeFor, sampleStartThreshold, stopTest, type StopTestResult } from "./stopping.ts";

export interface LabelledRecord {
  title: string;
  abstract: string;
  label: boolean;
}

export interface SimOptions {
  seed?: number;
  target?: number;
  confidence?: number;
  /** Records screened between two retrainings (default: 10, or 0.5% of the records for large sets). */
  batch?: number;
  seedSize?: number;
}

export interface SimCheck {
  /** Records screened (by the classifier's order) when the sample was drawn. */
  screened: number;
  sample: number;
  relevantInSample: number;
  test: StopTestResult;
}

export interface SimResult {
  records: number;
  relevant: number;
  /** Records screened when 95% (the target) of the relevant records were found, in the active-learning order alone. */
  screenedAtTarget: number | null;
  /** Work saved over sampling at the target recall: (N - n) / N - (1 - target). null when nothing is relevant. */
  wss: number | null;
  /** Recall after each share of the records screened: [screened, recall]. About 100 points. */
  curve: [number, number][];
  stop: {
    /** The test passed at some check. */
    fired: boolean;
    /** Records screened (including the sample) when it passed; null if it never did. */
    screened: number | null;
    recall: number | null;
    /** (N - screened) / N at that point. */
    workSaved: number | null;
    checks: SimCheck[];
  };
}

/** The share of relevant records found after each record, in the order screened. */
function walk(records: LabelledRecord[], o: Required<SimOptions>, withStop: boolean) {
  const n = records.length;
  const features = featurize(records.map((r) => `${r.title}\n${r.abstract}`));
  const all = records.map((_, i) => ({ id: i + 1, title: "", abstract: "", authors: [], year: "", doi: "" }));
  const total = records.filter((r) => r.label).length;
  const labelled: [number, 1 | 0][] = [];
  const history: boolean[] = [];
  const seen = new Set<number>();
  const foundAfter: number[] = []; // foundAfter[i] = relevant among the first i+1 screened
  const checks: SimCheck[] = [];
  let found = 0;
  let lastCheck = 0;
  let fired: { screened: number; recall: number } | null = null;
  const take = (id: number, record: boolean) => {
    seen.add(id);
    labelled.push([id, record ? 1 : 0]);
    history.push(record);
    if (record) found++;
    foundAfter.push(found);
  };
  while (seen.size < n && !fired) {
    const open = all.filter((r) => !seen.has(r.id));
    const ranked = rankUndecided({ records: open, features, labelled, seed: o.seed, retrainEvery: o.batch, seedSize: o.seedSize });
    const stepSize = ranked[0]?.source === "random-sample" ? Math.max(1, Math.min(o.batch, o.seedSize - labelled.length)) : o.batch;
    for (const x of ranked.slice(0, stepSize)) take(x.id, records[x.id - 1]!.label);
    if (!withStop || seen.size - lastCheck < Math.max(o.batch, Math.ceil(n * 0.02)) || seen.size >= n || seen.size < o.seedSize) continue;
    const q = quasiSampling(history, n, o.target, o.confidence);
    if (!q || q.pMin >= sampleStartThreshold(o.confidence)) continue;
    // The test needs a random sample of what is left, whatever the classifier thinks of it.
    lastCheck = seen.size;
    const remaining = n - seen.size;
    const size = sampleSizeFor({ N: remaining, rhoAL: found, target: o.target, confidence: o.confidence });
    const sample = shuffled(all.filter((r) => !seen.has(r.id)).map((r) => r.id), o.seed + 1000 * (checks.length + 1)).slice(0, size);
    const k = sample.filter((id) => records[id - 1]!.label).length;
    const test = stopTest({ N: remaining, n: size, k, rhoAL: found, target: o.target, confidence: o.confidence });
    checks.push({ screened: seen.size, sample: size, relevantInSample: k, test });
    for (const id of sample) take(id, records[id - 1]!.label);
    if (test.passed) fired = { screened: seen.size, recall: total ? found / total : 1 };
  }
  return { foundAfter, checks, fired, total };
}

export function simulateScreening(records: LabelledRecord[], opts: SimOptions = {}): SimResult {
  if (records.length < 2) throw new Error("A simulation needs at least two records.");
  const n = records.length;
  const o: Required<SimOptions> = { seed: opts.seed ?? 42, target: opts.target ?? 0.95, confidence: opts.confidence ?? 0.95, batch: opts.batch ?? (n > 4000 ? Math.ceil(n / 200) : 10), seedSize: opts.seedSize ?? SEED_SIZE };
  const plain = walk(records, o, false);
  const total = plain.total;
  const need = Math.ceil(total * o.target - 1e-9);
  const at = total ? plain.foundAfter.findIndex((f) => f >= need) + 1 : 0;
  const step = Math.max(1, Math.floor(n / 100));
  const curve: [number, number][] = [];
  for (let i = step; i <= n; i += step) curve.push([i, total ? plain.foundAfter[i - 1]! / total : 1]);
  if (curve.at(-1)?.[0] !== n) curve.push([n, total ? 1 : 1]);
  const stopped = walk(records, o, true);
  return {
    records: n,
    relevant: total,
    screenedAtTarget: total ? at : null,
    wss: total ? (n - at) / n - (1 - o.target) : null,
    curve,
    stop: {
      fired: !!stopped.fired,
      screened: stopped.fired?.screened ?? null,
      recall: stopped.fired?.recall ?? null,
      workSaved: stopped.fired ? (n - stopped.fired.screened) / n : null,
      checks: stopped.checks,
    },
  };
}

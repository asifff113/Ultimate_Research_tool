// The active-learning order. Records are turned into TF-IDF vectors (single words and pairs of neighbouring
// words) and a naive Bayes classifier, written here, learns from the decisions made so far. Records nobody has
// decided are shown highest score first. Nothing is excluded: a low score only means "later".

import type { ScreeningProject, ScreenRecord } from "./model.ts";
import { recordText } from "./model.ts";

/** A small deterministic random generator (mulberry32), so a seed gives the same sample every time. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled copy (Fisher-Yates) that depends only on the seed. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const a = [...items];
  const next = rng(seed);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const STOP = new Set(
  "a about above after again all also am an and any are as at be because been before being between both but by can could did do does doing during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no nor not of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up us very was we were what when where which while who whom why will with would you your".split(" "),
);

/** Lower-case words and pairs of neighbouring words, without the very common ones. */
export function tokens(text: string): string[] {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  const out = [...words];
  for (let i = 0; i + 1 < words.length; i++) out.push(`${words[i]} ${words[i + 1]}`);
  return out;
}

export interface Features {
  /** One sparse vector per record, in the order of the records given. */
  index: Int32Array[];
  value: Float64Array[];
  size: number;
}

/** TF-IDF vectors (sublinear term frequency, smoothed idf, unit length). Words in one record only are dropped when there are 20 records or more. */
export function featurize(texts: string[]): Features {
  const counts = texts.map((t) => {
    const m = new Map<string, number>();
    for (const tok of tokens(t)) m.set(tok, (m.get(tok) ?? 0) + 1);
    return m;
  });
  const df = new Map<string, number>();
  for (const m of counts) for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const minDf = texts.length >= 20 ? 2 : 1;
  const vocab = [...df].filter(([, d]) => d >= minDf).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 30000);
  const id = new Map(vocab.map(([t], i) => [t, i]));
  const n = texts.length;
  const index: Int32Array[] = [];
  const value: Float64Array[] = [];
  for (const m of counts) {
    const row: [number, number][] = [];
    for (const [t, c] of m) {
      const j = id.get(t);
      if (j !== undefined) row.push([j, (1 + Math.log(c)) * (Math.log((1 + n) / (1 + df.get(t)!)) + 1)]);
    }
    row.sort((a, b) => a[0] - b[0]);
    const norm = Math.sqrt(row.reduce((s, [, v]) => s + v * v, 0)) || 1;
    index.push(Int32Array.from(row.map(([j]) => j)));
    value.push(Float64Array.from(row.map(([, v]) => v / norm)));
  }
  return { index, value, size: vocab.length };
}

/**
 * Naive Bayes on the TF-IDF weights: the score of a record is the sum, over its words, of weight times
 * log(how much more often the word is in relevant records than in irrelevant ones). Higher = more like what you included.
 * `labels[i]` is 1 (relevant), 0 (not) or -1 (no decision yet).
 */
export function scoreRecords(f: Features, labels: ArrayLike<number>, alpha = 1): Float64Array {
  const pos = new Float64Array(f.size);
  const neg = new Float64Array(f.size);
  let posTotal = 0;
  let negTotal = 0;
  for (let i = 0; i < f.index.length; i++) {
    const y = labels[i]!;
    if (y < 0) continue;
    const target = y === 1 ? pos : neg;
    const idx = f.index[i]!;
    const val = f.value[i]!;
    for (let t = 0; t < idx.length; t++) {
      target[idx[t]!]! += val[t]!;
      if (y === 1) posTotal += val[t]!;
      else negTotal += val[t]!;
    }
  }
  const llr = new Float64Array(f.size);
  for (let j = 0; j < f.size; j++) llr[j] = Math.log((pos[j]! + alpha) / (posTotal + alpha * f.size)) - Math.log((neg[j]! + alpha) / (negTotal + alpha * f.size));
  const out = new Float64Array(f.index.length);
  for (let i = 0; i < out.length; i++) {
    const idx = f.index[i]!;
    const val = f.value[i]!;
    let s = 0;
    for (let t = 0; t < idx.length; t++) s += val[t]! * llr[idx[t]!]!;
    out[i] = s;
  }
  return out;
}

// The vectors of a project are rebuilt only when its records change.
let cache: { key: string; features: Features } | null = null;
export function featuresOf(p: Pick<ScreeningProject, "id" | "records">): Features {
  const key = `${p.id}:${p.records.length}:${p.records[0]?.title ?? ""}:${p.records.at(-1)?.title ?? ""}`;
  if (cache?.key !== key) cache = { key, features: featurize(p.records.map(recordText)) };
  return cache.features;
}

export const SEED_SIZE = 10;
export const RETRAIN_EVERY = 5;

export interface RankInput {
  /** The records to put in order (the caller leaves out the ones this reviewer has decided). A record id is its row in `features` plus one. */
  records: ScreenRecord[];
  features: Features;
  /** Record id → 1 relevant, 0 not, for the records with a decision, in the order the decisions were made. */
  labelled: [number, 1 | 0][];
  seed: number;
  retrainEvery?: number;
  seedSize?: number;
}

export interface Ranked {
  id: number;
  score: number;
  source: "ranked" | "random-sample";
}

/**
 * Every record without a decision, in the order to show them. Until `seedSize` decisions exist with at least one
 * of each kind, the order is a random sample (fixed by the seed). After that the classifier is trained on the
 * decisions up to the last multiple of `retrainEvery`, and the highest score comes first.
 */
export function rankUndecided(o: RankInput): Ranked[] {
  const every = o.retrainEvery ?? RETRAIN_EVERY;
  const used = o.labelled.slice(0, Math.floor(o.labelled.length / every) * every);
  const position = new Map(shuffled(o.records.map((r) => r.id), o.seed).map((id, i) => [id, i]));
  const open = o.records;
  const positives = used.filter(([, y]) => y === 1).length;
  if (used.length < (o.seedSize ?? SEED_SIZE) || positives === 0 || positives === used.length) {
    // The first records are a random sample, so the classifier has both kinds to learn from.
    return open.map((r) => ({ id: r.id, score: 0, source: "random-sample" as const })).sort((a, b) => position.get(a.id)! - position.get(b.id)!);
  }
  // A record id is its place in the project plus one, which is also its row in the features.
  const labels = new Int8Array(o.features.index.length).fill(-1);
  for (const [id, y] of used) labels[id - 1] = y;
  const scores = scoreRecords(o.features, labels);
  return open
    .map((r) => ({ id: r.id, score: scores[r.id - 1]!, source: "ranked" as const }))
    .sort((a, b) => b.score - a.score || position.get(a.id)! - position.get(b.id)!);
}

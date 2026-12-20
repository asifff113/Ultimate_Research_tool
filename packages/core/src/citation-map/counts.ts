// The counting behind the map. Pure functions over reference lists: a "list" is the ids a paper cites.
// Nothing here knows OpenAlex or the network.

/** Paper id -> the ids it cites. */
export type Lists = Map<string, readonly string[]>;

export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const splitPair = (key: string): [string, string] => key.split("|") as [string, string];

/**
 * Co-citation: for each pair of works, in how many papers' lists both appear. With `within`, only pairs
 * of works in that set are counted. Pairs below `minCount` are left out.
 */
export function cocitationCounts(lists: Lists, within?: ReadonlySet<string>, minCount = 1): Map<string, number> {
  const counts = new Map<string, number>();
  for (const list of lists.values()) {
    const ids = [...new Set(within ? list.filter((id) => within.has(id)) : list)].sort();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) counts.set(`${ids[i]}|${ids[j]}`, (counts.get(`${ids[i]}|${ids[j]}`) ?? 0) + 1);
  }
  return minCount > 1 ? new Map([...counts].filter(([, c]) => c >= minCount)) : counts;
}

/**
 * Bibliographic coupling: for each pair of papers, how many references their lists share. With `among`,
 * only papers in that set are compared. Pairs below `minCount` are left out.
 */
export function couplingCounts(lists: Lists, among?: ReadonlySet<string>, minCount = 1): Map<string, number> {
  const citedBy = new Map<string, string[]>(); // reference -> the papers that list it
  for (const [paper, list] of lists) {
    if (among && !among.has(paper)) continue;
    for (const ref of new Set(list)) citedBy.set(ref, [...(citedBy.get(ref) ?? []), paper]);
  }
  const counts = new Map<string, number>();
  for (const papers of citedBy.values()) {
    papers.sort();
    for (let i = 0; i < papers.length; i++) for (let j = i + 1; j < papers.length; j++) counts.set(`${papers[i]}|${papers[j]}`, (counts.get(`${papers[i]}|${papers[j]}`) ?? 0) + 1);
  }
  return minCount > 1 ? new Map([...counts].filter(([, c]) => c >= minCount)) : counts;
}

export interface CitedTogether {
  id: string;
  /** Papers whose list has this work and at least one seed. */
  count: number;
  /** For each seed it appears with: in how many papers. */
  seeds: Record<string, number>;
}

/**
 * The works (other than the seeds) cited together with the seeds. For each paper whose list has seeds
 * in it, every other work of the list is "cited together" with each of those seeds. Most papers first,
 * ties by id.
 */
export function citedTogether(lists: Lists, seeds: ReadonlySet<string>): CitedTogether[] {
  const found = new Map<string, CitedTogether>();
  for (const list of lists.values()) {
    const unique = [...new Set(list)];
    const withSeeds = unique.filter((id) => seeds.has(id));
    if (!withSeeds.length) continue;
    for (const id of unique) {
      if (seeds.has(id)) continue;
      const item = found.get(id) ?? { id, count: 0, seeds: {} };
      item.count++;
      for (const s of withSeeds) item.seeds[s] = (item.seeds[s] ?? 0) + 1;
      found.set(id, item);
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
}

/** Coupling counts for the pairs that have an `anchor` (a seed) in them: cheap even when many papers were read. */
export function couplingWith(lists: Lists, anchors: ReadonlySet<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const a of anchors) {
    const mine = lists.get(a);
    if (!mine) continue;
    const refs = new Set(mine);
    for (const [paper, list] of lists) {
      if (paper === a) continue;
      let shared = 0;
      for (const r of new Set(list)) if (refs.has(r)) shared++;
      if (shared) counts.set(pairKey(a, paper), shared);
    }
  }
  return counts;
}

// From what was fetched to the map: counts, the list "often cited together, not in your library", the timeline,
// the nodes drawn and their positions. `analyse` is pure (no network, no files): the same records give the
// same map. `buildCitationMap` does the fetching (or reads the cache) and calls it.

import { forceLayout, layeredLayout, makeGraph, modularity, modularityClusters, type Graph } from "../graph/index.ts";
import { squashTitle } from "../scholar.ts";
import type { Library } from "../library/index.ts";
import { citedTogether, cocitationCounts, couplingCounts, couplingWith, pairKey, splitPair, type Lists } from "./counts.ts";
import { DEFAULT_CAP, fetchSeed, fetchWorks, type MapFetchOptions } from "./fetch.ts";
import type { CitationMap, MapCoverage, MapEdgeKind, MapDefinition, MapEdge, MapNode, MapWork, SeedRecord, TimelineYear, TogetherWork } from "./model.ts";

export interface LibraryKeys {
  dois: Set<string>;
  titles: Set<string>;
}

/** What identifies works already in the library: their DOIs and (for titles of three words or more) their titles. */
export function libraryKeys(works: { doi?: string; title?: string }[]): LibraryKeys {
  const keys: LibraryKeys = { dois: new Set(), titles: new Set() };
  for (const w of works) {
    if (w.doi) keys.dois.add(w.doi.trim().toLowerCase());
    const t = squashTitle(w.title ?? "");
    if (t.split(" ").length >= 3) keys.titles.add(t);
  }
  return keys;
}

export const inLibrary = (w: Pick<MapWork, "doi" | "title">, keys: LibraryKeys): boolean => (!!w.doi && keys.dois.has(w.doi)) || keys.titles.has(squashTitle(w.title));

export interface AnalyseOptions {
  /** Most nodes drawn, seeds included (default 120). */
  maxNodes?: number;
  /** Co-citation edges below this count are not drawn (default 2). */
  minCocitation?: number;
  /** Coupling edges below this count are not drawn (default 2). */
  minCoupling?: number;
  /** A work is "cited together" with the seeds from this many papers on (default 2). */
  minTogether?: number;
  /** Most works in the "not in your library" list (default 20). */
  listLimit?: number;
  /** Most co-citation ties, and most coupling ties, drawn: the strongest are kept (default: three for every node drawn). */
  maxTies?: number;
  /** Which works are in the library. */
  library?: LibraryKeys;
  /** Seed of the network layout (default 1). */
  layoutSeed?: number;
  title?: string;
  id?: string;
}

const DEFAULTS = { maxNodes: 120, minCocitation: 2, minCoupling: 2, minTogether: 2, listLimit: 20 };

/** "Surname 2019": the label of a node. */
export function shortLabel(w: Pick<MapWork, "authors" | "year" | "title">): string {
  const first = w.authors[0]?.trim().split(/\s+/).pop();
  const who = first ? `${first}${w.authors.length > 1 ? " et al." : ""}` : w.title.slice(0, 24);
  return `${who} ${w.year ?? "n.d."}`;
}

/** Ids of works cited together with the seeds that have no details in the records yet (the most cited together first). */
export function needDetails(records: SeedRecord[], opts: AnalyseOptions = {}): string[] {
  const o = { ...DEFAULTS, ...opts };
  const known = new Set(records.flatMap((r) => [r.seed.id, ...r.referenceWorks.map((w) => w.id), ...r.citedBy.map((c) => c.work.id)]));
  const { together } = togetherOf(records);
  // The list shows `listLimit` works that are not in the library; look at more than that, since some are.
  return together.filter((t) => t.count >= o.minTogether && !known.has(t.id)).slice(0, o.listLimit * 3).map((t) => t.id);
}

/** The reference lists that were read: the seeds' own, and those of the works that cite them. */
function listsOf(records: SeedRecord[]): Lists {
  const lists = new Map<string, Set<string>>();
  const add = (id: string, refs: string[]) => lists.set(id, new Set([...(lists.get(id) ?? []), ...refs]));
  for (const r of records) {
    add(r.seed.id, r.refs);
    // OpenAlex found these by "cites:", so they cite the seed even if their own list was cut short.
    for (const c of r.citedBy) add(c.work.id, [...c.refs, r.seed.id]);
  }
  return new Map([...lists].map(([id, set]) => [id, [...set].sort()]));
}

function togetherOf(records: SeedRecord[]) {
  const lists = listsOf(records);
  const seedIds = new Set(records.map((r) => r.seed.id));
  return { lists, seedIds, together: citedTogether(lists, seedIds) };
}

/** Builds the map from fetched records. `extra` has the details of works cited together that no record has. */
export function analyse(records: SeedRecord[], extra: MapWork[] = [], opts: AnalyseOptions = {}): CitationMap {
  const o = { ...DEFAULTS, ...opts };
  const keys = o.library ?? libraryKeys([]);
  const { lists, seedIds, together } = togetherOf(records);
  const togetherOfId = new Map(together.map((t) => [t.id, t]));

  // ----- every work with details, and what it is to the seeds
  const pool = new Map<string, MapWork>();
  const roles = new Map<string, Set<string>>();
  const role = (id: string, r: string) => roles.set(id, (roles.get(id) ?? new Set()).add(r));
  const put = (w: MapWork) => (pool.has(w.id) ? undefined : pool.set(w.id, w));
  for (const r of records) {
    put(r.seed);
    role(r.seed.id, "seed");
    for (const w of r.referenceWorks) (put(w), role(w.id, "reference"));
    for (const c of r.citedBy) (put(c.work), role(c.work.id, "citing"));
  }
  for (const w of extra) if (togetherOfId.has(w.id) && (togetherOfId.get(w.id)!.count >= o.minTogether)) (put(w), role(w.id, "together"));
  for (const id of seedIds) roles.set(id, new Set(["seed"]));

  // ----- counts with the seeds, for choosing and sizing nodes
  const coupleAll = couplingWith(lists, seedIds);
  const withSeeds = (id: string, table: Map<string, number>) => {
    let sum = 0;
    for (const s of seedIds) if (s !== id) sum += table.get(pairKey(id, s)) ?? 0;
    return sum;
  };
  const cocitationWithSeeds = (id: string) => (seedIds.has(id) ? 0 : (togetherOfId.get(id)?.count ?? 0));
  const cociteSeedPairs = cocitationCounts(lists, seedIds);
  const direct = (id: string) => {
    let n = 0;
    for (const r of records) {
      if (r.seed.id === id) continue;
      if (r.refs.includes(id) || r.citedBy.some((c) => c.work.id === id)) n++;
    }
    return n;
  };
  const scored = [...pool.values()]
    .filter((w) => !seedIds.has(w.id))
    .map((w) => ({ w, score: direct(w.id) * 100 + cocitationWithSeeds(w.id) * 5 + withSeeds(w.id, coupleAll) + Math.log10(1 + Math.max(0, w.citations)) }))
    .sort((a, b) => b.score - a.score || (a.w.id < b.w.id ? -1 : 1));
  const seeds = records.map((r) => r.seed);
  const room = Math.max(0, Math.max(o.maxNodes, seeds.length) - seeds.length);
  const shown = [...seeds, ...scored.slice(0, room).map((s) => s.w)];
  const shownIds = new Set(shown.map((w) => w.id));

  // ----- edges between the works drawn
  const edges: MapEdge[] = [];
  for (const [paper, list] of lists) {
    if (!shownIds.has(paper)) continue;
    for (const ref of list) if (shownIds.has(ref) && ref !== paper) edges.push({ source: paper, target: ref, kind: "cites", weight: 1 });
  }
  const maxTies = o.maxTies ?? shown.length * 3;
  let tiesCut = false;
  const strongest = (table: Map<string, number>, kind: MapEdgeKind) => {
    const all = [...table].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    if (all.length > maxTies) tiesCut = true;
    for (const [key, weight] of all.slice(0, maxTies)) edges.push({ source: splitPair(key)[0], target: splitPair(key)[1], kind, weight });
  };
  strongest(cocitationCounts(lists, shownIds, o.minCocitation), "cocitation");
  strongest(couplingCounts(lists, shownIds, o.minCoupling), "coupling");

  // ----- clusters and positions
  const graph: Graph = makeGraph(
    shown.map((w) => ({ id: w.id, label: shortLabel(w), group: "", weight: Math.max(0, w.citations) })),
    edges.map((e) => ({ source: e.source, target: e.target, weight: e.weight })),
  );
  const cluster = modularityClusters(graph);
  const net = forceLayout(graph, { seed: o.layoutSeed ?? 1 });
  const byYear = layeredLayout(graph, (n) => pool.get(n.id)?.year ?? null);
  const nodes: MapNode[] = shown.map((w) => ({
    ...w,
    label: shortLabel(w),
    seed: seedIds.has(w.id),
    roles: [...(roles.get(w.id) ?? [])],
    inLibrary: inLibrary(w, keys),
    cocitation: seedIds.has(w.id) ? withSeeds(w.id, cociteSeedPairs) : cocitationWithSeeds(w.id),
    coupling: withSeeds(w.id, coupleAll),
    cluster: cluster[w.id] ?? 0,
    x: net[w.id]?.x ?? 0,
    y: net[w.id]?.y ?? 0,
    yx: byYear[w.id]?.x ?? 0,
    yy: byYear[w.id]?.y ?? 0,
  }));

  // ----- cited together, not in the library
  const titleOf = new Map([...pool].map(([id, w]) => [id, w.title]));
  const notInLibrary: TogetherWork[] = together
    .filter((t) => t.count >= o.minTogether && pool.has(t.id) && !inLibrary(pool.get(t.id)!, keys))
    .slice(0, o.listLimit)
    .map((t) => ({
      work: pool.get(t.id)!,
      count: t.count,
      seeds: Object.entries(t.seeds).map(([id, count]) => ({ id, title: titleOf.get(id) ?? id, count })).sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1)),
      inMap: shownIds.has(t.id),
    }));

  // ----- timeline of every work found
  const years = new Map<number | null, TimelineYear>();
  for (const w of pool.values()) {
    const row = years.get(w.year) ?? { year: w.year, works: 0, seeds: 0, references: 0, citing: 0 };
    row.works++;
    if (seedIds.has(w.id)) row.seeds++;
    if (roles.get(w.id)?.has("reference")) row.references++;
    if (roles.get(w.id)?.has("citing")) row.citing++;
    years.set(w.year, row);
  }
  const timeline = [...years.values()].sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));

  const count = (k: MapEdgeKind) => edges.filter((e) => e.kind === k).length;
  const coverage = coverageOf(records, pool.size, shown.length, lists.size, tiesCut, { cites: count("cites"), cocitation: count("cocitation"), coupling: count("coupling") });
  const id = o.id ?? "";
  return {
    id,
    title: o.title ?? "Citation map",
    seeds: seeds.map((s) => s.id),
    nodes,
    edges,
    coverage,
    timeline,
    notInLibrary,
    clusters: { count: new Set(Object.values(cluster)).size, modularity: Math.round(modularity(graph, cluster) * 1000) / 1000 },
  };
}

const n = (v: number) => v.toLocaleString("en-US");

function coverageOf(records: SeedRecord[], found: number, shown: number, listsRead: number, tiesCut: boolean, edges: Record<MapEdgeKind, number>): MapCoverage {
  const seeds = records.map((r) => ({ id: r.seed.id, title: r.seed.title, referencesTotal: r.referencesTotal, referencesRead: r.referenceWorks.length, citedByTotal: r.citedByTotal, citedByRead: r.citedBy.length, fetched_at: r.fetched_at }));
  const cap = Math.max(...records.map((r) => r.cap), 0);
  const sum = (f: (s: (typeof seeds)[number]) => number) => seeds.reduce((a, s) => a + f(s), 0);
  const fetched = seeds.map((s) => s.fetched_at).sort()[0] ?? "";
  const cut = sum((s) => s.referencesTotal - s.referencesRead) + sum((s) => s.citedByTotal - s.citedByRead) > 0;
  const line = [
    `Data from OpenAlex (CC0), read ${fetched.slice(0, 10)}, for ${seeds.length === 1 ? "1 seed paper" : `${seeds.length} seed papers`}.`,
    `References read: ${n(sum((s) => s.referencesRead))} of ${n(sum((s) => s.referencesTotal))}. Citing papers read: ${n(sum((s) => s.citedByRead))} of ${n(sum((s) => s.citedByTotal))}${cut ? ` (at most ${cap} of each per seed, the most cited citing papers first)` : ""}.`,
    `The map shows ${n(shown)} of the ${n(found)} works found: the seeds first, then the works linked to the most seeds.`,
    `Co-citation and coupling counts come only from the ${n(listsRead)} reference lists that were read, so they are lower bounds.${tiesCut ? " Only the strongest co-citation and coupling ties are drawn." : ""}`,
  ].join(" ");
  return { source: "OpenAlex", cap, seeds, worksFound: found, worksShown: shown, listsRead, edges, fetched_at: fetched, line };
}

/** Fetches (or reads from the cache) what a map needs, then analyses it. The library, when given, marks works already in it. */
export async function buildCitationMap(workspace: string, def: Pick<MapDefinition, "seeds" | "cap" | "id" | "title">, opts: MapFetchOptions & AnalyseOptions & { lib?: Library } = {}): Promise<CitationMap> {
  const fetchOpts: MapFetchOptions = { ...opts, cap: opts.cap ?? def.cap ?? DEFAULT_CAP };
  const records: SeedRecord[] = [];
  for (const ref of def.seeds) records.push(await fetchSeed(workspace, ref, fetchOpts));
  const library = opts.lib ? libraryKeys(opts.lib.listWorks({ limit: 100000 })) : opts.library;
  const wanted = needDetails(records, opts);
  const extra = wanted.length ? [...(await fetchWorks(workspace, wanted, fetchOpts)).values()] : [];
  return analyse(records, extra, { ...opts, ...(library ? { library } : {}), id: def.id, title: def.title });
}

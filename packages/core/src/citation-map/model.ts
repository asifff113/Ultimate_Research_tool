// Shapes of the citation map: what is fetched from OpenAlex and cached, the map a person saves (its seeds),
// and the result drawn on screen.

import { z } from "zod";

/** A work as the map needs it. `id` is the short OpenAlex id ("W2741809807"). */
export const MapWork = z.object({
  id: z.string(),
  title: z.string(),
  /** At most six, in order. */
  authors: z.array(z.string()),
  year: z.number().int().nullable(),
  venue: z.string(),
  doi: z.string(),
  /** -1 when OpenAlex gives no count. */
  citations: z.number(),
  retracted: z.boolean(),
});
export type MapWork = z.infer<typeof MapWork>;

/** What was fetched for one seed. Cached as `<workspace>/library/citation-map/cache/seed-<ref>.json`. */
export const SeedRecord = z.object({
  version: z.literal(1),
  /** How the seed was named when it was fetched ("doi:10.1000/x", "W123"). */
  ref: z.string(),
  seed: MapWork,
  /** Every id the seed cites (the whole list OpenAlex has). */
  refs: z.array(z.string()),
  referencesTotal: z.number(),
  /** The first `cap` references, with their details. */
  referenceWorks: z.array(MapWork),
  citedByTotal: z.number(),
  /** The most cited `cap` works that cite the seed, with the ids each of them cites. */
  citedBy: z.array(z.object({ work: MapWork, refs: z.array(z.string()) })),
  cap: z.number(),
  fetched_at: z.string(),
});
export type SeedRecord = z.infer<typeof SeedRecord>;

/** Details of works found while looking for papers cited together with the seeds. */
export const WorksCache = z.object({
  version: z.literal(1),
  works: z.record(z.string(), z.object({ work: MapWork, fetched_at: z.string() })),
});
export type WorksCache = z.infer<typeof WorksCache>;

/** A map the person made: the seeds and the cap. The picture is computed from the cache, so it is not stored. */
export const MapDefinition = z.object({
  version: z.literal(1),
  id: z.string(),
  title: z.string(),
  /** How each seed is named to OpenAlex ("W123" or "doi:..."). */
  seeds: z.array(z.string()).min(1).max(20),
  /** Most references, and most citing works, read per seed. */
  cap: z.number().int().min(1).max(200),
  created: z.string(),
  updated: z.string(),
});
export type MapDefinition = z.infer<typeof MapDefinition>;

export type MapEdgeKind = "cites" | "cocitation" | "coupling";

export interface MapNode extends MapWork {
  /** Short text for the picture: "Surname 2019". */
  label: string;
  seed: boolean;
  /** "seed", "reference" (a seed cites it), "citing" (it cites a seed), "together" (often cited with the seeds). */
  roles: string[];
  /** The work is in the library (same DOI or same title). */
  inLibrary: boolean;
  /** Papers that cite this work together with a seed (for a seed: with another seed). */
  cocitation: number;
  /** Shared references with the seeds, summed (for a seed: with the other seeds). */
  coupling: number;
  cluster: number;
  /** Position in the network layout. */
  x: number;
  y: number;
  /** Position in the by-year layout. */
  yx: number;
  yy: number;
}

export interface MapEdge {
  source: string;
  target: string;
  kind: MapEdgeKind;
  /** 1 for a citation; for the other two, how many papers cite both / how many references are shared. */
  weight: number;
}

export interface TogetherWork {
  work: MapWork;
  /** Papers (read for this map) that cite this work and at least one seed. */
  count: number;
  /** The seeds it was cited with, and in how many papers each. */
  seeds: { id: string; title: string; count: number }[];
  /** It is one of the nodes drawn. */
  inMap: boolean;
}

export interface SeedCoverage {
  id: string;
  title: string;
  referencesTotal: number;
  referencesRead: number;
  citedByTotal: number;
  citedByRead: number;
  fetched_at: string;
}

export interface MapCoverage {
  source: string;
  cap: number;
  seeds: SeedCoverage[];
  /** Works with details found: seeds, references, citing works and works cited together. */
  worksFound: number;
  worksShown: number;
  /** Papers whose reference lists were read (seeds and citing works); co-citation and coupling use only these. */
  listsRead: number;
  edges: Record<MapEdgeKind, number>;
  /** The oldest `fetched_at` of the seeds. */
  fetched_at: string;
  /** One plain sentence block saying where the data is from and what was left out. */
  line: string;
}

export interface TimelineYear {
  year: number | null;
  works: number;
  seeds: number;
  references: number;
  citing: number;
}

export interface CitationMap {
  id: string;
  title: string;
  seeds: string[];
  nodes: MapNode[];
  edges: MapEdge[];
  coverage: MapCoverage;
  timeline: TimelineYear[];
  /** Cited together with the seeds and not in the library, most first. */
  notInLibrary: TogetherWork[];
  /** Number of clusters, and the modularity of the division. */
  clusters: { count: number; modularity: number };
}

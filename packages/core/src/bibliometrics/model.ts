// Shapes of the bibliometrics tool: the records fetched from OpenAlex and cached, a saved search, and the maps
// and tables computed from them. Everything computed is plain data, so it can be shown, exported and tested.

import { z } from "zod";

export const Institution = z.object({
  /** Short OpenAlex id ("I123") or "" when OpenAlex gives none. */
  id: z.string(),
  name: z.string(),
  /** Two-letter country code, or "". */
  country: z.string(),
});
export type Institution = z.infer<typeof Institution>;

export const PaperAuthor = z.object({
  /** Short OpenAlex author id ("A123"), or "" when OpenAlex has not told this person apart. */
  id: z.string(),
  name: z.string(),
  institutions: z.array(Institution),
});
export type PaperAuthor = z.infer<typeof PaperAuthor>;

/** A paper as OpenAlex describes it, reduced to what the maps need. `id` is the short OpenAlex id ("W123"). */
export const BibRecord = z.object({
  id: z.string(),
  title: z.string(),
  year: z.number().int().nullable(),
  doi: z.string(),
  venue: z.string(),
  /** -1 when OpenAlex gives no count. */
  citations: z.number(),
  authors: z.array(PaperAuthor),
  /** More authors exist than OpenAlex listed. */
  authorsTruncated: z.boolean(),
  /** The keywords OpenAlex assigns to the paper (not the authors' own). */
  keywords: z.array(z.string()),
  /** Its topics, a coarser vocabulary. */
  topics: z.array(z.string()),
  /** Citations the paper received in each year, as far back as OpenAlex lists them (about ten years). */
  countsByYear: z.array(z.object({ year: z.number().int(), citations: z.number() })),
});
export type BibRecord = z.infer<typeof BibRecord>;

/** Cached as `<workspace>/library/bibliometrics/cache/records.json`, keyed by how the paper was asked for ("W123", "doi:..."). */
export const RecordCache = z.object({
  version: z.literal(1),
  records: z.record(z.string(), z.object({ record: BibRecord, fetched_at: z.string() })),
});
export type RecordCache = z.infer<typeof RecordCache>;

/** A search the person ran and kept: the words, and the ids it found, so it opens again without a request. */
export const SavedSearch = z.object({
  version: z.literal(1),
  id: z.string(),
  title: z.string(),
  query: z.string(),
  cap: z.number().int().min(1).max(1000),
  /** OpenAlex ids, in the order OpenAlex ranked them. */
  ids: z.array(z.string()),
  /** How many papers OpenAlex says match (more than `ids` when the cap cut the list). */
  total: z.number(),
  fetched_at: z.string(),
});
export type SavedSearch = z.infer<typeof SavedSearch>;

/** What the analysis works on: a record, plus the keywords the library holds for the same paper. */
export interface BibPaper extends BibRecord {
  /** Author keywords from the library (empty when the paper is not from the library or has none). */
  authorKeywords: string[];
}

export type Counting = "full" | "fractional";
export type KeywordSource = "auto" | "author" | "openalex" | "topics";

export interface InputCoverage {
  /** "library", "library, collection X", "search: words". */
  source: string;
  /** Papers asked for. */
  requested: number;
  /** Papers with a record now (from the cache or OpenAlex). */
  found: number;
  fromCache: number;
  fetched: number;
  /** Asked for, but OpenAlex has no record under that identifier. */
  notFound: string[];
  /** Library works with no identifier OpenAlex knows (listed by title). */
  skipped: string[];
  /** Papers not in the cache that were not read from OpenAlex (when working offline). */
  notRead: number;
  /** Papers past the cap that were not read. */
  beyondCap: number;
  cap: number;
  /** The oldest `fetched_at` among the records. */
  fetched_at: string;
  authorsWithoutId: number;
  papersWithoutAuthors: number;
  /** For the keyword map: how many papers took their keywords from each source. */
  keywordPapers: { author: number; openalex: number; topics: number; none: number };
  /** One block of plain sentences: where the data is from and what is missing. */
  line: string;
}

export interface BibNode {
  id: string;
  label: string;
  /** Papers the node is in (always whole papers). */
  papers: number;
  /** Papers x counting: whole papers, or shares (1/authors) when counting is fractional. */
  weight: number;
  /** Citations OpenAlex counts for those papers, each paper once (-1 papers count as 0). */
  citations: number;
  cluster: number;
  x: number;
  y: number;
}

export interface BibEdge {
  source: string;
  target: string;
  /** Papers in common (full) or the sum of shares (fractional). */
  weight: number;
  /** Papers in common, always whole. */
  papers: number;
}

export interface MapMethod {
  map: "coauthors" | "keywords";
  counting: Counting;
  /** Smallest number of papers for a node to be drawn. */
  minPapers: number;
  /** Smallest tie weight drawn. */
  minLink: number;
  maxNodes: number;
  /** Co-authorship only: papers with more authors than this make no ties (but still count for the tables). */
  maxAuthors: number;
  /** Keywords only. */
  keywordSource: KeywordSource;
  synonyms: number;
}

export interface BibMap {
  method: MapMethod;
  nodes: BibNode[];
  edges: BibEdge[];
  clusters: { count: number; modularity: number };
  /** Sizes of what was cut, so the screen can say it. */
  counts: {
    /** Papers that could make ties (co-authorship: with 2 to maxAuthors authors; keywords: with 2 or more). */
    papersUsed: number;
    papersIgnored: number;
    /** Candidates (people or keywords) before the thresholds, and left after them. */
    candidates: number;
    drawn: number;
    isolatedDropped: number;
  };
  /** Plain sentences saying how the map was made. */
  notes: string[];
}

export interface TableRow {
  /** Author id, institution id, country code or "" (venues, keywords). */
  id: string;
  name: string;
  /** Papers the row is in. */
  papers: number;
  /** Papers under the chosen counting. */
  count: number;
  citations: number;
}

export interface BibTables {
  counting: Counting;
  authors: TableRow[];
  venues: TableRow[];
  keywords: TableRow[];
  institutions: TableRow[];
  countries: TableRow[];
}

export interface YearRow {
  year: number;
  /** Papers published that year. */
  papers: number;
  /** Citations the papers received that year, from OpenAlex's yearly counts. */
  citations: number;
}

export interface YearTable {
  rows: YearRow[];
  /** Papers with no publication year. */
  noYear: number;
  /** Papers that have yearly counts at all. */
  withCounts: number;
  /** First and last year with a citation count, or null. */
  countYears: [number, number] | null;
}

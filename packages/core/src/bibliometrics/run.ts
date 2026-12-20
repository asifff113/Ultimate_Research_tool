// One analysis from settings to results, and one export by name: what the screen, the routes and the command
// share, so they cannot disagree.

import { z } from "zod";
import type { Library } from "../library/index.ts";
import { citationsByYear, coauthorMap, keywordMap, topTables, type MapOptions } from "./analysis.ts";
import { bibEdgesCsv, bibGraphml, bibMapSvg, bibNodesCsv, bibTableCsv, bibVosviewerFiles, bibYearsCsv, bibYearsSvg } from "./export.ts";
import { loadPapers, type BibFetchOptions } from "./fetch.ts";
import type { BibMap, BibTables, InputCoverage, YearTable } from "./model.ts";

export const BibSettings = z.object({
  input: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("library"), collection: z.string().optional(), tag: z.string().optional(), workIds: z.array(z.number().int()).optional() }),
    z.object({ kind: z.literal("search"), id: z.string() }),
  ]),
  /** Most papers read (default 300, at most 1000). */
  cap: z.number().int().optional(),
  map: z.enum(["coauthors", "keywords"]).default("coauthors"),
  counting: z.enum(["full", "fractional"]).default("full"),
  minPapers: z.number().min(1).optional(),
  minLink: z.number().min(0).optional(),
  maxNodes: z.number().int().min(2).max(300).optional(),
  maxAuthors: z.number().int().min(2).max(200).optional(),
  keywordSource: z.enum(["auto", "author", "openalex", "topics"]).default("auto"),
  /** The synonym list, one `name = variant; variant` a line. */
  synonyms: z.string().max(20_000).default(""),
  /** Rows in each top table. */
  limit: z.number().int().min(1).max(200).default(20),
});
export type BibSettings = z.infer<typeof BibSettings>;

/** The settings in a URL's query (for downloads): `kind=library&collection=X&map=keywords&counting=fractional…`. */
export function settingsFromQuery(q: URLSearchParams): BibSettings {
  const text = (k: string) => q.get(k) || undefined;
  const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined);
  const raw: Record<string, unknown> = {
    input: q.get("kind") === "search" ? { kind: "search", id: q.get("search") ?? "" } : { kind: "library", collection: text("collection"), tag: text("tag") },
    cap: num("cap"), map: text("map"), counting: text("counting"), minPapers: num("minPapers"), minLink: num("minLink"), maxNodes: num("maxNodes"), maxAuthors: num("maxAuthors"),
    keywordSource: text("keywordSource"), synonyms: text("synonyms"), limit: num("limit"),
  };
  for (const k of Object.keys(raw)) if (raw[k] === undefined) delete raw[k];
  const input = raw.input as Record<string, unknown>;
  for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k];
  return BibSettings.parse(raw);
}

export interface BibResult {
  settings: BibSettings;
  coverage: InputCoverage;
  map: BibMap;
  tables: BibTables;
  years: YearTable;
}

/**
 * Loads the papers (from the cache, and from OpenAlex unless `offline`) and computes the map, the tables and the
 * years. A library input needs `lib`.
 */
export async function analyseInput(workspace: string, settingsIn: z.input<typeof BibSettings>, opts: BibFetchOptions & { lib?: Library } = {}): Promise<BibResult> {
  const settings = BibSettings.parse(settingsIn);
  const { papers, coverage } = await loadPapers(workspace, settings.input, { ...opts, keywordSource: settings.keywordSource, ...(settings.cap ? { cap: settings.cap } : {}) });
  const mapOptions: MapOptions = {
    counting: settings.counting,
    ...(settings.minPapers !== undefined ? { minPapers: settings.minPapers } : {}),
    ...(settings.minLink !== undefined ? { minLink: settings.minLink } : {}),
    ...(settings.maxNodes !== undefined ? { maxNodes: settings.maxNodes } : {}),
    ...(settings.maxAuthors !== undefined ? { maxAuthors: settings.maxAuthors } : {}),
  };
  const kw = { keywordSource: settings.keywordSource, synonyms: settings.synonyms };
  return {
    settings,
    coverage,
    map: settings.map === "coauthors" ? coauthorMap(papers, mapOptions) : keywordMap(papers, { ...mapOptions, ...kw }),
    tables: topTables(papers, { counting: settings.counting, limit: settings.limit, ...kw }),
    years: citationsByYear(papers),
  };
}

export const EXPORTS = ["nodes", "edges", "graphml", "vos-map", "vos-network", "svg", "authors", "venues", "keywords", "institutions", "countries", "years", "years-svg"] as const;
export type ExportKind = (typeof EXPORTS)[number];

/** A file of the analysis: its name, content type and text. `title` names the picture and the file. */
export function bibExport(result: BibResult, what: string, title = "bibliometrics"): { name: string; type: string; body: string } {
  const base = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "bibliometrics"}`;
  const kind = result.map.method.map;
  const csv = "text/csv; charset=utf-8";
  const text = "text/plain; charset=utf-8";
  switch (what as ExportKind) {
    case "nodes": return { name: `${base}-${kind}-nodes.csv`, type: csv, body: bibNodesCsv(result.map) };
    case "edges": return { name: `${base}-${kind}-edges.csv`, type: csv, body: bibEdgesCsv(result.map) };
    case "graphml": return { name: `${base}-${kind}.graphml`, type: "application/xml", body: bibGraphml(result.map) };
    case "vos-map": return { name: `${base}-${kind}-vosviewer-map.txt`, type: text, body: bibVosviewerFiles(result.map).map };
    case "vos-network": return { name: `${base}-${kind}-vosviewer-network.txt`, type: text, body: bibVosviewerFiles(result.map).network };
    case "svg": return { name: `${base}-${kind}.svg`, type: "image/svg+xml", body: bibMapSvg(result.map, `${title}: ${kind === "coauthors" ? "co-authorship" : "keyword co-occurrence"}`) };
    case "authors": return { name: `${base}-authors.csv`, type: csv, body: bibTableCsv(result.tables.authors, "author") };
    case "venues": return { name: `${base}-venues.csv`, type: csv, body: bibTableCsv(result.tables.venues, "venue") };
    case "keywords": return { name: `${base}-keywords.csv`, type: csv, body: bibTableCsv(result.tables.keywords, "keyword") };
    case "institutions": return { name: `${base}-institutions.csv`, type: csv, body: bibTableCsv(result.tables.institutions, "institution") };
    case "countries": return { name: `${base}-countries.csv`, type: csv, body: bibTableCsv(result.tables.countries, "country") };
    case "years": return { name: `${base}-by-year.csv`, type: csv, body: bibYearsCsv(result.years) };
    case "years-svg": return { name: `${base}-by-year.svg`, type: "image/svg+xml", body: bibYearsSvg(result.years, `${title}: papers and citations by year`) };
    default: throw new Error(`Unknown export "${what}". Choose one of: ${EXPORTS.join(", ")}.`);
  }
}

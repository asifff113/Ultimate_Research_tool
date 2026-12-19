// Fetching from OpenAlex (CC0 data), and the cache. What is sent: OpenAlex ids, DOIs or search words, nothing
// else, through scholar.ts (polite, retried, plain client name). A seed's lists are cached on disk with the time
// they were fetched, so opening a map again does not fetch again; `refresh: true` fetches again.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveKey } from "../llm.ts";
import { libraryPaths } from "../library/db.ts";
import { getJson, paceHost, type RequestOptions } from "../scholar.ts";
import { OPENALEX, openAlexRef, searchOpenAlex, type OaWork } from "../sources/openalex.ts";
import type { Library } from "../library/index.ts";
import { MapWork, SeedRecord, WorksCache } from "./model.ts";

export const DEFAULT_CAP = 50;
export const MAX_CAP = 200;

export interface MapFetchOptions extends RequestOptions {
  /** Most references and most citing works read per seed (default 50, at most 200). */
  cap?: number;
  /** Fetch again even when the cache has the seed. */
  refresh?: boolean;
  /** Use the cache only: a seed that is not in it is an error, and works cited together that are not in it are left out. */
  offline?: boolean;
  now?: Date;
  /** Progress messages. */
  say?: (message: string) => void;
}

export const clampCap = (cap: number | undefined) => Math.min(MAX_CAP, Math.max(1, Math.floor(cap ?? DEFAULT_CAP)));

export const citationMapDir = (workspace: string) => join(libraryPaths(workspace).dir, "citation-map");
export const cacheDir = (workspace: string) => join(citationMapDir(workspace), "cache");

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120);
const seedFile = (workspace: string, ref: string) => join(cacheDir(workspace), `seed-${slug(ref)}.json`);

export function writeJson(file: string, data: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data)}\n`, "utf8");
  renameSync(tmp, file);
}

const readJson = (file: string): unknown => {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  } catch {
    return null; // a damaged cache file is fetched again
  }
};

// ---------- OpenAlex ----------

interface OaFull extends OaWork {
  referenced_works?: string[];
}

const SELECT = "id,doi,title,publication_year,authorships,primary_location,cited_by_count,is_retracted";
const shortId = (url: string) => url.split("/").pop() ?? url;
const keyParam = () => {
  const key = resolveKey("OPENALEX_API_KEY");
  return key ? `&api_key=${encodeURIComponent(key)}` : "";
};

export function toMapWork(w: OaWork): MapWork {
  return {
    id: shortId(w.id),
    title: (w.title ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() || "(untitled)",
    authors: (w.authorships ?? []).map((a) => a.author?.display_name ?? "").filter(Boolean).slice(0, 6),
    year: w.publication_year ?? null,
    venue: w.primary_location?.source?.display_name ?? "",
    doi: (w.doi ?? "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").toLowerCase(),
    citations: w.cited_by_count ?? -1,
    retracted: !!w.is_retracted,
  };
}

async function get<T>(url: string, opts: RequestOptions): Promise<T | null> {
  await paceHost("api.openalex.org", 120, opts);
  return getJson<T>(url, opts);
}

/** Details of works by OpenAlex id, 50 to a request. Ids OpenAlex does not return are missing from the result. */
async function worksByIds(ids: string[], opts: RequestOptions): Promise<MapWork[]> {
  const out: MapWork[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const r = await get<{ results?: OaWork[] }>(`${OPENALEX}/works?filter=openalex:${chunk.join("|")}&per-page=${chunk.length}&select=${SELECT}${keyParam()}`, opts);
    out.push(...(r?.results ?? []).map(toMapWork));
  }
  return out;
}

const completeFor = (r: SeedRecord) => r.referenceWorks.length >= r.referencesTotal && r.citedBy.length >= r.citedByTotal;
const cutTo = (r: SeedRecord, cap: number): SeedRecord => ({ ...r, cap, referenceWorks: r.referenceWorks.slice(0, cap), citedBy: r.citedBy.slice(0, cap) });

/**
 * The seed, what it cites and what cites it (the most cited `cap` of each), from the cache when it holds
 * them, else from OpenAlex. A cache made with a smaller cap is fetched again.
 */
export async function fetchSeed(workspace: string, ref: string, opts: MapFetchOptions = {}): Promise<SeedRecord> {
  const cap = clampCap(opts.cap);
  const name = openAlexRef(ref);
  if (!name) throw new Error(`"${ref}" is not a DOI, PMID, PMCID, arXiv id or OpenAlex id.`);
  const file = seedFile(workspace, name);
  const cached = SeedRecord.safeParse(readJson(file));
  if (cached.success && !opts.refresh && (cached.data.cap >= cap || completeFor(cached.data))) return cutTo(cached.data, Math.min(cap, cached.data.cap));

  if (opts.offline) throw new Error(`This map has not been read from OpenAlex yet (${name}). Build it first.`);
  opts.say?.(`Reading ${name} from OpenAlex…`);
  const path = name.startsWith("doi:") ? `doi:${name.slice(4).split("/").map(encodeURIComponent).join("/")}` : name;
  const raw = await get<OaFull>(`${OPENALEX}/works/${path}?select=${SELECT},referenced_works${keyParam()}`, opts);
  if (!raw?.id) throw new Error(`OpenAlex does not know this paper: ${ref}.`);
  const seed = toMapWork(raw);
  const refs = (raw.referenced_works ?? []).map(shortId);
  const byId = new Map((await worksByIds(refs.slice(0, cap), opts)).map((w) => [w.id, w]));
  const referenceWorks = refs.slice(0, cap).flatMap((id) => byId.get(id) ?? []);
  const cites = await get<{ results?: OaFull[]; meta?: { count?: number } }>(`${OPENALEX}/works?filter=cites:${seed.id}&sort=cited_by_count:desc&per-page=${cap}&select=${SELECT},referenced_works${keyParam()}`, opts);
  const citedBy = (cites?.results ?? []).map((w) => ({ work: toMapWork(w), refs: (w.referenced_works ?? []).map(shortId) }));
  const record: SeedRecord = {
    version: 1,
    ref: name,
    seed,
    refs,
    referencesTotal: refs.length,
    referenceWorks,
    citedByTotal: Math.max(cites?.meta?.count ?? 0, citedBy.length),
    citedBy,
    cap,
    fetched_at: (opts.now ?? new Date()).toISOString(),
  };
  writeJson(file, record);
  opts.say?.(`${seed.title}: ${referenceWorks.length} of ${refs.length} references, ${citedBy.length} of ${record.citedByTotal} citing works.`);
  return record;
}

const worksFile = (workspace: string) => join(cacheDir(workspace), "works.json");

/** Details of works by OpenAlex id, from the cache or OpenAlex (the cache keeps them). */
export async function fetchWorks(workspace: string, ids: string[], opts: MapFetchOptions = {}): Promise<Map<string, MapWork>> {
  const parsed = WorksCache.safeParse(readJson(worksFile(workspace)));
  const cache: WorksCache = parsed.success ? parsed.data : { version: 1, works: {} };
  const missing = [...new Set(ids)].filter((id) => !cache.works[id]);
  if (missing.length && !opts.offline) {
    opts.say?.(`Reading details of ${missing.length} more works…`);
    const stamp = (opts.now ?? new Date()).toISOString();
    for (const w of await worksByIds(missing, opts)) cache.works[w.id] = { work: w, fetched_at: stamp };
    writeJson(worksFile(workspace), cache);
  }
  return new Map(ids.flatMap((id) => (cache.works[id] ? [[id, cache.works[id]!.work] as const] : [])));
}

// ---------- choosing seeds ----------

/** How the works of the library are named to OpenAlex; works with no identifier OpenAlex knows are listed apart. */
export function seedRefsFromLibrary(lib: Library, workIds: number[]): { refs: string[]; skipped: string[] } {
  const refs: string[] = [];
  const skipped: string[] = [];
  for (const id of workIds) {
    const w = lib.getWork(id);
    if (!w) continue;
    const ref = openAlexRef({ id: "", doi: w.doi, arxiv: w.arxiv, pmid: w.pmid, pmcid: w.pmcid });
    if (ref) refs.push(ref);
    else skipped.push(w.title);
  }
  return { refs: [...new Set(refs)], skipped };
}

/** The best matches of an OpenAlex search, named for use as seeds. */
export async function seedRefsFromSearch(query: string, count: number, opts: RequestOptions = {}): Promise<{ refs: string[]; titles: string[] }> {
  const found = await searchOpenAlex(query, "citation map", Math.min(20, Math.max(1, count)), opts);
  const refs: string[] = [];
  const titles: string[] = [];
  for (const w of found) {
    const ref = openAlexRef(w);
    if (ref) (refs.push(ref), titles.push(w.title));
  }
  return { refs, titles };
}

import { resolveKey } from "../llm.ts";
import { getJson, normalizeArxivId, normalizeDoi, normalizePmcid, normalizePmid, type RequestOptions } from "../scholar.ts";
import { tidyText, type Work } from "./types.ts";

export const OPENALEX = "https://api.openalex.org";

export interface OaWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number;
  authorships?: { author?: { display_name?: string } }[];
  primary_location?: { source?: { display_name?: string } | null; landing_page_url?: string | null } | null;
  cited_by_count?: number;
  abstract_inverted_index?: Record<string, number[]> | null;
  primary_topic?: { display_name?: string } | null;
  type?: string;
  is_retracted?: boolean;
  open_access?: { oa_url?: string | null };
  biblio?: { volume?: string | null; issue?: string | null; first_page?: string | null; last_page?: string | null };
}

export function invertedAbstract(index: Record<string, number[]> | null | undefined): string {
  if (!index) return "";
  const out: string[] = [];
  for (const [word, at] of Object.entries(index)) for (const i of at) out[i] = word;
  return out.filter(Boolean).join(" ");
}

export function fromOpenAlex(w: OaWork, label: string): Work {
  const doi = w.doi ? normalizeDoi(w.doi) : "";
  const arxiv = /^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1] ?? "";
  const oaUrl = w.open_access?.oa_url ?? "";
  return {
    id: doi ? `doi:${doi}` : `openalex:${w.id.split("/").pop()}`,
    title: tidyText(w.title ?? ""),
    authors: (w.authorships ?? []).map((a) => a.author?.display_name ?? "").filter(Boolean),
    year: w.publication_year ? String(w.publication_year) : "",
    venue: tidyText(w.primary_location?.source?.display_name ?? ""),
    doi,
    arxiv,
    url: doi ? `https://doi.org/${doi}` : (w.primary_location?.landing_page_url ?? w.id),
    abstract: invertedAbstract(w.abstract_inverted_index).slice(0, 2500),
    citations: w.cited_by_count ?? -1,
    type: w.type ?? "",
    topic: w.primary_topic?.display_name ?? "",
    retracted: !!w.is_retracted,
    openAccess: oaUrl,
    ...(oaUrl ? { oaUrl } : {}),
    sources: ["openalex"],
    foundBy: [label],
  };
}

export async function searchOpenAlex(query: string, label = "openalex", limit = 20, opts: RequestOptions = {}): Promise<Work[]> {
  const key = resolveKey("OPENALEX_API_KEY");
  const url = `${OPENALEX}/works?search=${encodeURIComponent(query)}&per-page=${limit}&select=id,doi,title,publication_year,authorships,primary_location,cited_by_count,abstract_inverted_index,primary_topic,type,is_retracted,open_access${key ? `&api_key=${encodeURIComponent(key)}` : ""}`;
  const r = await getJson<{ results: OaWork[] }>(url, opts);
  return (r?.results ?? []).map((w) => fromOpenAlex(w, label)).filter((w) => w.title);
}

// ---------- related works: references, cited-by, related ----------

const OA_WORK_FIELDS = "id,doi,title,publication_year,authorships,primary_location,cited_by_count,abstract_inverted_index,primary_topic,type,is_retracted,open_access";

/** How a work can be named to OpenAlex: its id, DOI, PMID, PMCID or arXiv id. "" when none of them is known. */
export function openAlexRef(w: string | Pick<Work, "id" | "doi" | "arxiv" | "pmid" | "pmcid">): string {
  const text = typeof w === "string" ? { id: w, doi: "", arxiv: "", pmid: "", pmcid: "" } : { pmid: "", pmcid: "", ...w };
  const id = text.id.trim();
  const oa = /^(?:openalex:|https?:\/\/openalex\.org\/)?(W\d+)$/i.exec(id)?.[1];
  if (oa) return oa.toUpperCase();
  const doi = text.doi ? normalizeDoi(text.doi) : /^(?:doi:|https?:\/\/(?:dx\.)?doi\.org\/|10\.\d{4,9}\/)/i.test(id) ? normalizeDoi(id) : "";
  if (doi) return `doi:${doi}`;
  const arxiv = text.arxiv || /^arxiv:(.+)$/i.exec(id)?.[1] || "";
  if (arxiv) return `doi:10.48550/arxiv.${normalizeArxivId(arxiv)}`;
  const pmid = text.pmid || /^pmid:(\d+)$/i.exec(id)?.[1] || "";
  if (pmid) return `pmid:${normalizePmid(pmid)}`;
  const pmcid = text.pmcid || /^pmcid:(.+)$/i.exec(id)?.[1] || "";
  if (pmcid) return `pmcid:${normalizePmcid(pmcid)}`;
  return "";
}

export interface OpenAlexRelatedOptions extends RequestOptions {
  /** Most works to return (default 50, at most 200). */
  limit?: number;
  /** What the works are called in `foundBy`. */
  label?: string;
  /** Receives "N of M" when the list was cut at the limit. */
  onCut?: (shown: number, total: number) => void;
}

const keyParam = () => {
  const key = resolveKey("OPENALEX_API_KEY");
  return key ? `&api_key=${encodeURIComponent(key)}` : "";
};
const worksOf = (r: { results?: OaWork[] } | null, label: string) => (r?.results ?? []).map((w) => fromOpenAlex(w, label)).filter((w) => w.title);
const shortId = (url: string) => url.split("/").pop() ?? url;

interface OaLinks {
  id: string;
  referenced_works?: string[];
  related_works?: string[];
}

/** The OpenAlex id of a work and the ids it lists (references, related works). */
async function openAlexLinks(id: string | Pick<Work, "id" | "doi" | "arxiv" | "pmid" | "pmcid">, opts: RequestOptions): Promise<OaLinks> {
  const ref = openAlexRef(id);
  if (!ref) throw new Error("OpenAlex needs a DOI, PMID, PMCID, arXiv id or OpenAlex id for this paper, and it has none.");
  const r = await getJson<OaLinks>(`${OPENALEX}/works/${ref.startsWith("doi:") ? `doi:${ref.slice(4).split("/").map(encodeURIComponent).join("/")}` : ref}?select=id,referenced_works,related_works${keyParam()}`, opts);
  if (!r?.id) throw new Error("OpenAlex does not know this paper.");
  return r;
}

/** Fetches works by OpenAlex id, 50 to a request, in the order given. */
async function openAlexByIds(ids: string[], label: string, opts: RequestOptions): Promise<Work[]> {
  const out: Work[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const r = await getJson<{ results: OaWork[] }>(`${OPENALEX}/works?filter=openalex:${chunk.join("|")}&per-page=${chunk.length}&select=${OA_WORK_FIELDS}${keyParam()}`, opts);
    out.push(...worksOf(r, label));
  }
  return out;
}

async function listed(field: "referenced_works" | "related_works", id: Parameters<typeof openAlexLinks>[0], opts: OpenAlexRelatedOptions, fallback: string): Promise<Work[]> {
  const links = await openAlexLinks(id, opts);
  const all = (links[field] ?? []).map(shortId);
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  if (all.length > limit) opts.onCut?.(limit, all.length);
  return openAlexByIds(all.slice(0, limit), opts.label ?? fallback, opts);
}

/** The works this one cites (OpenAlex `referenced_works`). */
export const getOpenAlexReferences = (id: Parameters<typeof openAlexLinks>[0], opts: OpenAlexRelatedOptions = {}): Promise<Work[]> => listed("referenced_works", id, opts, "references");

/** The works OpenAlex suggests as related to this one (`related_works`). */
export const getOpenAlexRelated = (id: Parameters<typeof openAlexLinks>[0], opts: OpenAlexRelatedOptions = {}): Promise<Work[]> => listed("related_works", id, opts, "related");

/** The works that cite this one (`cites:` filter), most cited first. */
export async function getOpenAlexCitedBy(id: Parameters<typeof openAlexLinks>[0], opts: OpenAlexRelatedOptions = {}): Promise<Work[]> {
  const ref = openAlexRef(id);
  // A bare OpenAlex id needs no lookup; anything else is resolved to one first.
  const oa = /^W\d+$/.test(ref) ? ref : shortId((await openAlexLinks(id, opts)).id);
  const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
  const r = await getJson<{ results: OaWork[]; meta?: { count?: number } }>(`${OPENALEX}/works?filter=cites:${oa}&sort=cited_by_count:desc&per-page=${limit}&select=${OA_WORK_FIELDS}${keyParam()}`, opts);
  const total = r?.meta?.count ?? 0;
  if (total > limit) opts.onCut?.(limit, total);
  return worksOf(r, opts.label ?? "citations");
}

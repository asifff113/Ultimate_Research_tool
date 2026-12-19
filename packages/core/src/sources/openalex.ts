import { resolveKey } from "../llm.ts";
import { getJson, normalizeDoi, type RequestOptions } from "../scholar.ts";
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

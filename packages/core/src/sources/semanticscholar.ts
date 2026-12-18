import { resolveKey } from "../llm.ts";
import { getJson, normalizeArxivId, normalizeDoi, normalizePmcid, normalizePmid, paceHost, postJson, type RequestOptions } from "../scholar.ts";
import { Citation, tidyText, type Work } from "./types.ts";

export const SEMANTIC_SCHOLAR_GRAPH = "https://api.semanticscholar.org/graph/v1";
export const SEMANTIC_SCHOLAR_RECS = "https://api.semanticscholar.org/recommendations/v1";

export const S2_PAPER_FIELDS =
  "paperId,externalIds,url,title,abstract,venue,year,citationCount,isOpenAccess,openAccessPdf,fieldsOfStudy,s2FieldsOfStudy,publicationTypes,authors";
export const S2_EDGE_FIELDS = `contexts,intents,isInfluential,${S2_PAPER_FIELDS}`;

export interface S2Paper {
  paperId?: string | null;
  externalIds?: {
    DOI?: string;
    ArXiv?: string;
    PubMed?: string;
    PubMedCentral?: string;
    [k: string]: string | number | undefined;
  } | null;
  url?: string | null;
  title?: string | null;
  abstract?: string | null;
  venue?: string | null;
  year?: number | null;
  citationCount?: number | null;
  isOpenAccess?: boolean | null;
  openAccessPdf?: { url?: string | null; status?: string | null; license?: string | null } | null;
  fieldsOfStudy?: string[] | null;
  s2FieldsOfStudy?: { category?: string | null; source?: string | null }[] | null;
  publicationTypes?: string[] | null;
  authors?: { authorId?: string | null; name?: string | null }[] | null;
}

interface S2Edge {
  contexts?: string[] | null;
  intents?: string[] | null;
  isInfluential?: boolean | null;
  citingPaper?: S2Paper | null;
  citedPaper?: S2Paper | null;
}

function parseS2Id(raw: string): { prefix: string; value: string } {
  const s = raw.trim();
  if (/^(?:doi:|https?:\/\/(?:dx\.)?doi\.org\/)/i.test(s) || /^10\.\d{4,9}\/\S+$/i.test(s)) {
    return { prefix: "DOI", value: normalizeDoi(s) };
  }
  if (/^(?:arxiv:|https?:\/\/arxiv\.org\/)/i.test(s) || /^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(s)) {
    return { prefix: "ARXIV", value: normalizeArxivId(s) };
  }
  if (/^pmid:/i.test(s)) {
    const pmid = normalizePmid(s);
    return pmid ? { prefix: "PMID", value: pmid } : { prefix: "", value: s };
  }
  if (/^(?:pmcid:|pmc\d+)/i.test(s)) {
    const pmcid = normalizePmcid(s);
    return pmcid ? { prefix: "PMCID", value: pmcid } : { prefix: "", value: s };
  }
  if (/^s2:/i.test(s)) return { prefix: "", value: s.slice(3).trim() };
  return { prefix: "", value: s };
}

/** Formats an identifier for Semantic Scholar JSON request bodies (`DOI:...`, `ARXIV:...`, or paperId). */
export function s2PaperId(raw: string): string {
  const { prefix, value } = parseS2Id(raw);
  return prefix ? `${prefix}:${value}` : value;
}

/** Formats an identifier for Semantic Scholar URL path segments (encoding inner `/` in DOIs). */
export function s2PathId(raw: string): string {
  const { prefix, value } = parseS2Id(raw);
  return prefix ? `${prefix}:${encodeURIComponent(value)}` : encodeURIComponent(value);
}

async function s2RequestOpts(opts: RequestOptions): Promise<RequestOptions> {
  const key = resolveKey("SEMANTIC_SCHOLAR_API_KEY")?.trim();
  const hasKey = Boolean(key || opts.headers?.["x-api-key"]);
  // Without an API key, Semantic Scholar asks clients to pace requests to about 1 req/s.
  if (!hasKey) await paceHost("api.semanticscholar.org", 1000, opts);
  return key ? { ...opts, headers: { "x-api-key": key, ...(opts.headers ?? {}) } } : opts;
}

export function fromSemanticScholar(p: S2Paper, label = "semanticscholar"): Work {
  const ext = p.externalIds ?? {};
  const doi = ext.DOI ? normalizeDoi(String(ext.DOI)) : "";
  const arxiv = ext.ArXiv ? normalizeArxivId(String(ext.ArXiv)) : "";
  const pmid = ext.PubMed ? normalizePmid(String(ext.PubMed)) || undefined : undefined;
  const pmcid = ext.PubMedCentral ? normalizePmcid(String(ext.PubMedCentral)) || undefined : undefined;
  const s2 = p.paperId?.trim() || undefined;
  const fields =
    p.fieldsOfStudy?.length
      ? [...new Set(p.fieldsOfStudy.map((f) => f.trim()).filter(Boolean))]
      : p.s2FieldsOfStudy?.length
        ? [...new Set(p.s2FieldsOfStudy.map((f) => f.category?.trim() ?? "").filter(Boolean))]
        : [];
  const oaUrl = p.openAccessPdf?.url?.trim() || "";
  const oaLicence = p.openAccessPdf?.license?.trim() || undefined;
  const id = doi ? `doi:${doi}` : arxiv ? `arxiv:${arxiv}` : pmid ? `pmid:${pmid}` : pmcid ? `pmcid:${pmcid}` : s2 ? `s2:${s2}` : "";
  return {
    id,
    title: tidyText(p.title ?? ""),
    authors: (p.authors ?? []).map((a) => a.name?.trim() ?? "").filter(Boolean),
    year: p.year ? String(p.year) : "",
    venue: tidyText(p.venue ?? ""),
    doi,
    arxiv,
    url: doi ? `https://doi.org/${doi}` : (p.url?.trim() || (s2 ? `https://www.semanticscholar.org/paper/${s2}` : "")),
    abstract: tidyText(p.abstract ?? "").slice(0, 2500),
    citations: typeof p.citationCount === "number" ? p.citationCount : -1,
    type: p.publicationTypes?.[0] ?? "",
    topic: fields[0] ?? "",
    retracted: false,
    openAccess: oaUrl,
    sources: ["semanticscholar"],
    foundBy: [label],
    ...(pmid ? { pmid } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(s2 ? { s2 } : {}),
    ...(fields.length ? { fieldsOfStudy: fields } : {}),
    ...(oaUrl ? { oaUrl } : {}),
    ...(oaLicence ? { oaLicence } : {}),
  };
}

export async function searchSemanticScholar(query: string, label = "semanticscholar", limit = 20, opts: RequestOptions = {}): Promise<Work[]> {
  const reqOpts = await s2RequestOpts(opts);
  const clamped = Math.min(100, Math.max(1, limit));
  const url = `${SEMANTIC_SCHOLAR_GRAPH}/paper/search?query=${encodeURIComponent(query)}&limit=${clamped}&fields=${S2_PAPER_FIELDS}`;
  const r = await getJson<{ data?: S2Paper[] }>(url, reqOpts);
  return (r?.data ?? []).map((p) => fromSemanticScholar(p, label)).filter((w) => w.id && w.title);
}

export async function getSemanticScholarPaper(id: string, opts: RequestOptions = {}): Promise<Work | null> {
  const reqOpts = await s2RequestOpts(opts);
  const url = `${SEMANTIC_SCHOLAR_GRAPH}/paper/${s2PathId(id)}?fields=${S2_PAPER_FIELDS}`;
  const p = await getJson<S2Paper>(url, reqOpts);
  if (!p?.title) return null;
  const work = fromSemanticScholar(p, "lookup");
  return work.id ? work : null;
}

function toCitations(edges: S2Edge[] | undefined, pick: "citingPaper" | "citedPaper", label: string): Citation[] {
  const out: Citation[] = [];
  for (const edge of edges ?? []) {
    const paper = edge[pick];
    if (!paper?.title) continue;
    const work = fromSemanticScholar(paper, label);
    if (!work.id) continue;
    out.push({
      work,
      contexts: (edge.contexts ?? []).map((c) => tidyText(c)).filter(Boolean),
      intents: (edge.intents ?? []).map((i) => i.trim()).filter(Boolean),
      isInfluential: Boolean(edge.isInfluential),
    });
  }
  return out;
}

export async function getSemanticScholarCitations(
  id: string,
  opts: RequestOptions & { limit?: number; offset?: number } = {},
): Promise<Citation[]> {
  const reqOpts = await s2RequestOpts(opts);
  const limit = Math.min(1000, Math.max(1, opts.limit ?? 100));
  const offset = Math.max(0, opts.offset ?? 0);
  const url = `${SEMANTIC_SCHOLAR_GRAPH}/paper/${s2PathId(id)}/citations?fields=${S2_EDGE_FIELDS}&offset=${offset}&limit=${limit}`;
  const r = await getJson<{ data?: S2Edge[] }>(url, reqOpts);
  return toCitations(r?.data, "citingPaper", "citations");
}

export async function getSemanticScholarReferences(
  id: string,
  opts: RequestOptions & { limit?: number; offset?: number } = {},
): Promise<Citation[]> {
  const reqOpts = await s2RequestOpts(opts);
  const limit = Math.min(1000, Math.max(1, opts.limit ?? 100));
  const offset = Math.max(0, opts.offset ?? 0);
  const url = `${SEMANTIC_SCHOLAR_GRAPH}/paper/${s2PathId(id)}/references?fields=${S2_EDGE_FIELDS}&offset=${offset}&limit=${limit}`;
  const r = await getJson<{ data?: S2Edge[] }>(url, reqOpts);
  return toCitations(r?.data, "citedPaper", "references");
}

export async function recommendSemanticScholar(
  positiveIds: string[],
  opts: RequestOptions & { negativeIds?: string[]; limit?: number; label?: string } = {},
): Promise<Work[]> {
  const pos = positiveIds.map((x) => s2PaperId(x)).filter(Boolean);
  if (!pos.length) return [];
  const reqOpts = await s2RequestOpts(opts);
  const neg = (opts.negativeIds ?? []).map((x) => s2PaperId(x)).filter(Boolean);
  const limit = Math.min(500, Math.max(1, opts.limit ?? 20));
  const url = `${SEMANTIC_SCHOLAR_RECS}/papers/?fields=${S2_PAPER_FIELDS}&limit=${limit}`;
  const body = { positivePaperIds: pos, ...(neg.length ? { negativePaperIds: neg } : {}) };
  const r = await postJson<{ recommendedPapers?: S2Paper[] }>(url, body, reqOpts);
  return (r?.recommendedPapers ?? []).map((p) => fromSemanticScholar(p, opts.label ?? "recommendations")).filter((w) => w.id && w.title);
}

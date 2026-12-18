export interface SourceInfo {
  id: "openalex" | "arxiv" | "semanticscholar" | "pubmed" | "europepmc" | "unpaywall";
  name: string;
  host: string;
  kind: "search" | "open-access";
  needs: string;
  keyEnv?: string;
  optionalKey?: boolean;
  termsUrl: string;
}

export type SourceId = SourceInfo["id"];

export const SOURCES: readonly SourceInfo[] = [
  {
    id: "openalex",
    name: "OpenAlex",
    host: "api.openalex.org",
    kind: "search",
    needs: "No key required (optional OPENALEX_API_KEY for higher daily quota).",
    keyEnv: "OPENALEX_API_KEY",
    optionalKey: true,
    termsUrl: "https://openalex.org",
  },
  {
    id: "arxiv",
    name: "arXiv",
    host: "export.arxiv.org",
    kind: "search",
    needs: "No key required (waits 3 s between requests).",
    termsUrl: "https://info.arxiv.org/help/api/tou.html",
  },
  {
    id: "semanticscholar",
    name: "Semantic Scholar",
    host: "api.semanticscholar.org",
    kind: "search",
    needs: "Optional SEMANTIC_SCHOLAR_API_KEY; without it, waits about 1 s between requests.",
    keyEnv: "SEMANTIC_SCHOLAR_API_KEY",
    optionalKey: true,
    termsUrl: "https://api.semanticscholar.org",
  },
  {
    id: "pubmed",
    name: "PubMed",
    host: "eutils.ncbi.nlm.nih.gov",
    kind: "search",
    needs: "Optional NCBI_API_KEY (3 req/s without key, 10 req/s with key).",
    keyEnv: "NCBI_API_KEY",
    optionalKey: true,
    termsUrl: "https://www.ncbi.nlm.nih.gov/home/about/policies/",
  },
  {
    id: "europepmc",
    name: "Europe PMC",
    host: "www.ebi.ac.uk",
    kind: "search",
    needs: "No key required (also provides open-access JATS full-text XML by PMCID).",
    termsUrl: "https://europepmc.org/RestfulWebService",
  },
  {
    id: "unpaywall",
    name: "Unpaywall",
    host: "api.unpaywall.org",
    kind: "open-access",
    needs: "Requires UNPAYWALL_EMAIL in keys (~/.urt/keys.json or env); skipped without it.",
    keyEnv: "UNPAYWALL_EMAIL",
    optionalKey: false,
    termsUrl: "https://unpaywall.org/products/api",
  },
];

export const getSourceInfo = (id: string): SourceInfo | undefined => SOURCES.find((s) => s.id === id);

export { Work, Citation, decodeXmlEntities, tidyText, xmlTag } from "./types.ts";
export { OPENALEX, invertedAbstract, fromOpenAlex, searchOpenAlex, type OaWork } from "./openalex.ts";
export { ARXIV, arxivSearchQuery, fromArxiv, searchArxiv } from "./arxiv.ts";
export {
  SEMANTIC_SCHOLAR_GRAPH, SEMANTIC_SCHOLAR_RECS, S2_PAPER_FIELDS, S2_EDGE_FIELDS,
  s2PaperId, s2PathId, fromSemanticScholar, searchSemanticScholar, getSemanticScholarPaper,
  getSemanticScholarCitations, getSemanticScholarReferences, recommendSemanticScholar,
  type S2Paper,
} from "./semanticscholar.ts";
export { PUBMED, parsePubMedAbstracts, fromPubMed, searchPubMed, type PubMedArticleExtra } from "./pubmed.ts";
export {
  EUROPE_PMC, fromEuropePmc, searchEuropePmc, parseEuropePmcXml, fetchEuropePmcFullText,
  type EpmcResult, type FullTextSection, type FullTextPaper,
} from "./europepmc.ts";
export {
  UNPAYWALL, MISSING_UNPAYWALL_EMAIL_NOTE, lookupUnpaywall, enrichWithUnpaywall,
  type UnpaywallLocation, type UnpaywallLookup,
} from "./unpaywall.ts";
export { mergeWorks } from "./merge.ts";
export {
  SEARCH_LOG_FILE, SearchRun, SearchLogEntry, searchLogPath, appendSearchLog, readSearchLog, renderSearchLog,
} from "./log.ts";

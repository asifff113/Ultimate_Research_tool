# Literature sources

The sources service connects six scholarly metadata and open-access services behind one `Work` shape and one polite HTTP layer (`packages/core/src/scholar.ts`).

Only search terms, identifiers (DOIs, arXiv IDs, PMIDs, PMCIDs, Semantic Scholar IDs), and any keys you choose to save ever leave this computer. Your notes, manuscripts, and workspace files are never sent. Every request sends `User-Agent: UltimateResearchTool/0.1`.

## Sources at a glance

| Source | What it does | What leaves this computer | Keys / settings | Rate limits & pacing | Terms |
|---|---|---|---|---|---|
| **OpenAlex** (`api.openalex.org`) | Topic search, citations, topics, retraction flags, OA links | Search query words (`?search=…`); optional `api_key` | Optional `OPENALEX_API_KEY` | Without a key, a small daily allowance shared by everyone on your network; a free key raises it ([rate limits](https://help.openalex.org/how-to-use-the-api/rate-limits-and-authentication)); retries 429/5xx | [OpenAlex](https://openalex.org) |
| **arXiv** (`export.arxiv.org`) | Preprint Atom feed search | Up to 6 search words (`all:…`) | None | Waits ~3 s between requests | [arXiv API TOU](https://info.arxiv.org/help/api/tou.html) |
| **Semantic Scholar** (`api.semanticscholar.org`) | Search, paper lookup by DOI/arXiv/PMID, references and citations with `contexts`, `intents`, `isInfluential`, seed recommendations | Search query words, paper IDs (`DOI:…`, `ARXIV:…`, S2 IDs); optional `x-api-key` header | Optional `SEMANTIC_SCHOLAR_API_KEY` | Without a key the shared pool refuses most searches (HTTP 429, seen 2026-12-18), so Semantic Scholar is a default source only when you have saved a free key; it can still be chosen by name. With a key: 1 request/s introductory allocation (unverified) | [Semantic Scholar API](https://api.semanticscholar.org) |
| **PubMed** (`eutils.ncbi.nlm.nih.gov`) | `esearch` + `esummary` + `efetch` XML abstracts, returning PMID and PMCID | Search query (`term=…`), `tool=UltimateResearchTool`, PMIDs; optional `api_key` | Optional `NCBI_API_KEY` | Up to 3 req/s without a key (~350 ms gap); 10 req/s with a key (~110 ms gap) | [NCBI Policies](https://www.ncbi.nlm.nih.gov/home/about/policies/) |
| **Europe PMC** (`www.ebi.ac.uk`) | REST search (`resultType=core`) and open-access JATS full-text XML by PMCID | Search query (`query=…`) or PMCID (`/{PMCID}/fullTextXML`) | None | Reasonable use; polite retries on 429/5xx | [Europe PMC REST](https://europepmc.org/RestfulWebService) |
| **Unpaywall** (`api.unpaywall.org`) | Best open-access location (PDF URL, landing URL, licence, version) for a DOI | DOI and `email` query parameter | Required `UNPAYWALL_EMAIL` (skipped with a note if unset) | Soft limit of 100,000 calls/day; never hard-codes an email | [Unpaywall API](https://unpaywall.org/products/api) |

## Defaults, merging, and search log

- **Default search sources:** `searchLiterature` queries **OpenAlex**, **arXiv**, and **Semantic Scholar** unless `sources` is specified. If one source fails, a note is recorded and the remaining sources still return results.
- **Keys:** Set keys via environment variables or `~/.urt/keys.json` (`OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `NCBI_API_KEY`, `UNPAYWALL_EMAIL`). Without `UNPAYWALL_EMAIL`, Unpaywall calls are skipped with a clear note and zero network requests.
- **Full-text XML:** `fetchEuropePmcFullText` fetches JATS XML for open-access PMCIDs, extracts plain section headings and paragraphs, and discards the XML immediately.
- **Deduplication (`mergeWorks`):** Results are merged in order: DOI, then arXiv ID, then PMID, then title similarity plus publication year (within 2 years, when identifiers do not conflict), retaining every contributing source in `sources`.
- **PRISMA-S search log:** When a search runs with a folder or project, one JSON line is appended to `<folder>/search-log.jsonl` with timestamp, sources, exact query sent per source, filters, raw result count, and merged count. `renderSearchLog` renders the log as a PRISMA-S style Markdown table. Searches without a folder are not logged.

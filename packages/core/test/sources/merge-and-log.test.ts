import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Search, searchLiterature, Work } from "../../src/literature.ts";
import { mergeWorks, readSearchLog, renderSearchLog, SEARCH_LOG_FILE, SOURCES } from "../../src/sources/index.ts";
import type { Fetcher } from "../../src/scholar.ts";

const baseWork = (over: Partial<Work>): Work => ({
  id: "openalex:W1",
  title: "Clinical Trial Reporting",
  authors: ["Ada Lovelace"],
  year: "2022",
  venue: "JAMA",
  doi: "",
  arxiv: "",
  url: "https://example.org/1",
  abstract: "",
  citations: -1,
  type: "article",
  topic: "",
  retracted: false,
  openAccess: "",
  sources: ["openalex"],
  foundBy: ["topic"],
  ...over,
});

test("SOURCES registry lists every database with id, name, host, and requirements", () => {
  assert.deepEqual(
    SOURCES.map((s) => s.id),
    ["openalex", "arxiv", "semanticscholar", "pubmed", "europepmc", "unpaywall"],
  );
  for (const s of SOURCES) {
    assert.ok(s.name && s.host && s.needs && s.termsUrl);
  }
});

test("mergeWorks merges by DOI, arXiv id, PMID, and title similarity + year while preserving distinct works", () => {
  const byDoiA = baseWork({ id: "openalex:W1", doi: "10.1000/abc", citations: 14, sources: ["openalex"] });
  const byDoiB = baseWork({
    id: "pmid:123",
    title: "Slightly different subtitle",
    doi: "https://doi.org/10.1000/ABC",
    pmid: "123",
    pmcid: "PMC999",
    s2: "s2hex",
    fieldsOfStudy: ["Medicine"],
    sources: ["pubmed"],
  });
  const byArxivA = baseWork({ id: "arxiv:2101.00001", title: "Neural Search", arxiv: "2101.00001", sources: ["arxiv"] });
  const byArxivB = baseWork({
    id: "s2:abc",
    title: "Neural Search Extended",
    arxiv: "2101.00001v2",
    s2: "abc",
    oaUrl: "https://arxiv.org/pdf/2101.00001",
    sources: ["semanticscholar"],
  });
  const byPmidA = baseWork({ id: "pmid:555", title: "Cohort A", pmid: "555", sources: ["pubmed"] });
  const byPmidB = baseWork({ id: "epmc:555", title: "Cohort Study A", pmid: "555", pmcid: "PMC555", sources: ["europepmc"] });
  const byTitleA = baseWork({ id: "openalex:W9", title: "A randomized controlled trial of reading interventions", year: "2020", sources: ["openalex"] });
  const byTitleB = baseWork({ id: "epmc:9", title: "Randomized controlled trial of reading interventions.", year: "2021", oaLicence: "cc-by", sources: ["europepmc"] });
  const distinct = baseWork({ id: "openalex:W10", title: "Randomized controlled trial of reading interventions", year: "2010", sources: ["openalex"] });
  const diffDoi = baseWork({ id: "doi:10.1000/other", title: "Clinical Trial Reporting", doi: "10.1000/other", year: "2022", sources: ["crossref"] });

  const merged = mergeWorks([byDoiA, byDoiB, byArxivA, byArxivB, byPmidA, byPmidB, byTitleA, byTitleB, distinct, diffDoi]);
  assert.equal(merged.length, 6);
  assert.deepEqual(merged[0]!.sources, ["openalex", "pubmed"]);
  assert.equal(merged[0]!.pmid, "123");
  assert.equal(merged[0]!.pmcid, "PMC999");
  assert.equal(merged[0]!.citations, 14);
  assert.deepEqual(merged[0]!.fieldsOfStudy, ["Medicine"]);

  assert.deepEqual(merged[1]!.sources, ["arxiv", "semanticscholar"]);
  assert.equal(merged[1]!.oaUrl, "https://arxiv.org/pdf/2101.00001");

  assert.deepEqual(merged[2]!.sources, ["pubmed", "europepmc"]);
  assert.equal(merged[2]!.pmcid, "PMC555");

  assert.deepEqual(merged[3]!.sources, ["openalex", "europepmc"]);
  assert.equal(merged[3]!.oaLicence, "cc-by");
});

test("legacy Work and Search JSON without optional fields still validate cleanly", () => {
  const legacyWork = {
    id: "openalex:W1",
    title: "Old record",
    authors: ["Jane Doe"],
    year: "2020",
    venue: "Journal",
    doi: "",
    arxiv: "",
    url: "https://openalex.org/W1",
    abstract: "",
    citations: 5,
    type: "article",
    topic: "Education",
    retracted: false,
    openAccess: "",
    sources: ["openalex"],
    foundBy: ["topic"],
  };
  assert.ok(Work.safeParse(legacyWork).success);
  assert.ok(
    Search.safeParse({
      createdAt: "2026-01-01T00:00:00.000Z",
      queries: [{ label: "topic", words: "old" }],
      sources: ["openalex"],
      works: [legacyWork],
      themes: [{ name: "Results", works: ["openalex:W1"] }],
      groupedBy: "words in the results",
      notes: [],
    }).success,
  );
});

test("searchLiterature adds Semantic Scholar to the defaults only with a key, logs per folder, and skips log without folder", async () => {
  const seenHosts: string[] = [];
  const fetcher: Fetcher = async (url) => {
    seenHosts.push(new URL(url).host);
    if (url.includes("api.openalex.org")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ results: [{ id: "https://openalex.org/W1", doi: "10.1000/shared", title: "Shared paper", publication_year: 2023, cited_by_count: 10 }] }),
        headers: { get: () => null },
      };
    }
    if (url.includes("export.arxiv.org")) {
      return {
        ok: true,
        status: 200,
        text: async () => "<feed><entry><id>http://arxiv.org/abs/2301.00001v1</id><title>ArXiv paper</title><published>2023-01-01</published></entry></feed>",
        headers: { get: () => null },
      };
    }
    if (url.includes("api.semanticscholar.org")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ paperId: "s2one", externalIds: { DOI: "10.1000/shared" }, title: "Shared paper", year: 2023 }] }),
        headers: { get: () => null },
      };
    }
    if (url.includes("eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ esearchresult: { idlist: ["42"] } }), headers: { get: () => null } };
    }
    if (url.includes("eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ result: { uids: ["42"], "42": { uid: "42", title: "PubMed hit", pubdate: "2024", articleids: [] } } }),
        headers: { get: () => null },
      };
    }
    if (url.includes("eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch")) {
      return { ok: true, status: 200, text: async () => "<PubmedArticleSet></PubmedArticleSet>", headers: { get: () => null } };
    }
    return { ok: false, status: 500, text: async () => "boom", headers: { get: () => null } };
  };

  // Without a Semantic Scholar key, its keyless pool is not asked by default.
  const savedKey = process.env.SEMANTIC_SCHOLAR_API_KEY;
  delete process.env.SEMANTIC_SCHOLAR_API_KEY;
  const keyless = await searchLiterature({ topic: "shared retrieval", fetcher, pause: 0 });
  assert.deepEqual(keyless.sources, ["openalex", "arxiv"]);
  assert.deepEqual(seenHosts, ["api.openalex.org", "export.arxiv.org"]);
  seenHosts.length = 0;

  // With a key it joins the defaults. Without a folder, no search-log.jsonl is created.
  process.env.SEMANTIC_SCHOLAR_API_KEY = "test-key";
  const noFolder = await searchLiterature({ topic: "shared retrieval", fetcher, pause: 0 }).finally(() => {
    if (savedKey === undefined) delete process.env.SEMANTIC_SCHOLAR_API_KEY;
    else process.env.SEMANTIC_SCHOLAR_API_KEY = savedKey;
  });
  assert.deepEqual(seenHosts, ["api.openalex.org", "export.arxiv.org", "api.semanticscholar.org"]);
  assert.deepEqual(noFolder.sources, ["openalex", "arxiv", "semanticscholar"]);
  assert.equal(noFolder.works.length, 2);
  assert.deepEqual(noFolder.works[0]!.sources, ["openalex", "semanticscholar"]);

  // With a folder, one log entry is written and renders as a PRISMA-S Markdown table.
  const folder = mkdtempSync(join(tmpdir(), "urt-search-log-"));
  const logged = await searchLiterature({
    topic: "clinical trial | bias",
    sources: ["pubmed", "europepmc"],
    folder,
    limit: 12,
    filters: { language: "en" },
    fetcher,
    pause: 0,
  });
  assert.equal(logged.works.length, 1);
  assert.match(logged.notes[0]!, /Europe PMC: www\.ebi\.ac\.uk answered HTTP 500/);
  assert.ok(existsSync(join(folder, SEARCH_LOG_FILE)));

  const entries = readSearchLog(folder);
  assert.equal(entries.length, 1);
  assert.equal(entries[0]!.source, "pubmed, europepmc");
  assert.equal(entries[0]!.query, "clinical trial | bias");
  assert.equal(entries[0]!.resultCount, 1);
  assert.equal(entries[0]!.afterMerge, 1);
  assert.deepEqual(entries[0]!.filters, { limit: 12, language: "en" });

  const md = renderSearchLog(folder);
  assert.match(md, /^\| Date \| Source \| Exact Query \| Filters \| Results \| After Merge \|/);
  assert.match(md, /\| pubmed \| `clinical trial \\\| bias` \| limit=12, language=en \| 1 \| 1 \|/);
  assert.match(md, /\| europepmc \| `clinical trial \\\| bias` \| limit=12, language=en \| 0 \(error: /);
  assert.equal(renderSearchLog([]), "No searches recorded yet.");
});

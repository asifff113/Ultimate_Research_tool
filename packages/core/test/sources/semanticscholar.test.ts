import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getSemanticScholarCitations,
  getSemanticScholarPaper,
  getSemanticScholarReferences,
  recommendSemanticScholar,
  s2PaperId,
  s2PathId,
  searchSemanticScholar,
} from "../../src/sources/semanticscholar.ts";
import { USER_AGENT, type Fetcher } from "../../src/scholar.ts";

const S2_PAPER = {
  paperId: "649def34f8be52c8b66281af98ae884c09aef38b",
  externalIds: {
    DOI: "10.18653/V1/2020.ACL-MAIN.447",
    ArXiv: "2004.14041",
    PubMed: "32100000",
    PubMedCentral: "PMC7123456",
  },
  url: "https://www.semanticscholar.org/paper/649def34f8be52c8b66281af98ae884c09aef38b",
  title: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
  abstract: "Large pre-trained language models store factual knowledge in parameters.",
  venue: "NeurIPS",
  year: 2020,
  citationCount: 8400,
  isOpenAccess: true,
  openAccessPdf: { url: "https://arxiv.org/pdf/2004.14041.pdf", status: "GREEN", license: "cc-by" },
  fieldsOfStudy: ["Computer Science"],
  publicationTypes: ["Conference"],
  authors: [{ authorId: "1", name: "Patrick Lewis" }, { authorId: "2", name: "Ethan Perez" }],
};

const CITATION_EDGE = {
  contexts: ["Building on RAG (Lewis et al., 2020), we index external passages."],
  intents: ["Methodology"],
  isInfluential: true,
  citingPaper: {
    paperId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    externalIds: { DOI: "10.1145/3404835.3462891" },
    title: "Dense Passage Retrieval Extensions",
    year: 2022,
    citationCount: 45,
    authors: [{ name: "Ada Lovelace" }],
  },
};

const REFERENCE_EDGE = {
  contexts: ["Earlier neural retrievers used dual encoders."],
  intents: ["Background"],
  isInfluential: false,
  citedPaper: {
    paperId: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    externalIds: { ArXiv: "2004.04906" },
    title: "Dense Passage Retrieval for Open-Domain Question Answering",
    year: 2020,
    citationCount: 3200,
    authors: [{ name: "Vladimir Karpukhin" }],
  },
};

test("Semantic Scholar searches, looks up DOI/arXiv, fetches citations/references/recommendations, and handles key + 429", async () => {
  assert.equal(s2PaperId("https://doi.org/10.18653/V1/2020.ACL-MAIN.447"), "DOI:10.18653/v1/2020.acl-main.447");
  assert.equal(s2PathId("10.18653/v1/2020.acl-main.447"), "DOI:10.18653%2Fv1%2F2020.acl-main.447");
  assert.equal(s2PathId("2004.14041v2"), "ARXIV:2004.14041");

  const calls: { url: string; method?: string; headers: Record<string, string>; body?: string }[] = [];
  let retries = 0;
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (url.includes("/paper/search") && retries === 0) {
      retries++;
      return { ok: false, status: 429, text: async () => "rate limit", headers: { get: () => null } };
    }
    if (url.includes("/paper/search")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ total: 1, data: [S2_PAPER] }), headers: { get: () => null } };
    }
    if (url.includes("/citations")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: [CITATION_EDGE] }), headers: { get: () => null } };
    }
    if (url.includes("/references")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [REFERENCE_EDGE, { contexts: [], intents: [], isInfluential: false, citedPaper: null }] }),
        headers: { get: () => null },
      };
    }
    if (url.includes("/recommendations/v1/papers/")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ recommendedPapers: [S2_PAPER] }), headers: { get: () => null } };
    }
    if (url.includes("/paper/DOI:") || url.includes("/paper/ARXIV:")) {
      return { ok: true, status: 200, text: async () => JSON.stringify(S2_PAPER), headers: { get: () => null } };
    }
    return { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  };

  const prev = process.env.SEMANTIC_SCHOLAR_API_KEY;
  try {
    process.env.SEMANTIC_SCHOLAR_API_KEY = "";
    const works = await searchSemanticScholar("retrieval augmented generation", "topic", 5, { fetcher, pause: 0 });
    assert.equal(retries, 1, "429 triggered retry");
    assert.equal(works.length, 1);
    const w = works[0]!;
    assert.equal(w.id, "doi:10.18653/v1/2020.acl-main.447");
    assert.equal(w.arxiv, "2004.14041");
    assert.equal(w.pmid, "32100000");
    assert.equal(w.pmcid, "PMC7123456");
    assert.equal(w.s2, S2_PAPER.paperId);
    assert.deepEqual(w.fieldsOfStudy, ["Computer Science"]);
    assert.equal(w.oaUrl, "https://arxiv.org/pdf/2004.14041.pdf");
    assert.equal(w.oaLicence, "cc-by");
    assert.equal(calls[0]!.headers["user-agent"], USER_AGENT);
    assert.equal(calls[0]!.headers["x-api-key"], undefined);

    process.env.SEMANTIC_SCHOLAR_API_KEY = "s2-secret";
    const byDoi = await getSemanticScholarPaper("10.18653/v1/2020.acl-main.447", { fetcher, pause: 0 });
    assert.equal(byDoi?.s2, S2_PAPER.paperId);
    assert.equal(calls.at(-1)!.headers["x-api-key"], "s2-secret");
    assert.match(calls.at(-1)!.url, /\/paper\/DOI:10\.18653%2Fv1%2F2020\.acl-main\.447\?/);

    const byArxiv = await getSemanticScholarPaper("arxiv:2004.14041", { fetcher, pause: 0 });
    assert.equal(byArxiv?.arxiv, "2004.14041");
    assert.match(calls.at(-1)!.url, /\/paper\/ARXIV:2004\.14041\?/);

    assert.equal(await getSemanticScholarPaper("s2:missing", { fetcher, pause: 0 }), null);

    const citations = await getSemanticScholarCitations("10.18653/v1/2020.acl-main.447", { fetcher, pause: 0 });
    assert.equal(citations.length, 1);
    assert.equal(citations[0]!.isInfluential, true);
    assert.deepEqual(citations[0]!.intents, ["Methodology"]);
    assert.match(citations[0]!.contexts[0]!, /Building on RAG/);
    assert.equal(citations[0]!.work.title, "Dense Passage Retrieval Extensions");
    assert.match(calls.at(-1)!.url, /fields=contexts,intents,isInfluential,/);

    const refs = await getSemanticScholarReferences("2004.14041", { fetcher, pause: 0 });
    assert.equal(refs.length, 1, "null citedPaper edges are skipped");
    assert.equal(refs[0]!.isInfluential, false);
    assert.deepEqual(refs[0]!.intents, ["Background"]);
    assert.equal(refs[0]!.work.arxiv, "2004.04906");

    assert.deepEqual(await recommendSemanticScholar([], { fetcher, pause: 0 }), []);
    const recs = await recommendSemanticScholar(["10.18653/v1/2020.acl-main.447"], {
      negativeIds: ["2004.04906"],
      limit: 3,
      fetcher,
      pause: 0,
    });
    assert.equal(recs.length, 1);
    const postCall = calls.at(-1)!;
    assert.equal(postCall.method, "POST");
    assert.deepEqual(JSON.parse(postCall.body!), {
      positivePaperIds: ["DOI:10.18653/v1/2020.acl-main.447"],
      negativePaperIds: ["ARXIV:2004.04906"],
    });

    process.env.SEMANTIC_SCHOLAR_API_KEY = "";
    const t0 = Date.now();
    await searchSemanticScholar("one", "topic", 1, { fetcher, pause: 25 });
    await searchSemanticScholar("two", "topic", 1, { fetcher, pause: 25 });
    assert.ok(Date.now() - t0 >= 15, "without an API key, consecutive Semantic Scholar requests pause");
  } finally {
    if (prev === undefined) delete process.env.SEMANTIC_SCHOLAR_API_KEY;
    else process.env.SEMANTIC_SCHOLAR_API_KEY = prev;
  }
});

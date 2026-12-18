import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePubMedAbstracts, searchPubMed } from "../../src/sources/pubmed.ts";
import { USER_AGENT, type Fetcher } from "../../src/scholar.ts";

const ESEARCH = {
  esearchresult: {
    count: "2",
    idlist: ["33248227", "39999999"],
  },
};

const ESUMMARY = {
  result: {
    uids: ["33248227", "39999999"],
    "33248227": {
      uid: "33248227",
      pubdate: "2020 Dec",
      source: "Nature",
      fulljournalname: "Nature",
      title: "Highly accurate protein structure prediction.",
      authors: [{ name: "Jumper J" }, { name: "Evans R" }],
      pubtype: ["Journal Article"],
      articleids: [
        { idtype: "pubmed", value: "33248227" },
        { idtype: "pmc", value: "PMC7738211" },
        { idtype: "doi", value: "10.1038/s41586-020-3000-x" },
      ],
    },
    "39999999": {
      uid: "39999999",
      pubdate: "2024 Jan",
      source: "J Med",
      title: "Study without DOI",
      authors: [{ name: "Lee K" }],
      pubtype: ["Journal Article", "Retracted Publication"],
      articleids: [{ idtype: "pubmed", value: "39999999" }],
    },
  },
};

const EFETCH_XML = `<?xml version="1.0" ?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE">
      <PMID Version="1">33248227</PMID>
      <Article>
        <ArticleTitle>Highly accurate protein structure prediction.</ArticleTitle>
        <Abstract>
          <AbstractText Label="BACKGROUND">Proteins fold into 3D shapes.</AbstractText>
          <AbstractText Label="RESULTS">Our network achieves atomic accuracy.</AbstractText>
        </Abstract>
      </Article>
      <CommentsCorrectionsList>
        <CommentsCorrections RefType="Cites"><PMID Version="1">11111111</PMID></CommentsCorrections>
      </CommentsCorrectionsList>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">33248227</ArticleId>
        <ArticleId IdType="pmc">PMC7738211</ArticleId>
        <ArticleId IdType="doi">10.1038/s41586-020-3000-x</ArticleId>
      </ArticleIdList>
      <ReferenceList>
        <Reference>
          <ArticleIdList>
            <ArticleId IdType="pmc">PMC1111111</ArticleId>
            <ArticleId IdType="doi">10.1000/ref-should-not-leak</ArticleId>
          </ArticleIdList>
        </Reference>
      </ReferenceList>
    </PubmedData>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">39999999</PMID>
      <Article>
        <ArticleTitle>Study without DOI</ArticleTitle>
        <Abstract><AbstractText>Plain abstract text.</AbstractText></Abstract>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList><ArticleId IdType="pubmed">39999999</ArticleId></ArticleIdList>
      <ReferenceList>
        <Reference><ArticleIdList><ArticleId IdType="pmc">PMC8888888</ArticleId></ArticleIdList></Reference>
      </ReferenceList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

test("PubMed adapter chains esearch, esummary, and efetch, keeps PMID/PMCID, and ignores reference IDs", async () => {
  const parsed = parsePubMedAbstracts(EFETCH_XML);
  assert.equal(parsed.get("33248227")?.abstract, "BACKGROUND: Proteins fold into 3D shapes. RESULTS: Our network achieves atomic accuracy.");
  assert.equal(parsed.get("33248227")?.pmcid, "PMC7738211");
  assert.equal(parsed.get("39999999")?.pmcid, undefined, "reference PMCIDs must not leak onto the article");
  assert.equal(parsed.get("11111111"), undefined, "comment PMIDs must not be treated as articles");

  const urls: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    assert.equal(init.headers["user-agent"], USER_AGENT);
    urls.push(url);
    if (url.includes("esearch.fcgi")) {
      const body = url.includes("empty") ? { esearchresult: { idlist: [] } } : ESEARCH;
      return { ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } };
    }
    if (url.includes("esummary.fcgi")) {
      return { ok: true, status: 200, text: async () => JSON.stringify(ESUMMARY), headers: { get: () => null } };
    }
    if (url.includes("efetch.fcgi")) {
      return { ok: true, status: 200, text: async () => EFETCH_XML, headers: { get: () => null } };
    }
    return { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  };

  const prev = process.env.NCBI_API_KEY;
  try {
    process.env.NCBI_API_KEY = "";
    const works = await searchPubMed("protein structure", "topic", 5, { fetcher, pause: 0 });
    assert.equal(works.length, 2);
    assert.equal(urls.length, 3);
    assert.doesNotMatch(urls[0]!, /api_key=/);
    assert.equal(works[0]!.id, "doi:10.1038/s41586-020-3000-x");
    assert.equal(works[0]!.pmid, "33248227");
    assert.equal(works[0]!.pmcid, "PMC7738211");
    assert.equal(works[0]!.year, "2020");
    assert.match(works[0]!.abstract, /^BACKGROUND: Proteins fold/);
    assert.equal(works[0]!.openAccess, "https://pmc.ncbi.nlm.nih.gov/articles/PMC7738211/");

    assert.equal(works[1]!.id, "pmid:39999999");
    assert.equal(works[1]!.pmid, "39999999");
    assert.equal(works[1]!.pmcid, undefined);
    assert.equal(works[1]!.retracted, true);

    urls.length = 0;
    process.env.NCBI_API_KEY = "ncbi-key";
    assert.deepEqual(await searchPubMed("empty", "topic", 5, { fetcher, pause: 0 }), []);
    assert.equal(urls.length, 1, "empty esearch skips esummary and efetch");
    assert.match(urls[0]!, /api_key=ncbi-key/);
  } finally {
    if (prev === undefined) delete process.env.NCBI_API_KEY;
    else process.env.NCBI_API_KEY = prev;
  }
});

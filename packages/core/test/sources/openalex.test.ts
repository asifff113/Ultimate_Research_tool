import { test } from "node:test";
import assert from "node:assert/strict";
import { fromOpenAlex, invertedAbstract, searchOpenAlex } from "../../src/sources/openalex.ts";
import { USER_AGENT, type Fetcher } from "../../src/scholar.ts";

const FIXTURE = {
  results: [
    {
      id: "https://openalex.org/W2741809807",
      doi: "https://doi.org/10.1038/s41586-020-3000-x",
      title: "Large-scale <i>protein</i> structure prediction",
      publication_year: 2020,
      authorships: [{ author: { display_name: "John Jumper" } }, { author: { display_name: "Demis Hassabis" } }],
      primary_location: { source: { display_name: "Nature" }, landing_page_url: "https://www.nature.com/articles/s41586-020-3000-x" },
      cited_by_count: 14200,
      abstract_inverted_index: { Accurate: [0], protein: [1], folding: [2], matters: [3] },
      primary_topic: { display_name: "Protein Structure Prediction" },
      type: "article",
      is_retracted: false,
      open_access: { oa_url: "https://www.nature.com/articles/s41586-020-3000-x.pdf" },
    },
    {
      id: "https://openalex.org/W999999",
      doi: "https://doi.org/10.48550/arXiv.2101.00001",
      title: "arXiv preprint via OpenAlex",
      publication_year: 2021,
      authorships: [],
      primary_location: null,
      cited_by_count: 0,
      abstract_inverted_index: null,
      primary_topic: null,
      type: "preprint",
      is_retracted: false,
      open_access: { oa_url: null },
    },
  ],
};

test("OpenAlex adapter maps works, inverted abstracts, and optional API keys", async () => {
  assert.equal(invertedAbstract({ b: [1], a: [0, 2] }), "a b a");
  assert.equal(invertedAbstract(null), "");

  const direct = fromOpenAlex(FIXTURE.results[0]!, "topic");
  assert.equal(direct.id, "doi:10.1038/s41586-020-3000-x");
  assert.equal(direct.title, "Large-scale protein structure prediction");
  assert.equal(direct.abstract, "Accurate protein folding matters");
  assert.equal(direct.oaUrl, "https://www.nature.com/articles/s41586-020-3000-x.pdf");
  assert.deepEqual(direct.sources, ["openalex"]);

  const arxivViaOa = fromOpenAlex(FIXTURE.results[1]!, "topic");
  assert.equal(arxivViaOa.arxiv, "2101.00001");
  assert.equal(arxivViaOa.oaUrl, undefined);

  const calls: { url: string; ua: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, ua: init.headers["user-agent"]! });
    return { ok: true, status: 200, text: async () => JSON.stringify(FIXTURE), headers: { get: () => null } };
  };

  const prev = process.env.OPENALEX_API_KEY;
  try {
    process.env.OPENALEX_API_KEY = "";
    const works = await searchOpenAlex("protein folding", "topic", 10, { fetcher, pause: 0 });
    assert.equal(works.length, 2);
    assert.equal(calls[0]!.ua, USER_AGENT);
    assert.match(calls[0]!.url, /^https:\/\/api\.openalex\.org\/works\?search=protein%20folding&per-page=10/);
    assert.doesNotMatch(calls[0]!.url, /api_key=/);

    process.env.OPENALEX_API_KEY = "oa-test-key";
    await searchOpenAlex("protein folding", "topic", 5, { fetcher, pause: 0 });
    assert.match(calls[1]!.url, /&api_key=oa-test-key$/);
  } finally {
    if (prev === undefined) delete process.env.OPENALEX_API_KEY;
    else process.env.OPENALEX_API_KEY = prev;
  }
});

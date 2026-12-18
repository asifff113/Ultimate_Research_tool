import { test } from "node:test";
import assert from "node:assert/strict";
import { arxivSearchQuery, fromArxiv, searchArxiv } from "../../src/sources/arxiv.ts";
import { USER_AGENT, type Fetcher } from "../../src/scholar.ts";

const ARXIV_FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2305.10403v2</id>
    <published>2023-05-17T17:00:00Z</published>
    <title>PaLM 2 &amp;
      Reasoning</title>
    <summary>We evaluate reasoning across multilingual benchmarks &lt;i&gt;and&lt;/i&gt; code.</summary>
    <author><name>Rohan Anil</name></author>
    <author><name>Andrew M. Dai</name></author>
    <arxiv:doi>10.48550/arXiv.2305.10403</arxiv:doi>
    <arxiv:journal_ref>Technical Report 2023</arxiv:journal_ref>
    <arxiv:primary_category term="cs.CL" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/error</id>
    <title>Error</title>
    <summary>Bad query</summary>
  </entry>
</feed>`;

test("arXiv adapter parses Atom entries, ignores error entries, and builds search queries", async () => {
  assert.equal(arxivSearchQuery("one two three four five six seven"), "all:one+AND+all:two+AND+all:three+AND+all:four+AND+all:five+AND+all:six");

  const parsed = fromArxiv(ARXIV_FEED, "topic");
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]!.id, "doi:10.48550/arxiv.2305.10403");
  assert.equal(parsed[0]!.arxiv, "2305.10403");
  assert.equal(parsed[0]!.title, "PaLM 2 & Reasoning");
  assert.equal(parsed[0]!.year, "2023");
  assert.equal(parsed[0]!.venue, "Technical Report 2023");
  assert.equal(parsed[0]!.topic, "cs.CL");
  assert.equal(parsed[0]!.openAccess, "https://arxiv.org/pdf/2305.10403");
  assert.equal(parsed[0]!.oaUrl, "https://arxiv.org/pdf/2305.10403");

  const seen: { url: string; ua: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    seen.push({ url, ua: init.headers["user-agent"]! });
    return { ok: true, status: 200, text: async () => ARXIV_FEED, headers: { get: () => null } };
  };
  const works = await searchArxiv("reasoning benchmarks", "topic", 7, { fetcher, pause: 0 });
  assert.equal(works.length, 1);
  assert.equal(seen[0]!.ua, USER_AGENT);
  assert.match(seen[0]!.url, /^https:\/\/export\.arxiv\.org\/api\/query\?search_query=all:reasoning\+AND\+all:benchmarks&start=0&max_results=7&sortBy=relevance$/);
});

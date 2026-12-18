import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchEuropePmcFullText, parseEuropePmcXml, searchEuropePmc } from "../../src/sources/europepmc.ts";
import { USER_AGENT, type Fetcher } from "../../src/scholar.ts";

const EPMC_SEARCH = {
  resultList: {
    result: [
      {
        id: "37917583",
        source: "MED",
        pmid: "37917583",
        pmcid: "PMC10680139",
        doi: "10.1016/j.celrep.2023.113339",
        title: "Organoid models of human disease",
        authorList: { author: [{ fullName: "Smith John" }, { firstName: "Jane", lastName: "Doe" }] },
        journalInfo: { journal: { title: "Cell Reports" } },
        pubYear: "2023",
        abstractText: "Organoids model disease mechanisms.",
        citedByCount: 19,
        pubTypeList: { pubType: ["Journal Article"] },
        isOpenAccess: "Y",
        fullTextUrlList: {
          fullTextUrl: [
            { availability: "Subscription required", availabilityCode: "S", documentStyle: "doi", url: "https://doi.org/10.1016/j.celrep.2023.113339" },
            { availability: "Open access", availabilityCode: "OA", documentStyle: "pdf", url: "https://europepmc.org/articles/PMC10680139?pdf=render" },
          ],
        },
      },
      {
        id: "PPR123",
        source: "PPR",
        title: "Preprint without DOI",
        authorString: "Patel A., Gomez M.",
        pubYear: "2024",
        isOpenAccess: "N",
      },
    ],
  },
};

const JATS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<article article-type="research-article">
  <front>
    <article-meta>
      <title-group><article-title>Effects of <italic>in vitro</italic> training &amp; rest</article-title></title-group>
      <abstract>
        <sec><title>Background</title><p>Cells adapt to stress (<italic>p</italic> &lt; 0.05).</p></sec>
      </abstract>
    </article-meta>
  </front>
  <body>
    <sec id="s1">
      <title>Introduction</title>
      <p>Stress pathways are conserved <xref ref-type="bibr" rid="r1">[1]</xref>.</p>
      <fig id="f1"><caption><p>Figure 1 caption should be skipped.</p></caption></fig>
    </sec>
    <sec id="s2">
      <title>Methods</title>
      <p>Cells were cultured for 24 h.</p>
      <sec id="s2.1">
        <title>Statistics</title>
        <p>Groups were compared using t-tests.</p>
      </sec>
      <table-wrap id="t1"><caption><p>Table 1 caption should be skipped.</p></caption></table-wrap>
    </sec>
  </body>
  <back>
    <ref-list><ref id="r1"><p>Reference text should be ignored.</p></ref></ref-list>
  </back>
</article>`;

test("Europe PMC searches core metadata and extracts plain full-text sections without keeping XML", async () => {
  const seen: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    assert.equal(init.headers["user-agent"], USER_AGENT);
    seen.push(url);
    if (url.includes("/search?")) {
      return { ok: true, status: 200, text: async () => JSON.stringify(EPMC_SEARCH), headers: { get: () => null } };
    }
    if (url.includes("/PMC10680139/fullTextXML")) {
      return { ok: true, status: 200, text: async () => JATS_XML, headers: { get: () => null } };
    }
    return { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  };

  const works = await searchEuropePmc("organoid disease", "topic", 10, { fetcher, pause: 0 });
  assert.equal(works.length, 2);
  assert.match(seen[0]!, /resultType=core&format=json&pageSize=10/);
  assert.equal(works[0]!.pmid, "37917583");
  assert.equal(works[0]!.pmcid, "PMC10680139");
  assert.equal(works[0]!.oaUrl, "https://europepmc.org/articles/PMC10680139?pdf=render");
  assert.deepEqual(works[0]!.authors, ["Smith John", "Jane Doe"]);
  assert.deepEqual(works[1]!.authors, ["Patel A", "Gomez M"]);
  assert.equal(works[1]!.id, "europepmc:PPR:PPR123");

  const full = await fetchEuropePmcFullText(works[0]!, { fetcher, pause: 0 });
  assert.ok(full);
  assert.equal(full.pmcid, "PMC10680139");
  assert.equal(full.title, "Effects of in vitro training & rest");
  assert.deepEqual(full.sections, [
    { heading: "Abstract: Background", paragraphs: ["Cells adapt to stress (p < 0.05)."] },
    { heading: "Introduction", paragraphs: ["Stress pathways are conserved [1]."] },
    { heading: "Methods", paragraphs: ["Cells were cultured for 24 h."] },
    { heading: "Statistics", paragraphs: ["Groups were compared using t-tests."] },
  ]);
  const serialized = JSON.stringify(full);
  assert.doesNotMatch(serialized, /<\/?(?:sec|p|title|italic|xref|article|front|body)>/);
  assert.doesNotMatch(serialized, /caption should be skipped|Reference text should be ignored/);

  assert.equal(await fetchEuropePmcFullText("PMC99999999", { fetcher, pause: 0 }), null);
  assert.equal(await fetchEuropePmcFullText({}, { fetcher, pause: 0 }), null);

  const rawParsed = parseEuropePmcXml("<article><body><p>Single paragraph.</p></body></article>", "12345");
  assert.equal(rawParsed.pmcid, "PMC12345");
  assert.deepEqual(rawParsed.sections, [{ heading: "Body", paragraphs: ["Single paragraph."] }]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { enrichWithUnpaywall, lookupUnpaywall, MISSING_UNPAYWALL_EMAIL_NOTE } from "../../src/sources/unpaywall.ts";
import type { Work } from "../../src/sources/types.ts";
import { USER_AGENT, type Fetcher } from "../../src/scholar.ts";

const SAMPLE_WORK: Work = {
  id: "doi:10.7717/peerj.4375",
  title: "The state of OA: a large-scale analysis",
  authors: ["Heather Piwowar"],
  year: "2018",
  venue: "PeerJ",
  doi: "10.7717/peerj.4375",
  arxiv: "",
  url: "https://doi.org/10.7717/peerj.4375",
  abstract: "",
  citations: 1000,
  type: "article",
  topic: "",
  retracted: false,
  openAccess: "",
  sources: ["openalex"],
  foundBy: ["topic"],
};

test("Unpaywall is skipped cleanly without an email, and enriches OA PDF + licence when set", async () => {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    assert.equal(init.headers["user-agent"], USER_AGENT);
    calls.push(url);
    if (url.includes("10.7717%2Fpeerj.4375")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            doi: "10.7717/peerj.4375",
            is_oa: true,
            oa_status: "gold",
            best_oa_location: {
              url: "https://peerj.com/articles/4375.pdf",
              url_for_pdf: "https://peerj.com/articles/4375.pdf",
              url_for_landing_page: "https://peerj.com/articles/4375/",
              license: "cc-by",
              version: "publishedVersion",
              host_type: "publisher",
              is_best: true,
            },
          }),
        headers: { get: () => null },
      };
    }
    return { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  };

  const prev = process.env.UNPAYWALL_EMAIL;
  try {
    process.env.UNPAYWALL_EMAIL = "";
    const skipped = await lookupUnpaywall("10.7717/peerj.4375", { fetcher, pause: 0 });
    assert.equal(skipped.best, null);
    assert.equal(skipped.note, MISSING_UNPAYWALL_EMAIL_NOTE);
    assert.equal(calls.length, 0, "no network request is sent without UNPAYWALL_EMAIL");

    const skippedEnrich = await enrichWithUnpaywall([SAMPLE_WORK], { fetcher, pause: 0 });
    assert.equal(skippedEnrich.note, MISSING_UNPAYWALL_EMAIL_NOTE);
    assert.equal(calls.length, 0);

    process.env.UNPAYWALL_EMAIL = "researcher@example.edu";
    const found = await lookupUnpaywall("https://doi.org/10.7717/peerj.4375", { fetcher, pause: 0 });
    assert.equal(found.isOa, true);
    assert.equal(found.best?.pdfUrl, "https://peerj.com/articles/4375.pdf");
    assert.equal(found.best?.licence, "cc-by");
    assert.equal(found.best?.version, "publishedVersion");
    assert.equal(calls[0]!, "https://api.unpaywall.org/v2/10.7717%2Fpeerj.4375?email=researcher%40example.edu");

    const enriched = await enrichWithUnpaywall([SAMPLE_WORK, { ...SAMPLE_WORK, id: "arxiv:2101.00001", doi: "" }], { fetcher, pause: 0 });
    assert.equal(enriched.note, undefined);
    assert.equal(enriched.works[0]!.oaUrl, "https://peerj.com/articles/4375.pdf");
    assert.equal(enriched.works[0]!.oaLicence, "cc-by");
    assert.equal(enriched.works[0]!.openAccess, "https://peerj.com/articles/4375.pdf");
    assert.deepEqual(enriched.works[0]!.sources, ["openalex", "unpaywall"]);
    assert.equal(calls.length, 2, "work without DOI was not queried");
  } finally {
    if (prev === undefined) delete process.env.UNPAYWALL_EMAIL;
    else process.env.UNPAYWALL_EMAIL = prev;
  }
});

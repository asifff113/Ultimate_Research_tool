import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchOpenFullText, fetchOpenFullTexts, jatsLicense, lookupRecord } from "../../src/library/fetch.ts";
import { openLibrary } from "../../src/library/index.ts";
import { getBytes, USER_AGENT, type Fetcher } from "../../src/scholar.ts";
import { pdf, tempDir } from "./fixtures.ts";

const JATS = (permissions: string) => `<?xml version="1.0"?><article><front><article-meta><title-group><article-title>Sleep and recall</article-title></title-group>${permissions}<abstract><p>A short abstract about sleep.</p></abstract></article-meta></front><body><sec><title>Methods</title><p>Participants slept in the laboratory for eight hours.</p></sec></body></article>`;
const CC_BY = `<permissions><license license-type="open-access" xlink:href="https://creativecommons.org/licenses/by/4.0/"><license-p>Open access.</license-p></license></permissions>`;

const reply = (body: string | Buffer, status = 200) => ({ ok: status < 400, status, text: async () => body.toString(), arrayBuffer: async () => new Uint8Array(Buffer.from(body)).buffer, headers: { get: () => null } });
const NOT_FOUND = reply("", 404);

/** A fake internet: the first matching rule answers, anything else is "not found". Every URL asked for is kept. */
function net(rules: [RegExp, ReturnType<typeof reply>][]) {
  const asked: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    assert.equal(init.headers["user-agent"], USER_AGENT);
    asked.push(url);
    return rules.find(([re]) => re.test(url))?.[1] ?? NOT_FOUND;
  };
  return { asked, fetcher };
}
const ONLINE = { pause: 0 } as const;

function libWith(work: Parameters<ReturnType<typeof openLibrary>["addWork"]>[0]) {
  const lib = openLibrary(tempDir("fetch"));
  return { lib, id: lib.addWork(work).id };
}

test("Europe PMC: the full text is stored with the licence the article states", async () => {
  const { lib, id } = libWith({ title: "Sleep and recall", pmcid: "PMC123" });
  const { fetcher, asked } = net([[/europepmc.*PMC123\/fullTextXML/, reply(JATS(CC_BY))]]);
  const r = await fetchOpenFullText(lib, id, { ...ONLINE, fetcher, email: "" });
  assert.equal(r.status, "fetched");
  assert.equal(r.source, "europepmc");
  assert.equal(r.license, "CC-BY-4.0");
  assert.equal(asked.length, 1);
  const f = lib.listFiles(id)[0]!;
  assert.deepEqual([f.source, f.license, f.parsed], ["europepmc", "CC-BY-4.0", true]);
  assert.ok(f.fetchedAt);
  assert.equal(lib.searchText("slept laboratory", { licensed: "open" }).length, 1);
  // a second look finds the text already there
  assert.equal((await fetchOpenFullText(lib, id, { ...ONLINE, fetcher })).status, "has text");
  lib.close();
});

test("a licence is recorded only when the source states it", async () => {
  assert.deepEqual(jatsLicense(JATS("")), { license: "", licenseUrl: "" });
  assert.equal(jatsLicense(JATS(`<permissions><license><ali:license_ref>https://creativecommons.org/licenses/by-nc/4.0/</ali:license_ref></license></permissions>`)).license, "CC-BY-NC-4.0");
  const { lib, id } = libWith({ title: "Sleep and recall", pmcid: "PMC900" });
  const r = await fetchOpenFullText(lib, id, { ...ONLINE, email: "", fetcher: net([[/PMC900/, reply(JATS(`<permissions><copyright-statement>All rights reserved.</copyright-statement></permissions>`))]]).fetcher });
  assert.equal(r.status, "fetched");
  assert.deepEqual([r.license, lib.listFiles(id)[0]!.license], ["", ""]);
  lib.close();
});

test("Unpaywall is skipped without an email, and used with one", async () => {
  const { lib, id } = libWith({ title: "Spaced practice", doi: "10.1000/jl.1" });
  const unpaywall = JSON.stringify({ is_oa: true, best_oa_location: { url_for_pdf: "https://repo.example.org/p.pdf", license: "cc-by" } });
  const net1 = net([[/unpaywall/, reply(unpaywall)], [/repo\.example\.org/, reply(pdf([["Recall was higher after spaced practice."]]))]]);

  const skipped = await fetchOpenFullText(lib, id, { ...ONLINE, fetcher: net1.fetcher, email: "" });
  assert.equal(skipped.status, "not found");
  assert.match(skipped.tried.join("\n"), /Unpaywall skipped/);
  assert.equal(net1.asked.length, 0, "nothing is asked of anyone");

  const got = await fetchOpenFullText(lib, id, { ...ONLINE, fetcher: net1.fetcher, email: "me@example.test" });
  assert.equal(got.status, "fetched");
  assert.deepEqual([got.source, got.license], ["unpaywall", "CC-BY"]);
  assert.match(net1.asked[0]!, /email=me%40example\.test/);
  lib.close();
});

test("Unpaywall: a web page instead of a file, or a non-PDF answer, is not stored", async () => {
  const { lib, id } = libWith({ title: "Spaced practice", doi: "10.1000/jl.2" });
  const page = JSON.stringify({ is_oa: true, best_oa_location: { url: "https://repo.example.org/landing", url_for_pdf: null } });
  const r1 = await fetchOpenFullText(lib, id, { ...ONLINE, email: "a@example.test", fetcher: net([[/unpaywall/, reply(page)]]).fetcher });
  assert.equal(r1.status, "not found");
  assert.match(r1.tried.join("\n"), /only as a web page/);
  const fake = JSON.stringify({ is_oa: true, best_oa_location: { url_for_pdf: "https://repo.example.org/p.pdf", license: "implied-oa" } });
  const r2 = await fetchOpenFullText(lib, id, { ...ONLINE, email: "a@example.test", fetcher: net([[/unpaywall/, reply(fake)], [/repo/, reply("<html>login</html>")]]).fetcher });
  assert.equal(r2.status, "not found");
  assert.equal(lib.listFiles(id).length, 0);
  lib.close();
});

test("arXiv: the PDF is stored with no licence", async () => {
  const { lib, id } = libWith({ title: "A preprint about attention", arxiv: "2101.00001" });
  const { fetcher, asked } = net([[/arxiv\.org\/pdf\/2101\.00001/, reply(pdf([["Attention was measured twice."]]))]]);
  const r = await fetchOpenFullText(lib, id, { ...ONLINE, fetcher, email: "" });
  assert.equal(r.status, "fetched");
  assert.deepEqual([r.source, r.license], ["arxiv", ""]);
  assert.equal(asked.length, 1);
  assert.equal(lib.searchText("attention measured")[0]!.source, "arxiv");
  lib.close();
});

test("nothing found: says where it looked, and many works are tried one by one", async () => {
  const { lib, id } = libWith({ title: "Sleep and recall", pmcid: "PMC500", doi: "10.1000/x.5", arxiv: "2101.00005" });
  const none = net([]);
  const [r] = await fetchOpenFullTexts(lib, [id], { ...ONLINE, fetcher: none.fetcher, email: "a@example.test" });
  assert.equal(r!.status, "not found");
  assert.equal(r!.tried.length, 3);
  assert.match(r!.tried[0]!, /Europe PMC: no open full text/);
  assert.match(r!.tried[1]!, /Unpaywall: no open copy/);
  assert.match(r!.tried[2]!, /arXiv: no PDF/);
  assert.equal(lib.listFiles(id).length, 0);
  const bare = libWith({ title: "No identifiers at all" });
  assert.equal((await fetchOpenFullText(bare.lib, bare.id, { ...ONLINE, fetcher: none.fetcher, email: "" })).status, "not found");
  lib.close();
  bare.lib.close();
});

test("lookupRecord reads OpenAlex and arXiv answers; getBytes refuses a file that is too big", async () => {
  const openalex = JSON.stringify({ id: "https://openalex.org/W1", doi: "https://doi.org/10.1000/jl.9", title: "Looked up", publication_year: 2020, authorships: [{ author: { display_name: "Jane Smith" } }] });
  const rec = await lookupRecord({ doi: "doi:10.1000/JL.9" }, { ...ONLINE, fetcher: net([[/openalex\.org\/works\/doi:10\.1000\/jl\.9/, reply(openalex)]]).fetcher });
  assert.equal(rec?.title, "Looked up");
  assert.equal(await lookupRecord({ doi: "10.1000/none" }, { ...ONLINE, fetcher: net([]).fetcher }), null);
  const big: Fetcher = async () => ({ ...reply("x"), headers: { get: (n: string) => (n === "content-length" ? "999999999" : null) } });
  await assert.rejects(getBytes("https://example.org/a.pdf", { fetcher: big }), /larger than 50 MB/);
});

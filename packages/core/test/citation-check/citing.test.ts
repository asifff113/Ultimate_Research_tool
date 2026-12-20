import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { citationLabelsFile, citingStatements, labelCiting, readCitationCorrections, recordCitationCorrection, s2IdOf } from "../../src/citation-check/index.ts";
import type { Fetcher } from "../../src/scholar.ts";
import { openLibrary } from "../../src/library/index.ts";
import { tempDir } from "../library/fixtures.ts";

// Invented citing sentences and papers; nothing comes from Semantic Scholar.
const RESPONSE = {
  data: [
    { contexts: ["Our growth curves are consistent with those of the Orrin tidepool study [3]."], intents: ["result"], isInfluential: true, citingPaper: { paperId: "p1", title: "Shell growth in northern pools", year: 2022, authors: [{ name: "A. Writer" }], externalIds: { DOI: "10.1000/p1" } } },
    { contexts: ["Unlike the Orrin study [3], we did not control for salinity.", "The Orrin study [3] sampled twelve pools."], intents: ["background", "methodology"], isInfluential: false, citingPaper: { paperId: "p2", title: "Salinity and snails", year: 2023, authors: [{ name: "B. Writer" }], externalIds: {} } },
    { contexts: [], intents: [], isInfluential: false, citingPaper: { paperId: "p3", title: "A paper without a sentence", year: 2021, authors: [], externalIds: {} } },
  ],
};

function network(body: unknown) {
  const seen: { url: string; key: string | undefined }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    seen.push({ url, key: init.headers["x-api-key"] });
    return { ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } };
  };
  return { fetcher, seen };
}

function workspace() {
  const dir = tempDir("citing");
  const lib = openLibrary(dir);
  const id = lib.addWork({ title: "Orrin tidepool study", year: "2020", doi: "10.1000/orrin", citekey: "orrin2020" }).id;
  return { dir, lib, id };
}

test("the rule: contrast cues, support cues, weak cues that need the result intent, and the rest are mentions", () => {
  assert.deepEqual(labelCiting("In contrast to [1], we found no effect.", ["result"]), { label: "contrasts", rule: "R1", cues: ["in contrast to"] });
  assert.equal(labelCiting("The effect failed to replicate in a larger sample [1].").label, "contrasts", "'replicate' inside 'failed to replicate' is not a support cue");
  assert.equal(labelCiting("This is not consistent with earlier work [1].").label, "contrasts", "'consistent with' inside 'not consistent with' is not a support cue");
  assert.deepEqual(labelCiting("These results are consistent with [1].", ["result"]), { label: "supports", rule: "R2", cues: ["consistent with"] });
  assert.equal(labelCiting("We confirm the finding of [1].").label, "supports");
  assert.equal(labelCiting("Similar to [1], participants walked more.", ["result"]).rule, "R3");
  assert.equal(labelCiting("Similar to [1], participants walked more.", ["result"]).label, "supports");
  assert.equal(labelCiting("Similar to [1], we used a five point scale.", ["methodology"]).label, "mentions");
  assert.equal(labelCiting("Similar to [1], participants walked more.", []).label, "mentions", "a weak cue needs the result intent");
  assert.equal(labelCiting("We replicated the procedure of [1].", ["methodology"]).label, "mentions", "a method-only citation is not support");
  assert.deepEqual(labelCiting("Consistent with [1] but unlike [2], our data show a small effect.", ["result"]).rule, "R4");
  assert.equal(labelCiting("Consistent with [1] but unlike [2], our data show a small effect.", ["result"]).label, "mentions");
  assert.deepEqual(labelCiting("Snail growth has been studied before [1].", ["background"]), { label: "mentions", rule: "R5", cues: [] });
  // The same input always gives the same label.
  assert.deepEqual(labelCiting("Unlike [1], we measured weekly.", ["result"]), labelCiting("Unlike [1], we measured weekly.", ["result"]));
});

test("citing statements are fetched with the user's key, labelled, and counted; Semantic Scholar is named", async () => {
  const { dir, lib, id } = workspace();
  const net = network(RESPONSE);
  const r = await citingStatements(lib, id, { key: "my-test-key", fetcher: net.fetcher, pause: 0 });
  assert.equal(r.available, true);
  assert.equal(net.seen.length, 1);
  assert.equal(net.seen[0]!.key, "my-test-key");
  assert.match(net.seen[0]!.url, /api\.semanticscholar\.org\/graph\/v1\/paper\/DOI:10\.1000%2Forrin\/citations/);
  assert.equal(r.source, "Semantic Scholar");
  assert.match(r.attribution, /Semantic Scholar/);
  assert.equal(r.citingPapers, 3);
  assert.equal(r.withoutContext, 1);
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.items.map((i) => [i.label, i.rule]), [["supports", "R2"], ["contrasts", "R1"], ["mentions", "R5"]]);
  assert.deepEqual(r.counts, { supports: 1, contrasts: 1, mentions: 1 });
  assert.equal(r.items[0]!.citing.title, "Shell growth in northern pools");
  assert.ok(r.notes.some((n) => /no sentence/.test(n)));
  assert.match(r.rule, /R1/);
  lib.close();
  void dir;
});

test("without a key nothing is fetched and the result says what is missing", async () => {
  const { lib, id } = workspace();
  const net = network(RESPONSE);
  const r = await citingStatements(lib, id, { key: "", fetcher: net.fetcher, pause: 0 });
  assert.equal(r.available, false);
  assert.equal(net.seen.length, 0, "no request was made");
  assert.match(r.notes[0]!, /Semantic Scholar API key/);
  assert.match(r.notes[0]!, /does not scrape/);
  lib.close();
});

test("a work with no identifier Semantic Scholar knows is not looked up", async () => {
  const dir = tempDir("citing-noid");
  const lib = openLibrary(dir);
  const id = lib.addWork({ title: "A note without identifiers", year: "2001" }).id;
  const net = network(RESPONSE);
  const r = await citingStatements(lib, id, { key: "k", fetcher: net.fetcher, pause: 0 });
  assert.equal(r.available, false);
  assert.equal(net.seen.length, 0);
  assert.match(r.notes[0]!, /no Semantic Scholar id, DOI/);
  assert.equal(s2IdOf({ s2: "", doi: "", arxiv: "2101.00001", pmid: "" }), "arxiv:2101.00001");
  lib.close();
});

test("a failing network is reported, not thrown", async () => {
  const { lib, id } = workspace();
  const broken: Fetcher = async () => ({ ok: false, status: 500, text: async () => "", headers: { get: () => null } });
  const r = await citingStatements(lib, id, { key: "k", fetcher: broken, pause: 0 });
  assert.equal(r.items.length, 0);
  assert.ok(r.notes.length > 0);
  lib.close();
});

test("corrections to a citing label persist across fetches and store no text of the citing paper", async () => {
  const { dir, lib, id } = workspace();
  const first = await citingStatements(lib, id, { key: "k", fetcher: network(RESPONSE).fetcher, pause: 0 });
  const target = first.items[1]!;
  assert.equal(target.label, "contrasts");
  recordCitationCorrection(dir, { kind: "citing", id: target.id, label: "mentions", was: target.auto, note: "it is about salinity" });
  const again = await citingStatements(lib, id, { key: "k", fetcher: network(RESPONSE).fetcher, pause: 0 });
  const shown = again.items.find((i) => i.id === target.id)!;
  assert.equal(shown.label, "mentions");
  assert.equal(shown.auto, "contrasts");
  assert.equal(shown.correction?.note, "it is about salinity");
  assert.deepEqual(again.counts, { supports: 1, contrasts: 0, mentions: 2 });
  const stored = readFileSync(citationLabelsFile(dir), "utf8");
  assert.ok(!stored.includes("Orrin"), "no sentence of the citing paper is kept");
  assert.equal(readCitationCorrections(dir).size, 1);
  lib.close();
});

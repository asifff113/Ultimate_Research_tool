import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  searchLiterature, foldFloods, fromArxiv, invertedAbstract, queryFrom, claimQueries, mergeWorks, themesByWords, themesByModel,
  addToBib, addToReadingList, readReadingList, updateReadingItem, toBibtex, citeKey, type Work,
} from "../src/literature.ts";
import { USER_AGENT, type Fetcher } from "../src/scholar.ts";
import { parseBib } from "../src/bib.ts";
import { loadProject, paths, readLog, writeState } from "../src/project.ts";
import { disclosureStatement } from "../src/export.ts";
import type { ChatModel } from "../src/llm.ts";

const here = dirname(fileURLToPath(import.meta.url));

const openalex = {
  results: [
    {
      id: "https://openalex.org/W1",
      doi: "https://doi.org/10.1007/s11218-018-9464-8",
      title: "Job demands and job resources as predictors of <i>teacher</i> well-being",
      publication_year: 2018,
      authorships: [{ author: { display_name: "Einar M. Skaalvik" } }, { author: { display_name: "Sidsel Skaalvik" } }],
      primary_location: { source: { display_name: "Social Psychology of Education" } },
      cited_by_count: 512,
      abstract_inverted_index: { Teachers: [0], report: [1], high: [2], demands: [3] },
      primary_topic: { display_name: "Teacher stress" },
      type: "article",
      is_retracted: false,
    },
    { id: "https://openalex.org/W2", doi: null, title: "Teacher burnout in remote schooling", publication_year: 2021, authorships: [], cited_by_count: 3, primary_topic: { display_name: "Teacher stress" }, type: "article" },
  ],
};
const arxiv = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
<entry><id>http://arxiv.org/abs/2101.00001v2</id><title>Remote teaching &amp;
 burnout</title><published>2021-01-01T00:00:00Z</published><summary>We study burnout.</summary><author><name>Ada Lovelace</name></author><arxiv:primary_category term="cs.CY"/></entry>
<entry><id>http://arxiv.org/abs/2101.00002v1</id><title>Teacher burnout in remote schooling</title><published>2021-03-01T00:00:00Z</published><summary>Same work.</summary><author><name>Bo Chen</name></author></entry>
</feed>`;

const requests: { url: string; agent: string }[] = [];
const fake: Fetcher = async (url, init) => {
  requests.push({ url, agent: init.headers["user-agent"]! });
  const body = url.includes("arxiv") ? arxiv : JSON.stringify(openalex);
  return { ok: true, status: 200, text: async () => body, headers: { get: () => null } };
};

test("search words come from a sentence's content", () => {
  assert.equal(queryFrom("Teachers have been barely studied in the context of remote work and burnout [@x]."), "teachers remote work burnout");
  assert.equal(invertedAbstract({ b: [1], a: [0, 2] }), "a b a");
});

test("a flood of never-cited records from one author is folded", () => {
  const one = fromArxiv(arxiv, "topic")[0]!;
  const flood: Work[] = Array.from({ length: 7 }, (_, i) => ({ ...one, id: `doi:10.5281/${i}`, title: `Variant ${i}`, authors: ["Assignee Research"], citations: 0 }));
  const r = foldFloods([...flood, { ...one, citations: 12 }]);
  assert.equal(r.works.length, 3);
  assert.deepEqual(r.folded, [{ author: "Assignee Research", count: 5 }]);
});

test("arXiv's feed is read", () => {
  const works = fromArxiv(arxiv, "topic");
  assert.equal(works.length, 2);
  assert.equal(works[0]!.title, "Remote teaching & burnout");
  assert.equal(works[0]!.id, "arxiv:2101.00001");
  assert.equal(works[0]!.openAccess, "https://arxiv.org/pdf/2101.00001");
});

test("a topic search merges both sources and groups by theme, sending only search words", async () => {
  requests.length = 0;
  const s = await searchLiterature({ topic: "teacher burnout remote", fetcher: fake, pause: 0 });
  assert.equal(s.works.length, 3, "the same title from both sources is one work");
  const merged = s.works.find((w) => w.title === "Teacher burnout in remote schooling")!;
  assert.deepEqual(merged.sources, ["openalex", "arxiv"]);
  assert.equal(merged.arxiv, "2101.00002");
  assert.equal(s.themes[0]!.name, "Teacher stress");
  assert.equal(s.themes.flatMap((t) => t.works).length, 3);
  assert.ok(requests.every((r) => r.agent === USER_AGENT && !r.url.includes("mailto")));
  assert.match(requests[0]!.url, /^https:\/\/api\.openalex\.org\/works\?search=teacher%20burnout%20remote/);
  assert.match(requests[1]!.url, /search_query=all:teacher\+AND\+all:burnout\+AND\+all:remote/);
  await assert.rejects(searchLiterature({ topic: " ", fetcher: fake }), /Type what you want/);
});

test("one source failing is reported and the other still answers", async () => {
  const half: Fetcher = async (url, init) => (url.includes("openalex") ? { ok: false, status: 400, text: async () => "", headers: { get: () => null } } : fake(url, init));
  const s = await searchLiterature({ topic: "burnout", fetcher: half, pause: 0 });
  assert.equal(s.works.length, 2);
  assert.match(s.notes[0]!, /OpenAlex: api\.openalex\.org answered HTTP 400/);
});

test("a paper is searched by its claims, logged as a lookup", async () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-lit-"));
  const example = join(here, "..", "..", "..", "examples", "hybrid-retrieval");
  cpSync(join(example, "refs.bib"), join(dir, "refs.bib"));
  writeFileSync(join(dir, "urt.yaml"), "title: Hybrid retrieval for question answering\n");
  const claim = (id: string, type: "background" | "method", text: string, citations: string[] = []) => ({ id, type, text, cells: [], citations, strength: "direct" as const });
  writeState(paths(dir).ledger, { claims: [claim("C1", "background", "Dense retrievers transfer poorly to low-resource languages.", ["x"]), claim("C2", "method", "We built an index."), claim("C3", "background", "Lexical retrieval stays competitive across languages.")] });
  assert.deepEqual(claimQueries(loadProject(dir)).map((q) => q.label), ["C3", "C1"]);
  requests.length = 0;
  const s = await searchLiterature({ project: dir, fromClaims: true, sources: ["openalex"], fetcher: fake, pause: 0 });
  assert.equal(requests.length, 2);
  assert.deepEqual(s.works[0]!.foundBy, ["C3", "C1"]);
  assert.equal(readLog(dir).at(-1)!.kind, "lookup");
  assert.doesNotMatch(disclosureStatement(loadProject(dir)), /openalex/);
});

test("themes from a model: unknown and repeated ids are ignored, left-out works are kept", async () => {
  const works = mergeWorks(fromArxiv(arxiv, "topic"));
  const model: ChatModel = { provider: "fake", model: "m", remote: false, complete: async () => JSON.stringify({ themes: [{ name: "Burnout", works: ["W1", "W1", "W9"] }] }) };
  assert.deepEqual(await themesByModel(works, model), [{ name: "Burnout", works: [works[0]!.id] }, { name: "Other", works: [works[1]!.id] }]);
  assert.equal(themesByWords(works).flatMap((t) => t.works).length, 2);
});

test("chosen works become BibTeX in the paper's library, once", async () => {
  const s = await searchLiterature({ topic: "teacher burnout", fetcher: fake, pause: 0 });
  const dir = mkdtempSync(join(tmpdir(), "urt-lit-"));
  writeFileSync(join(dir, "urt.yaml"), "title: T\n");
  writeFileSync(join(dir, "refs.bib"), "@article{skaalvik2018job,\n  title = {Another work},\n  year = {2018}\n}\n");
  const first = addToBib(dir, s.works);
  assert.equal(first.added.length, 3);
  const entries = parseBib(readFileSync(join(dir, "refs.bib"), "utf8"));
  assert.equal(entries.length, 4);
  const journal = entries.find((e) => e.doi === "10.1007/s11218-018-9464-8")!;
  assert.match(journal.key, /^skaalvik2018[a-z]+$/);
  assert.notEqual(journal.key, "skaalvik2018job", "an existing key is not reused");
  assert.equal(journal.authors[0], "Skaalvik, Einar M.");
  assert.equal(journal.type, "article");
  assert.match(toBibtex(s.works.find((w) => w.arxiv === "2101.00001")!, "k"), /^@misc\{k,[\s\S]+howpublished = \{arXiv preprint arXiv:2101\.00001\}/);
  assert.equal(addToBib(dir, s.works).skipped.length, 3);
  assert.match(citeKey(s.works[0]!, new Set()), /^skaalvik2018/);
});

test("the reading list keeps notes and what has been read", async () => {
  const folder = mkdtempSync(join(tmpdir(), "urt-read-"));
  const works: Work[] = fromArxiv(arxiv, "topic");
  assert.equal(addToReadingList(folder, works), 2);
  assert.equal(addToReadingList(folder, works), 0);
  updateReadingItem(folder, works[0]!.id, { read: true, note: "Use for the gap." });
  updateReadingItem(folder, works[1]!.id, { remove: true });
  assert.deepEqual(readReadingList(folder).items.map((i) => [i.read, i.note]), [[true, "Use for the gap."]]);
});

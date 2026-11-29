import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseBib, bibSpans } from "../src/bib.ts";
import { localRefCheck, compareWithRecord, sameWork, editBib, checkReferences, applyRefChanges } from "../src/refcheck.ts";
import { getText, USER_AGENT, type Fetcher } from "../src/scholar.ts";
import { loadProject, paths, readLog, writeState } from "../src/project.ts";
import { checkDraft } from "../src/check.ts";
import { disclosureStatement } from "../src/export.ts";
import type { Draft } from "../src/writer.ts";

const BIB = `% my library
@article{bakker2017,
  author = {Bakker, A. B. and Demerouti, E.},
  title = {Job demands-resources theory: Taking stock and looking forward},
  year = {2017},
  journal = {Journal of Occupational Health Psychology, 22(3), 273–285}
}

@article{wakefield1998,
  author = {Wakefield, A. J.},
  title = "Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children",
  journal = {The Lancet},
  year = 1998,
  doi = {https://doi.org/10.1016/S0140-6736(97)11096-0}
}

@article{bakkercopy,
  author = {Bakker, A.},
  title = {Job Demands-Resources Theory: Taking Stock and Looking Forward},
  year = {2017}
}

@book{walker, title = {Why We Sleep}, year = {2017}}
`;

const records: Record<string, unknown> = {
  "10.1037/ocp0000056": {
    DOI: "10.1037/ocp0000056",
    title: ["Job demands–resources theory: Taking stock and looking forward."],
    author: [{ family: "Bakker", given: "Arnold B." }, { family: "Demerouti", given: "Evangelia" }],
    issued: { "date-parts": [[2017, 7]] },
    "container-title": ["Journal of Occupational Health Psychology"],
    volume: "22",
    issue: "3",
    page: "273-285",
    type: "journal-article",
  },
  "10.1016/s0140-6736(97)11096-0": {
    DOI: "10.1016/s0140-6736(97)11096-0",
    title: ["RETRACTED: Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children"],
    author: [{ family: "Wakefield", given: "AJ" }],
    issued: { "date-parts": [[1998, 2]] },
    "container-title": ["The Lancet"],
    volume: "351",
    page: "637-641",
    "updated-by": [{ DOI: "10.1016/s0140-6736(10)60175-4", type: "retraction", label: "Retraction", updated: { "date-time": "2010-02-06T00:00:00Z" } }],
  },
};

const requests: { url: string; headers: Record<string, string> }[] = [];
const crossref: Fetcher = async (url, init) => {
  requests.push({ url, headers: init.headers });
  const u = new URL(url);
  let body: unknown;
  if (u.searchParams.has("query.bibliographic")) {
    const q = u.searchParams.get("query.bibliographic")!;
    body = { message: { items: /demands/i.test(q) ? [records["10.1037/ocp0000056"]] : [] } };
  } else {
    const record = records[decodeURIComponent(u.pathname.replace("/works/", "")).toLowerCase()];
    if (!record) return { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
    body = { message: record };
  }
  return { ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } };
};

const project = () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-refs-"));
  writeFileSync(join(dir, "urt.yaml"), "title: T\n");
  writeFileSync(join(dir, "refs.bib"), BIB);
  mkdirSync(paths(dir).state, { recursive: true });
  return dir;
};

test("offline: duplicates, incomplete entries and packed journal fields", () => {
  const { issues, changes } = localRefCheck(parseBib(BIB));
  assert.ok(issues.some((i) => i.key === "bakkercopy" && i.kind === "duplicate"));
  assert.ok(issues.some((i) => i.key === "bakkercopy" && i.kind === "incomplete" && /journal/.test(i.message)));
  assert.ok(issues.some((i) => i.key === "walker" && /author or editor, publisher/.test(i.message)));
  const mine = changes.filter((c) => c.key === "bakker2017").map((c) => `${c.field}=${c.to}`);
  assert.deepEqual(mine, ["journal=Journal of Occupational Health Psychology", "volume=22", "number=3", "pages=273--285"]);
  assert.ok(changes.some((c) => c.key === "wakefield1998" && c.field === "doi" && c.to === "10.1016/s0140-6736(97)11096-0"));
});

test("a search result counts only when title, year and author agree", () => {
  const entry = parseBib(BIB)[0]!;
  const record = records["10.1037/ocp0000056"] as never;
  assert.ok(sameWork(entry, record));
  assert.ok(!sameWork({ ...entry, year: "2001" }, record));
  assert.ok(!sameWork({ ...entry, authors: ["Smith, J."] }, record));
  assert.ok(!sameWork({ ...entry, title: "Leadership and job demands: a review" }, record));
});

test("a DOI that points to another paper proposes nothing", () => {
  const entry = { ...parseBib(BIB)[3]!, doi: "10.1037/ocp0000056" };
  const r = compareWithRecord(entry, records["10.1037/ocp0000056"] as never, false);
  assert.equal(r.changes.length, 0);
  assert.equal(r.issues[0]!.kind, "mismatch");
});

test("a subtitle kept apart by Crossref is still the same title", () => {
  const entry = { ...parseBib(BIB)[0]!, title: "ColBERT: Efficient and Effective Passage Search", authors: ["Khattab, Omar"], year: "2020" };
  const record = { DOI: "10.1145/3397271.3401075", title: ["ColBERT"], subtitle: ["Efficient and Effective Passage Search"], author: [{ family: "Khattab" }], issued: { "date-parts": [[2020]] } };
  assert.ok(sameWork(entry, record));
  assert.ok(!compareWithRecord(entry, record, false).issues.some((i) => i.kind === "mismatch"));
});

test("online check finds the retraction and the DOI, sends only titles and DOIs, and changes nothing", async () => {
  const dir = project();
  requests.length = 0;
  const report = await checkReferences(dir, { online: true, fetcher: crossref, pause: 0 });
  assert.equal(readFileSync(join(dir, "refs.bib"), "utf8"), BIB);
  assert.ok(report.issues.some((i) => i.key === "wakefield1998" && i.kind === "retracted" && /2010-02-06/.test(i.message)));
  assert.ok(report.changes.some((c) => c.key === "bakker2017" && c.field === "doi" && c.to === "10.1037/ocp0000056"));
  assert.ok(report.issues.some((i) => i.key === "walker" && i.kind === "not-found"));
  assert.ok(requests.every((r) => r.url.startsWith("https://api.crossref.org/") && r.headers["user-agent"] === USER_AGENT && !r.url.includes("mailto")));
  assert.ok(report.sent.some((s) => s.startsWith("DOI ")));
  const log = readLog(dir).at(-1)!;
  assert.equal(log.provider, "crossref");
  // A lookup is not a writing model, so it never appears in the AI statement.
  assert.doesNotMatch(disclosureStatement(loadProject(dir)), /crossref/);
  const draft: Draft = { title: "T", abstract: "", sections: [{ id: "introduction", heading: "Introduction", text: "As shown before [@wakefield1998]." }], model: "x:y", generatedAt: "2026-11-30T00:00:00Z" };
  assert.ok(checkDraft(loadProject(dir), draft).some((f) => f.rule === "URT011"));
});

test("offline mode sends nothing", async () => {
  requests.length = 0;
  const report = await checkReferences(project(), { fetcher: crossref });
  assert.equal(requests.length, 0);
  assert.equal(report.online, false);
  assert.deepEqual(report.sent, []);
});

test("only confirmed changes are applied; the rest of the file stays as written", async () => {
  const dir = project();
  const report = await checkReferences(dir, { online: true, fetcher: crossref, pause: 0 });
  writeState(paths(dir).draft, { title: "T", abstract: "", sections: [{ id: "i", heading: "Introduction", text: "Theory [@bakker2017; @bakkercopy]." }], model: "x:y", generatedAt: "now" });
  const pick = report.changes.filter((c) => c.key === "bakker2017" || c.kind === "remove-duplicate").map((c) => c.id);
  const { applied, backup } = applyRefChanges(dir, pick);
  assert.equal(applied, pick.length);
  assert.equal(readFileSync(backup, "utf8"), BIB);
  const after = readFileSync(join(dir, "refs.bib"), "utf8");
  const entries = parseBib(after);
  assert.deepEqual(entries.map((e) => e.key), ["bakker2017", "wakefield1998", "walker"]);
  assert.equal(entries[0]!.venue, "Journal of Occupational Health Psychology");
  assert.equal(entries[0]!.doi, "10.1037/ocp0000056");
  assert.equal(entries[0]!.fields.pages, "273--285");
  assert.match(after, /^% my library/);
  assert.match(after, /doi = \{https:\/\/doi\.org\/10\.1016/, "the unconfirmed change was not made");
  assert.match(JSON.stringify(JSON.parse(readFileSync(paths(dir).draft, "utf8"))), /\[@bakker2017\]\./);
});

test("editBib adds fields to a one-line entry and never overwrites with an addition", () => {
  const text = "@book{walker, title = {Why We Sleep}, year = {2017}}\n";
  const out = editBib(text, [
    { id: "a", key: "walker", kind: "add", field: "publisher", to: "Scribner", source: "crossref" },
    { id: "b", key: "walker", kind: "add", field: "year", to: "1999", source: "crossref" },
  ]);
  assert.equal(parseBib(out.text)[0]!.fields.publisher, "Scribner");
  assert.equal(parseBib(out.text)[0]!.year, "2017");
  assert.deepEqual(out.applied, ["a"]);
  assert.equal(bibSpans(out.text).length, 1);
});

test("a busy service is retried and a missing record is null", async () => {
  let n = 0;
  const busy: Fetcher = async () => ({ ok: ++n > 2, status: n > 2 ? 200 : 429, text: async () => "ok", headers: { get: () => null } });
  assert.equal(await getText("https://api.crossref.org/x", { fetcher: busy, pause: 0 }), "ok");
  assert.equal(await getText("https://api.crossref.org/x", { fetcher: async () => ({ ok: false, status: 404, text: async () => "", headers: { get: () => null } }) }), null);
});

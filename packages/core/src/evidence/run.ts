// An evidence answer, start to finish: question → editable searches → merge → retraction flags → one reading per
// paper → saved run. Runs are files in <workspace>/library/evidence/<id>.json (with the search log beside them), so
// a run can be opened again, its papers added to the library, and its summary recomputed by the published rule.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { addWorksToLibrary, defaultSources, queryFrom, searchCoverage, searchLiterature, type LibraryAdd, type Source } from "../literature.ts";
import { openLibrary, type Library } from "../library/index.ts";
import { libraryPaths } from "../library/db.ts";
import { structured, type ChatModel } from "../llm.ts";
import type { RequestOptions } from "../scholar.ts";
import { mergeWorks } from "../sources/merge.ts";
import type { SearchRun } from "../sources/log.ts";
import type { Work } from "../sources/types.ts";
import { EvidenceRun, PaperResult } from "./model.ts";
import { crossrefRetractions } from "./retraction.ts";
import { readPaper, type PaperReading } from "./read.ts";
import { summarizeRun, type EvidenceSummary } from "./rule.ts";

/** The databases tried when the user does not choose: none of them needs a key. */
export const EVIDENCE_SOURCES: Source[] = ["openalex", "pubmed", "europepmc"];

export const evidenceDir = (workspace: string) => join(libraryPaths(workspace).dir, "evidence");
const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const fileOf = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not an evidence run id.`);
  return join(evidenceDir(workspace), `${id}.json`);
};

export function readEvidence(workspace: string, id: string): EvidenceRun {
  const file = fileOf(workspace, id);
  if (!existsSync(file)) throw new Error(`There is no evidence answer "${id}".`);
  return EvidenceRun.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function saveEvidence(workspace: string, run: EvidenceRun): EvidenceRun {
  const file = fileOf(workspace, run.id);
  mkdirSync(evidenceDir(workspace), { recursive: true });
  const checked = EvidenceRun.parse(run);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(checked, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  return checked;
}

export const deleteEvidence = (workspace: string, id: string) => rmSync(fileOf(workspace, id), { force: true });

export interface EvidenceListing {
  id: string;
  question: string;
  date: string;
  papers: number;
  summary: EvidenceSummary;
}

export function listEvidence(workspace: string): EvidenceListing[] {
  const dir = evidenceDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      try {
        const r = readEvidence(workspace, f.slice(0, -5));
        return [{ id: r.id, question: r.question, date: r.date, created: r.created, papers: r.papers.length, summary: summarizeRun(r) }];
      } catch {
        return []; // a file that cannot be read is left alone, not listed
      }
    })
    .sort((a, b) => b.created.localeCompare(a.created))
    .map(({ created: _c, ...rest }) => rest);
}

const QueryReply = z.object({ queries: z.array(z.string()) });

/**
 * The searches for a question, for the user to see and edit. Without a model: the question's content words.
 * With one: up to three searches a person would type, kept only when they are not empty; the first is always the plain words.
 */
export async function proposeQueries(question: string, model?: ChatModel): Promise<string[]> {
  const plain = queryFrom(question);
  const out = plain ? [plain] : [];
  if (model) {
    try {
      const r = await structured(model, QueryReply, {
        system: "You write literature database searches. Short keyword searches, no operators, no quotation marks.",
        user: `Question: ${question}\n\nWrite up to 3 different keyword searches (3 to 8 words each) that would find papers answering this question, using synonyms for the main terms.`,
      });
      for (const q of r.queries.map((x) => x.replace(/\s+/g, " ").trim()).filter((x) => x && x.length <= 200)) if (!out.some((o) => o.toLowerCase() === q.toLowerCase())) out.push(q);
    } catch {
      /* the plain words stand */
    }
  }
  return out.slice(0, 4);
}

export interface EvidenceAskOptions extends RequestOptions {
  question: string;
  /** The searches to run (as the user edited them). Default: the question's content words. */
  queries?: string[];
  sources?: Source[];
  /** The model that reads the papers. Build it with temperature 0. */
  model: ChatModel;
  /** Results per search and database (default 15). */
  limit?: number;
  /** Papers read, in search order (default 30); the rest are listed as not read. */
  maxPapers?: number;
  /** Also ask Crossref about retraction notices (sends the papers' DOIs to api.crossref.org). */
  crossref?: boolean;
  say?: (s: string) => void;
  now?: () => Date;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "question";

function uniqueId(workspace: string, question: string): string {
  const base = slug(question);
  let id = base;
  for (let n = 2; existsSync(fileOf(workspace, id)); n++) id = `${base}-${n}`;
  return id;
}

/** "OpenAlex 12, PubMed 8, Europe PMC failed (…)" from the search runs. */
function coverageLine(date: string, sources: string[], runs: SearchRun[], read: { abstract: number; full: number; notRead: number; retracted: number }): string {
  const c = searchCoverage({ createdAt: `${date}T00:00:00.000Z`, sources, runs });
  const part = (s: (typeof c.sources)[number]) => (s.error ? `${s.name} failed (${s.error.replace(/\.$/, "")})` : s.count === null ? s.name : `${s.name} ${s.count}`);
  const reading = [read.abstract ? `${read.abstract} from title and abstract` : "", read.full ? `${read.full} from licensed full text in your library` : ""].filter(Boolean).join(", ");
  return `Searched on ${date}: ${c.sources.map(part).join(", ")}. Read: ${reading || "no papers"}${read.notRead ? `; ${read.notRead} not read` : ""}${read.retracted ? `; ${read.retracted} retracted and left out` : ""}. A paper that is not here is not in the databases searched on ${date}, which is not the same as not in the literature.`;
}

/** The library's own copy of a work, when it has licensed full text to read. */
function licensedCopy(real: Library, w: Work): number | null {
  const found = (w.doi && real.findWork({ doi: w.doi })) || (w.pmid && real.findWork({ pmid: w.pmid })) || (w.title && real.findWork({ title: w.title })) || undefined;
  return found && real.documentsOf(found.id, { licensed: true }).length ? found.id : null;
}

export async function askEvidence(workspace: string, o: EvidenceAskOptions): Promise<EvidenceRun> {
  const say = o.say ?? (() => {});
  const now = o.now ?? (() => new Date());
  const question = o.question.replace(/\s+/g, " ").trim();
  if (!question) throw new Error("Type the question first.");
  const queries = [...new Set((o.queries ?? (await proposeQueries(question))).map((q) => q.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (!queries.length) throw new Error("There is nothing to search for: write at least one search.");
  const sources = o.sources?.length ? o.sources : EVIDENCE_SOURCES;
  const id = uniqueId(workspace, question);
  const started = now();
  const date = started.toISOString().slice(0, 10);

  // 1. Search every query in every chosen database, logged in library/evidence/search-log.jsonl, and merge.
  const found: Work[] = [];
  const runs: SearchRun[] = [];
  const notes: string[] = [];
  let failures = 0;
  for (const q of queries) {
    try {
      const s = await searchLiterature({ topic: q, sources, limit: o.limit ?? 15, folder: evidenceDir(workspace), filters: { evidence: id }, say, ...(o.fetcher ? { fetcher: o.fetcher } : {}), ...(o.pause !== undefined ? { pause: o.pause } : {}), ...(o.headers ? { headers: o.headers } : {}) });
      found.push(...s.works);
      runs.push(...s.runs);
      notes.push(...s.notes);
    } catch (e) {
      failures++;
      notes.push(`Search "${q}": ${(e as Error).message}`);
      for (const source of sources) runs.push({ source, query: q, count: 0, error: (e as Error).message });
    }
  }
  if (failures === queries.length) throw new Error(notes.join(" "));
  const works = mergeWorks(found);
  say(`${works.length} papers after merging.`);

  // 2. Retractions: the search record's flag, then (when asked) Crossref's notices.
  const retractedBy = new Map<string, string[]>(works.filter((w) => w.retracted).map((w) => [w.id, ["search record"]]));
  if (o.crossref) {
    const dois = [...new Set(works.filter((w) => w.doi && !retractedBy.has(w.id)).map((w) => w.doi))];
    const { found: notices, failed } = await crossrefRetractions(dois, { ...(o.fetcher ? { fetcher: o.fetcher } : {}), ...(o.pause !== undefined ? { pause: o.pause } : {}), say });
    for (const w of works) if (w.doi && notices.has(w.doi)) retractedBy.set(w.id, [...(retractedBy.get(w.id) ?? []), "crossref"]);
    if (failed.length) notes.push(`Crossref could not be asked about ${failed.length} DOI${failed.length === 1 ? "" : "s"}, so those papers are not checked for retraction notices there.`);
  }

  // 3. Read the papers. The text is the abstract; a paper that is also in your library with licensed full text is read from that too.
  const maxPapers = o.maxPapers ?? 30;
  const papers: PaperResult[] = [];
  const reads = { abstract: 0, full: 0 };
  const scratchDir = mkdtempSync(join(tmpdir(), "urt-evidence-"));
  const scratch = openLibrary(scratchDir);
  const real = openLibrary(workspace);
  try {
    let read = 0;
    for (const w of works) {
      const by = retractedBy.get(w.id);
      const base = { work: w, verdict: null, finding: "", quote: "", passage: "", section: "", page: 0, design: null, designQuote: "", n: null, nQuote: "", basis: "abstract" as const, rejected: null, runId: "" };
      if (by) {
        papers.push({ ...base, status: "retracted", note: `Retracted (${by.join(" and ")}). Left out of the summary.`, retractedBy: by });
        continue;
      }
      const own = licensedCopy(real, w);
      if (!w.abstract.trim() && own === null) {
        papers.push({ ...base, status: "dropped", note: "Not read: the record has no abstract and your library holds no licensed full text of it.", retractedBy: [] });
        continue;
      }
      if (read >= maxPapers) {
        papers.push({ ...base, status: "dropped", note: `Not read: only the first ${maxPapers} papers are read. Raise the limit to read more.`, retractedBy: [] });
        continue;
      }
      read++;
      say(`PaperReading ${read}: ${w.title.slice(0, 90)}`);
      const reading: PaperReading = own !== null ? { lib: real, workId: own, basis: "full text" } : { lib: scratch, workId: scratch.addWork({ title: w.title, abstract: w.abstract, doi: w.doi, year: w.year, authors: w.authors }).id, basis: "abstract" };
      if (own !== null) reads.full++;
      else reads.abstract++;
      papers.push(await readPaper(w, question, reading, { model: o.model, workspace, evidenceId: id, ...(o.now ? { now: o.now } : {}) }));
    }
  } finally {
    scratch.close();
    real.close();
    rmSync(scratchDir, { recursive: true, force: true });
  }

  const count = (f: (p: PaperResult) => boolean) => papers.filter(f).length;
  const run: EvidenceRun = {
    version: 1,
    id,
    question,
    queries,
    sources,
    date,
    created: started.toISOString(),
    model: `${o.model.provider}:${o.model.model}`,
    coverage: coverageLine(date, sources, runs, { ...reads, notRead: count((p) => p.note.startsWith("Not read")), retracted: count((p) => p.status === "retracted") }),
    notes,
    crossref: !!o.crossref,
    papers,
    runIds: papers.map((p) => p.runId).filter(Boolean),
  };
  return saveEvidence(workspace, run);
}

/** Puts the run's papers (by default every paper that has a verdict, not the retracted ones) into the library. */
export function addEvidenceToLibrary(workspace: string, id: string, workIds?: string[]): LibraryAdd {
  const run = readEvidence(workspace, id);
  const chosen = run.papers.filter((p) => (workIds ? workIds.includes(p.work.id) : p.status === "kept"));
  if (!chosen.length) throw new Error("There are no papers to add.");
  return addWorksToLibrary(workspace, chosen.map((p) => p.work));
}

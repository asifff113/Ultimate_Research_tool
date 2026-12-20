import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { prismaSpec, PrismaCounts } from "../diagram-flow.ts";
import { buildDiagramItem } from "../diagram-export.ts";
import { readRuns, type RunRecord } from "../grounding/runlog.ts";
import { openLibrary, normalizeWork, toWork } from "../library/index.ts";
import { csvCell } from "../library/export.ts";
import { fetchOpenFullTexts } from "../library/fetch.ts";
import { addWorksToLibrary } from "../literature.ts";
import type { ChatModel } from "../llm.ts";
import { cellOf, createMatrix, hasValue, isYours, Matrix, matrixCsv, readMatrix, runMatrix } from "../matrix/index.ts";
import {
  Assessment, compareAssessments, createAssessment, evaluateAssessment, listAssessments, loadTool, readAssessment, robCsv,
} from "../risk-of-bias/index.ts";
import type { RequestOptions } from "../scholar.ts";
import {
  createProject, finalStandings, prismaCounts, readProject, recordsFromLibrary, ScreeningProject,
  screeningScopeOf, screeningStatus, startFullText, updateProject,
} from "../screening/index.ts";
import {
  arxivSearchQuery, mergeWorks, searchArxiv, searchEuropePmc, searchOpenAlex, searchPubMed, searchSemanticScholar, SearchRun, Work,
} from "../sources/index.ts";
import { normalQuantile, readDataset, runMeta, saveAnalysis, toNumber } from "../statistics/index.ts";
import { readReviewJson, writeReviewJson, type ReviewEvent, type ReviewModelUse, type ReviewProtocol, type ReviewResult, type ReviewStage } from "./state.ts";

export interface ReviewRunOptions {
  /** Search results before deduplication, keyed by protocol database search id. */
  records?: unknown;
  /** Permit database queries or full-text lookups for this stage. */
  online?: boolean;
  fetcher?: RequestOptions["fetcher"];
  /** Explicitly record any unlocated full texts after attempting retrieval. */
  acceptMissing?: boolean;
  /** Start a fresh screening project when redoing title and abstract screening. */
  restart?: boolean;
  model?: ChatModel;
  temperature?: number | null;
  say?: (message: string) => void;
}

export interface ReviewContext {
  id: string;
  workspace: string;
  dir: string;
  out: string;
  protocol: ReviewProtocol;
  prior?: ReviewEvent;
  options: ReviewRunOptions;
  file(stage: ReviewStage, name: string): string;
  event(stage: ReviewStage): ReviewEvent;
}

const adapters = {
  openalex: searchOpenAlex, arxiv: searchArxiv, semanticscholar: searchSemanticScholar,
  pubmed: searchPubMed, europepmc: searchEuropePmc,
};
const Imported = z.record(z.string(), z.array(z.object({ title: z.string().trim().min(1) }).passthrough()));
export const ReviewSearch = z.object({ works: z.array(Work), runs: z.array(SearchRun) });
const Ids = z.array(z.number().int().positive());
const Retrieval = z.object({ sought: Ids, retrieved: Ids });
export const ReviewAnalyses = z.array(z.object({
  outcome: z.string(), method: z.string(), studies: z.number(), summary: z.array(z.string()), forest: z.string(),
}));

export const done = (detail: string, extra: Partial<ReviewResult> = {}): ReviewResult => ({ status: "done", detail, ...extra });
const waiting = (detail: string, extra: Partial<ReviewResult> = {}): ReviewResult => ({ status: "waiting", detail, ...extra });

const modelUse = (r: RunRecord): ReviewModelUse => ({
  model: r.provider + ":" + r.model, promptId: r.promptHash, temperature: r.temperature, runId: r.id,
});

export async function search(c: ReviewContext) {
  const file = join(c.dir, "search-input.json");
  const supplied = c.options.records !== undefined || existsSync(file);
  if (!supplied && !c.options.online) return waiting("Import database results or explicitly run an online search.");
  if (c.options.online && c.options.records !== undefined) throw new Error("Choose imported results or an online search.");
  const imports = c.options.online ? undefined : c.options.records !== undefined ? Imported.parse(c.options.records) : readReviewJson(file, Imported);
  const works: Work[] = [];
  const runs: SearchRun[] = [];
  if (imports && Object.keys(imports).some((id) => !c.protocol.databases.some((db) => db.id === id))) throw new Error("An imported batch does not match a search in the protocol.");
  for (const db of c.protocol.databases) {
    const batch = imports?.[db.id];
    if (imports && !batch) throw new Error('Supply the record array for search "' + db.id + '", even when empty.');
    if (!imports && !db.source) throw new Error('Search "' + db.id + '" needs imported results.');
    c.options.say?.("Search " + db.name);
    const source = db.source;
    const hits = batch
      ? batch.map((row) => Work.safeParse(row)).map((r, i) => r.success ? r.data : toWork(normalizeWork({ ...batch[i]!, source: db.name })))
      : await adapters[source!](db.query, db.id, db.limit, { fetcher: c.options.fetcher });
    works.push(...hits);
    runs.push({ source: db.name, label: db.id, query: !imports && source === "arxiv" ? arxivSearchQuery(db.query) : db.query, count: hits.length });
  }
  writeReviewJson(join(c.out, "search.json"), { works, runs });
  return done((imports ? "Imported " : "Found ") + works.length + " records.", { counts: { identified: works.length } });
}

export function dedup(c: ReviewContext) {
  const { works } = readReviewJson(c.file("search", "search.json"), ReviewSearch);
  const merged = mergeWorks(works);
  const added = addWorksToLibrary(c.workspace, merged);
  const ids = [...new Set(added.items.map((r) => r.id))];
  writeReviewJson(join(c.out, "works.json"), ids);
  const duplicates = works.length - ids.length;
  return done(ids.length + " unique records, " + duplicates + " duplicates removed.", { counts: { unique: ids.length, duplicates } });
}

function screenExtra(workspace: string, project: ScreeningProject) {
  const s = screeningStatus(project);
  const tests = s.stop.check?.test;
  return {
    screening: project.id,
    counts: { records: s.records, screened: s.screened, include: s.include, maybe: s.maybe, exclude: s.exclude, conflicts: s.conflicts?.length ?? 0 },
    validation: {
      kappa: s.agreement?.kappa ?? null,
      stoppingP: tests?.p ?? null, stoppingPassed: tests?.passed ?? null, targetRecall: s.stop.target, confidence: s.stop.confidence,
      calibrationN: s.model.calibration?.n ?? null, sensitivity: s.model.calibration?.sensitivity ?? null,
      specificity: s.model.calibration?.specificity ?? null,
    },
    models: readRuns(workspace).filter((r) => r.tool === "screening" && r.extra?.project === project.id && r.extra.stage === project.stage).map(modelUse),
  };
}

export function titleAbstract(c: ReviewContext) {
  const works = readReviewJson(c.file("dedup", "works.json"), Ids);
  let project: ScreeningProject;
  if (c.prior?.screening && !c.options.restart) {
    project = readProject(c.workspace, c.prior.screening);
  } else {
    if (!works.length) return waiting("The search found no unique records. Revisit the search before screening.");
    const lib = openLibrary(c.workspace);
    try {
      const { records } = recordsFromLibrary(lib, { workIds: works });
      if (records.length !== works.length) throw new Error("Restore the missing works in the library before screening.");
      project = createProject(c.workspace, {
        title: c.protocol.title, criteria: c.protocol.criteria, reviewers: c.protocol.reviewers,
        records, source: { kind: "library", detail: "review " + c.id },
      });
    } finally { lib.close(); }
  }
  const snapshot = { ...project, stage: "title-abstract" as const };
  const extra = screenExtra(c.workspace, snapshot);
  if (extra.counts.screened !== project.records.length) {
    return waiting("Settle the remaining title and abstract decisions in Screening.", extra);
  }
  writeReviewJson(join(c.out, "screening.json"), snapshot);
  return done(extra.counts.screened + " titles and abstracts screened.", extra);
}

export async function retrieve(c: ReviewContext) {
  const p = readReviewJson(c.file("title-abstract", "screening.json"), ScreeningProject);
  startFullText(p);
  const sought = p.carried ?? [];
  const wanted = screeningScopeOf(p);
  const lib = openLibrary(c.workspace);
  try {
    const ids = wanted.map((r) => r.workId!);
    const fetches = c.options.online
      ? await fetchOpenFullTexts(lib, ids, { fetcher: c.options.fetcher, say: c.options.say })
      : [];
    const retrieved = wanted.filter((r) => lib.listFiles(r.workId!).some((f) => f.parsed)).map((r) => r.id);
    const counts = { sought: sought.length, retrieved: retrieved.length, notRetrieved: sought.length - retrieved.length };
    writeReviewJson(join(c.out, "retrieval.json"), { sought, retrieved, fetches });
    if (counts.notRetrieved && !c.options.acceptMissing) {
      return waiting("Attach the remaining full texts in Library, or accept them as not retrieved.", { counts });
    }
    return done(retrieved.length + " full texts retrieved.", { counts, screening: p.id });
  } finally { lib.close(); }
}

export function fullText(c: ReviewContext) {
  const snapshot = readReviewJson(c.file("title-abstract", "screening.json"), ScreeningProject);
  const { retrieved } = readReviewJson(c.file("retrieval", "retrieval.json"), Retrieval);
  const project = readProject(c.workspace, snapshot.id);
  const titleData = (p: ScreeningProject) => JSON.stringify([
    p.records, p.criteria, p.reviewers, p.model.enabled,
    ...[p.decisions, p.resolutions, p.model.votes].map((rows) => rows.filter((r) => r.stage === "title-abstract")),
  ]);
  if (titleData(snapshot) !== titleData(project)) throw new Error("Title and abstract screening has changed. Rerun it and retrieval first.");
  const p = project.stage !== "full-text" || JSON.stringify(project.carried) !== JSON.stringify(retrieved)
    ? updateProject(c.workspace, project.id, (p) => {
      if (p.stage !== "full-text") startFullText(p);
      p.carried = retrieved;
    }).project
    : project;
  const extra = screenExtra(c.workspace, p);
  if (extra.counts.screened !== retrieved.length || extra.counts.maybe) {
    return waiting("Settle every full-text decision in Screening, including maybes and conflicts.", extra);
  }
  const standing = finalStandings(p);
  const included = screeningScopeOf(p).filter((r) => standing.get(r.id)?.standing === "include").map((r) => r.workId!);
  writeReviewJson(join(c.out, "screening.json"), p);
  writeReviewJson(join(c.out, "included.json"), included);
  return done(included.length + " studies included.", extra);
}

export async function extraction(c: ReviewContext) {
  const works = readReviewJson(c.file("full-text", "included.json"), Ids);
  if (!works.length) return waiting("There are no included studies to extract or pool.");
  const id = c.prior?.matrix ?? createMatrix(c.workspace, { title: c.protocol.title, works, columns: c.protocol.columns }).id;
  let matrix = readMatrix(c.workspace, id);
  const scope = () => {
    if (JSON.stringify(matrix.works) !== JSON.stringify(works) || JSON.stringify(matrix.columns) !== JSON.stringify(c.protocol.columns)) {
      throw new Error("The extraction scope or columns changed. Restore the protocol's works and columns.");
    }
  };
  scope();
  const lib = openLibrary(c.workspace);
  try {
    if (c.options.model) {
      await runMatrix(lib, id, { model: c.options.model, say: c.options.say });
      matrix = readMatrix(c.workspace, id);
      scope();
    }
    const cells = works.flatMap((work) => matrix.columns.map((col) => cellOf(matrix, work, col.id)));
    const pending = cells.filter((cell) => !cell || cell.reason === "model-error" ||
      (hasValue(cell) && cell.flags.length && !isYours(cell.status))).length;
    const extra = {
      matrix: id, counts: { studies: works.length, cells: cells.length, pending },
      models: readRuns(c.workspace).filter((r) => r.tool === "matrix" && r.extra?.matrix === id).map(modelUse),
    };
    if (pending) return waiting("Fill the matrix and check the flagged table or figure values in Extraction matrix.", extra);
    writeReviewJson(join(c.out, "matrix.json"), matrix);
    writeFileSync(join(c.out, "extraction.csv"), matrixCsv(lib, matrix), "utf8");
    return done("Extraction recorded for " + works.length + " studies.", extra);
  } finally { lib.close(); }
}

const assessmentReady = (tool: ReturnType<typeof loadTool>, a: Assessment) =>
  a.finished && evaluateAssessment(tool, a).domains.every((d) => d.level !== null);

export function riskOfBias(c: ReviewContext) {
  const works = readReviewJson(c.file("full-text", "included.json"), Ids);
  const { tool: toolId } = c.protocol.riskOfBias;
  const outcome = c.protocol.riskOfBias.outcome.replace(/\s+/g, " ");
  const tool = loadTool(toolId);
  const existing = listAssessments(c.workspace);
  const assessmentFor = (workId: number, reviewer: string) =>
    existing.find((a) => a.workId === workId && a.reviewer === reviewer && a.tool === toolId && a.outcome === outcome) ??
    createAssessment(c.workspace, { workId, reviewer, tool: toolId, outcome });
  const ids = c.prior?.assessments ?? works.flatMap((workId) => c.protocol.reviewers.map((reviewer) => assessmentFor(workId, reviewer).id));
  const all = ids.map((id) => readAssessment(c.workspace, id));
  const final: Assessment[] = [];
  const kappa: Record<string, number | null> = {};
  let conflicts = 0;
  for (const work of works) {
    const [first, second] = all.filter((a) => a.workId === work && a.reviewer !== "consensus");
    if (!first || !assessmentReady(tool, first) || (second && !assessmentReady(tool, second))) continue;
    if (second) {
      const comparison = compareAssessments(tool, first, second);
      kappa["kappaWork" + work] = comparison.all.kappa;
      if (comparison.disagreements.length || comparison.judgements.length || comparison.overall.a !== comparison.overall.b) {
        conflicts++;
        let consensus = all.find((a) => a.workId === work && a.reviewer === "consensus");
        if (!consensus) {
          consensus = assessmentFor(work, "consensus");
          all.push(consensus);
        }
        if (assessmentReady(tool, consensus) && consensus.note.trim() &&
          consensus.updated >= first.updated && consensus.updated >= second.updated) final.push(consensus);
        continue;
      }
    }
    final.push(first);
  }
  const assessments = all.map((a) => a.id);
  writeReviewJson(join(c.out, "assessments.json"), all);
  const extra = {
    assessments, counts: { studies: works.length, assessed: final.length, conflicts },
    validation: kappa,
    models: readRuns(c.workspace).filter((r) => r.tool === "risk-of-bias" && assessments.includes(String(r.extra?.assessment))).map(modelUse),
  };
  if (final.length !== works.length) {
    return waiting("Finish the assessments in Risk of bias. For disagreements, finish the consensus assessment and record how it was resolved in its note.", extra);
  }
  const lib = openLibrary(c.workspace);
  try {
    writeFileSync(join(c.out, "risk-of-bias.csv"), robCsv(lib, final), "utf8");
    return done(tool.name + " (" + tool.version + ") completed for " + works.length + " studies.", extra);
  } finally { lib.close(); }
}

export function statistics(c: ReviewContext) {
  const matrix = readReviewJson(c.file("extraction", "matrix.json"), Matrix);
  const lib = openLibrary(c.workspace);
  try {
    const paper = join(c.out, "analysis");
    const analyses = c.protocol.analyses.map(({ outcome, meta, normalInterval }, i) => {
      const columns = [...new Set([...Object.values(meta.columns), ...(meta.subgroup ? [meta.subgroup] : [])])];
      const se = "__review_se";
      const study = "__review_study";
      const rows = matrix.works.map((id) => {
        const value = (col: string) => {
          const cell = cellOf(matrix, id, col);
          return hasValue(cell) ? cell.value : "";
        };
        const row = [(lib.getWork(id)?.title ?? "Study") + " [" + id + "]", ...columns.map(value)];
        if (normalInterval) {
          const lower = toNumber(value(normalInterval.lower));
          const upper = toNumber(value(normalInterval.upper));
          // For a normal confidence interval, its width is twice the critical value times the standard error.
          row.push(lower !== null && upper !== null && upper > lower
            ? String((upper - lower) / (2 * normalQuantile((1 + normalInterval.level) / 2))) : "");
        }
        return row;
      });
      const heading = [study, ...columns, ...(normalInterval ? [se] : [])];
      const csv = [heading, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
      const spec = { ...meta, columns: { ...meta.columns, ...(normalInterval ? { sei: se } : {}) }, label: study, name: "synthesis_" + (i + 1), title: outcome };
      return { outcome, normalInterval, result: runMeta(readDataset(csv), spec) };
    });
    writeReviewJson(join(c.out, "analyses.json"), analyses.map(({ outcome, normalInterval, result }) => ({
      outcome, method: String(result.record.method), studies: result.result.pooled.k, summary: result.summary,
      forest: "figures/" + result.name + "-forest.svg", ...(normalInterval ? { normalInterval } : {}),
    })));
    mkdirSync(paper);
    writeReviewJson(join(paper, "urt.yaml"), { title: c.protocol.title });
    for (const { result, normalInterval } of analyses) {
      saveAnalysis(paper, { ...result, record: { ...result.record, ...(normalInterval ? { normalInterval } : {}) } });
    }
    const summaries = analyses.map(({ outcome, result }) => outcome + " (" + result.record.method + ", " + result.result.pooled.k + " studies)");
    return done(summaries.join(". ") + ".", { counts: { syntheses: analyses.length, studies: matrix.works.length } });
  } finally { lib.close(); }
}

export async function prisma(c: ReviewContext) {
  const file = c.file("full-text", "screening.json");
  const { counts: screening } = prismaCounts(readReviewJson(file, ScreeningProject));
  const { sought, retrieved } = readReviewJson(c.file("retrieval", "retrieval.json"), Retrieval);
  const included = readReviewJson(c.file("full-text", "included.json"), Ids);
  const counts = PrismaCounts.parse({
    ...screening, databases: c.event("search").counts.identified, duplicates: c.event("dedup").counts.duplicates,
    sought: sought.length, notRetrieved: sought.length - retrieved.length, includedReports: included.length,
  });
  const flow = prismaSpec(counts);
  const errors = flow.issues.filter((i) => i.rule === "DGM120").map((i) => i.message);
  if (screening.sought !== sought.length) errors.push("The number sent forward from screening does not match retrieval.");
  if (screening.includedStudies !== included.length) errors.push("The number included does not match the screening decisions.");
  writeReviewJson(join(c.out, "prisma.json"), { counts, spec: flow.spec, issues: flow.issues, errors });
  if (errors.length) return waiting(errors.join(" "), { validation: { countsBalance: false } });
  const figure = await buildDiagramItem(flow.spec, 1);
  writeFileSync(join(c.out, "prisma-flow.svg"), figure.svg, "utf8");
  return done("PRISMA counts balance.", { counts: { included: included.length }, validation: { countsBalance: true } });
}

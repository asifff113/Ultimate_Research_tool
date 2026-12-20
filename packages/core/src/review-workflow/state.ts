import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import pkg from "../../package.json" with { type: "json" };
import { libraryPaths } from "../library/db.ts";
import { SOURCES } from "../literature.ts";
import { Column, checkColumns } from "../matrix/model.ts";
import { robSlug } from "../risk-of-bias/model.ts";
import { MetaSpec } from "../statistics/index.ts";
import { slug } from "../tables.ts";

export const REVIEW_STAGES = [
  { id: "search", label: "Search", tool: "literature" },
  { id: "dedup", label: "Deduplication", tool: "library" },
  { id: "title-abstract", label: "Title and abstract screening", tool: "screening" },
  { id: "retrieval", label: "Full-text retrieval", tool: "library" },
  { id: "full-text", label: "Full-text screening", tool: "screening" },
  { id: "extraction", label: "Extraction matrix", tool: "matrix" },
  { id: "risk-of-bias", label: "Risk of bias", tool: "risk-of-bias" },
  { id: "statistics", label: "Statistics", tool: "statistics" },
  { id: "prisma", label: "PRISMA flow chart", tool: "diagram" },
  { id: "draft", label: "Draft", tool: "writing" },
  { id: "checklist", label: "PRISMA 2020 checklist", tool: "writing" },
] as const;
export const ReviewStage = z.enum(REVIEW_STAGES.map((s) => s.id));
export type ReviewStage = (typeof REVIEW_STAGES)[number]["id"];

const text = z.string().trim().min(1);
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/);

export const ReviewProtocol = z.object({
  title: text,
  pico: z.object({ population: text, intervention: text, comparator: text, outcome: text }),
  criteria: z.array(z.object({ kind: z.enum(["include", "exclude"]), text: text.max(200) })).min(1),
  databases: z.array(z.object({ id, name: text, query: text, source: z.enum(SOURCES).optional(), limit: z.number().int().min(1).max(50).default(50) })).min(1),
  dates: z.object({ start: z.iso.date(), end: z.iso.date() }),
  reviewers: z.array(text.max(40)).min(1).max(2).default(["reviewer"]),
  columns: z.array(Column).min(1),
  riskOfBias: z.object({ tool: z.enum(["rob2", "robins-i"]), outcome: text }),
  analyses: z.array(z.object({
    outcome: text,
    meta: MetaSpec.omit({ name: true, label: true }),
    normalInterval: z.object({ lower: id, upper: id, level: z.number().gt(0).lt(1) }).optional(),
  })).min(1),
}).superRefine((p, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (p.dates.start > p.dates.end) fail("The search end date must follow its start date.");
  if (!p.criteria.some((c) => c.kind === "exclude")) fail("Give at least one exclusion criterion for screening decisions.");
  if (new Set(p.databases.map((d) => d.id)).size !== p.databases.length) fail("Give each database search a distinct id.");
  if (new Set(p.reviewers.map(robSlug)).size !== p.reviewers.length ||
    p.reviewers.some((r) => !robSlug(r) || /^(model|consensus)$/.test(robSlug(r)))) {
    fail("Choose distinct reviewer names other than model and consensus.");
  }
  try { checkColumns(p.columns); } catch (e) { fail((e as Error).message); }
  const columns = new Set(p.columns.map((c) => c.id));
  for (const { meta, normalInterval } of p.analyses) {
    const mapped = [...Object.values(meta.columns), ...(meta.subgroup ? [meta.subgroup] : []),
      ...(normalInterval ? [normalInterval.lower, normalInterval.upper] : [])];
    if (normalInterval && (meta.measure !== "GEN" || meta.columns.sei || meta.columns.vi)) {
      fail("Use a normal interval only for a generic estimate without a mapped variance or standard error.");
    }
    if (!mapped.length || mapped.some((c) => !columns.has(c))) fail("Map each analysis input to an extraction column id.");
  }
});
export type ReviewProtocol = z.infer<typeof ReviewProtocol>;

const ModelUse = z.object({
  model: z.string(), promptId: z.string(), temperature: z.number().nullable(),
  calls: z.number().int().positive().optional(), runId: z.string().optional(),
});
export type ReviewModelUse = z.infer<typeof ModelUse>;

const ReviewEvent = z.object({
  id, parent: id.nullable(), stage: ReviewStage, tool: z.string(), version: z.string(), date: z.iso.datetime(),
  status: z.enum(["done", "waiting", "failed"]), detail: z.string(), counts: z.record(z.string(), z.number()),
  validation: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])),
  models: z.array(ModelUse), screening: id.optional(), matrix: id.optional(),
  assessments: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,100}$/)).optional(), paper: id.optional(),
});
export type ReviewEvent = z.infer<typeof ReviewEvent>;
export type ReviewResult = Pick<ReviewEvent, "status" | "detail"> & Partial<Pick<ReviewEvent, "counts" | "validation" | "models" | "screening" | "matrix" | "assessments" | "paper">>;

const reviewsDir = (workspace: string) => join(libraryPaths(workspace).dir, "reviews");
export const reviewFolder = (workspace: string, review: string) => join(reviewsDir(workspace), id.parse(review));
const logFile = (dir: string) => join(dir, "review.log.jsonl");

export const readReviewJson = <T>(file: string, schema: z.ZodType<T>): T =>
  schema.parse(JSON.parse(readFileSync(file, "utf8")));
export function writeReviewJson(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
}

export function newReview(workspace: string, input: unknown) {
  const protocol = ReviewProtocol.parse(input);
  const base = slug(protocol.title).replace(/_/g, "-").slice(0, 48) || "review";
  const id = base + "-" + randomUUID().slice(0, 8);
  const dir = reviewFolder(workspace, id);
  mkdirSync(reviewsDir(workspace), { recursive: true });
  mkdirSync(dir);
  writeReviewJson(join(dir, "protocol.json"), protocol);
  return { id, protocol };
}

export function listReviews(workspace: string) {
  const dir = reviewsDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || !id.safeParse(entry.name).success) return [];
    const file = join(dir, entry.name, "protocol.json");
    if (!existsSync(file)) return [];
    return [{ id: entry.name, title: readReviewJson(file, ReviewProtocol).title }];
  });
}

export function readReview(workspace: string, review: string) {
  const dir = reviewFolder(workspace, review);
  const file = join(dir, "protocol.json");
  if (!existsSync(file)) throw new Error('No review "' + review + '".');
  const protocol = readReviewJson(file, ReviewProtocol);
  const log = existsSync(logFile(dir)) ? readFileSync(logFile(dir), "utf8").split(/\r?\n/).filter(Boolean).map((line) => ReviewEvent.parse(JSON.parse(line))) : [];
  return { dir, protocol, log };
}

const lastEvent = (log: ReviewEvent[], stage: ReviewStage) => log.findLast((event) => event.stage === stage);
export type ReviewStageState = (typeof REVIEW_STAGES)[number] & {
  status: "ready" | "blocked" | "out of date" | ReviewEvent["status"];
  detail: string;
  event?: ReviewEvent;
};

export function stageStates(log: ReviewEvent[]): ReviewStageState[] {
  let parent: ReviewEvent | undefined;
  return REVIEW_STAGES.map((stage, i) => {
    const event = lastEvent(log, stage.id);
    const previous = REVIEW_STAGES[i - 1];
    const blocked = previous !== undefined && parent?.status !== "done";
    const current = !blocked && event?.parent === (parent?.id ?? null);
    const status = current ? event.status : event ? "out of date" : blocked ? "blocked" : "ready";
    const detail = current ? event.detail : blocked ? "Complete " + previous.label.toLowerCase() + " first." : "Ready to run.";
    parent = current ? event : undefined;
    return { ...stage, status, detail, event };
  });
}

export function reviewStatus(workspace: string, review: string) {
  const { protocol, log } = readReview(workspace, review);
  return { id: review, protocol, stages: stageStates(log) };
}

export const eventDir = (dir: string, event: Pick<ReviewEvent, "id">) => join(dir, "runs", event.id);

export function reviewLock(dir: string) {
  const file = join(dir, "running.lock");
  let fd: number;
  try { fd = openSync(file, "wx"); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new Error("This review has a running stage. If the process stopped, remove running.lock before retrying.");
    throw e;
  }
  return () => { closeSync(fd); unlinkSync(file); };
}

export function writeReviewEvent(dir: string, stage: ReviewStage, id: string, parent: string | null, result: ReviewResult) {
  const event = ReviewEvent.parse({
    counts: {}, validation: {}, models: [],
    ...result, id, parent, stage, tool: REVIEW_STAGES.find((s) => s.id === stage)!.tool,
    version: pkg.version, date: new Date().toISOString(),
  });
  appendFileSync(logFile(dir), JSON.stringify(event) + "\n", "utf8");
  return event;
}

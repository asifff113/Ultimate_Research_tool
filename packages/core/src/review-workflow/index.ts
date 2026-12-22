import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashPrompt } from "../grounding/runlog.ts";
import { reviewDecisions, reviewMethods, reviewSupplement } from "./audit.ts";
import { draftReview, reviewChecklist } from "./draft.ts";
import { dedup, extraction, fullText, prisma, retrieve, riskOfBias, search, statistics, titleAbstract, type ReviewContext, type ReviewRunOptions } from "./stages.ts";
import { eventDir, readReview, REVIEW_STAGES, ReviewStage, reviewLock, stageStates, writeReviewEvent, type ReviewEvent, type ReviewModelUse, type ReviewResult } from "./state.ts";

export { listReviews, newReview, REVIEW_STAGES, ReviewProtocol, ReviewStage, reviewStatus } from "./state.ts";
export type { ReviewEvent, ReviewStageState } from "./state.ts";
export type { ReviewRunOptions } from "./stages.ts";

const handlers: Record<ReviewStage, (context: ReviewContext) => ReviewResult | Promise<ReviewResult>> = {
  search, dedup, "title-abstract": titleAbstract, retrieval: retrieve, "full-text": fullText,
  extraction, "risk-of-bias": riskOfBias, statistics, prisma, draft: draftReview, checklist: reviewChecklist,
};

export async function runReviewStage(workspace: string, review: string, stage: ReviewStage, options: ReviewRunOptions = {}) {
  ReviewStage.parse(stage);
  const unlocked = readReview(workspace, review);
  const release = reviewLock(unlocked.dir);
  try {
    const { dir, protocol, log } = readReview(workspace, review);
    const stages = stageStates(log);
    const i = REVIEW_STAGES.findIndex((s) => s.id === stage);
    const previous = stages[i - 1];
    if (previous && previous.status !== "done") throw new Error("Complete " + previous.label.toLowerCase() + " first.");
    const parent = previous?.event?.id ?? null;
    const latest = stages[i]!.event;
    const prior = latest?.parent === parent ? latest : undefined;
    const current = new Map(stages.filter((s) => s.status === "done").map((s) => [s.id, s.event!]));
    const event = (s: ReviewStage) => {
      const e = current.get(s);
      if (!e) throw new Error("No current " + s + " output.");
      return e;
    };
    const id = randomUUID();
    const out = eventDir(dir, { id });
    mkdirSync(out, { recursive: true });
    const uses = new Map<string, ReviewModelUse>();
    const model = options.model;
    const tracked = model && {
      ...model,
      async complete(req: Parameters<typeof model.complete>[0]) {
        const promptId = hashPrompt(req.system + "\n\n" + req.user);
        uses.set(promptId, {
          model: model.provider + ":" + model.model, promptId, temperature: options.temperature ?? null,
          calls: (uses.get(promptId)?.calls ?? 0) + 1,
        });
        return await model.complete(req);
      },
    };
    let result: ReviewResult;
    try {
      result = await handlers[stage]({ workspace, id: review, dir, out, protocol, prior, options: { ...options, model: tracked }, event,
        file: (s, name) => join(eventDir(dir, event(s)), name),
      });
    } catch (error) {
      writeReviewEvent(dir, stage, id, parent, {
        screening: prior?.screening, assessments: prior?.assessments, matrix: prior?.matrix,
        status: "failed", detail: (error as Error).message, models: [...uses.values()],
      });
      throw error;
    }
    const recorded = result.models ?? [];
    const models = [...recorded, ...[...uses.values()].filter((use) => !recorded.some((r) => r.promptId === use.promptId && r.model === use.model))];
    return writeReviewEvent(dir, stage, id, parent, { ...result, models });
  } finally { release(); }
}

const artifacts = {
  "prisma-flow.svg": { stage: "prisma", type: "image/svg+xml" },
  "prisma.json": { stage: "prisma", type: "application/json" },
  "prisma-checklist.csv": { stage: "checklist", type: "text/csv" },
} as const;

function artifact(dir: string, events: ReviewEvent[], name: keyof typeof artifacts) {
  const info = artifacts[name];
  const event = events.find((e) => e.stage === info.stage);
  return event ? readFileSync(join(eventDir(dir, event), name), "utf8") : undefined;
}

export function reviewFiles(workspace: string, review: string) {
  const { dir, log } = readReview(workspace, review);
  const events = stageStates(log).filter((s) => s.status === "done").map((s) => s.event!);
  const files: Record<string, { type: string; body: string }> = {
    "methods.md": { type: "text/markdown", body: reviewMethods(events) + "\n" },
    "supplement.csv": { type: "text/csv", body: reviewSupplement(log) },
    "decisions.csv": { type: "text/csv", body: reviewDecisions(workspace, dir, log) },
    "review.log.jsonl": { type: "application/x-ndjson", body: existsSync(join(dir, "review.log.jsonl")) ? readFileSync(join(dir, "review.log.jsonl"), "utf8") : "" },
  };
  for (const name of Object.keys(artifacts) as (keyof typeof artifacts)[]) {
    const body = artifact(dir, events, name);
    if (body !== undefined) files[name] = { type: artifacts[name].type, body };
  }
  return files;
}

export function exportReview(workspace: string, review: string, out?: string) {
  const state = readReview(workspace, review);
  const dir = out ?? join(state.dir, "export", state.log.at(-1)?.id ?? "protocol");
  const files = Object.entries(reviewFiles(workspace, review));
  mkdirSync(dir, { recursive: true });
  for (const [name, file] of files) writeFileSync(join(dir, name), file.body, "utf8");
  return files.map(([name]) => join(dir, name));
}

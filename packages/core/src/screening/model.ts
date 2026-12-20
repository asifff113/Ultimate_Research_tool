// What a screening project is. Stored as <workspace>/library/screening/<id>.json (see store.ts); nothing here
// touches the disk. A record is only ever excluded by a human decision: the model's votes and the order are advice.

import { z } from "zod";

export const STAGES = ["title-abstract", "full-text"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABELS: Record<Stage, string> = { "title-abstract": "Title and abstract", "full-text": "Full text" };

export const SCREEN_DECISIONS = ["include", "exclude", "maybe"] as const;
export type ScreenDecision = (typeof SCREEN_DECISIONS)[number];

/** The name the model reviewer goes by; no human reviewer may use it. */
export const MODEL_REVIEWER = "model";

export const Criterion = z.object({
  id: z.string().regex(/^[ie]\d{1,3}$/),
  kind: z.enum(["include", "exclude"]),
  text: z.string().trim().min(1).max(200),
});
export type Criterion = z.infer<typeof Criterion>;

export const ScreenRecord = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  abstract: z.string().default(""),
  authors: z.array(z.string()).default([]),
  year: z.string().default(""),
  doi: z.string().default(""),
  /** The work in the library this record came from, when it came from there. */
  workId: z.number().int().optional(),
});
export type ScreenRecord = z.infer<typeof ScreenRecord>;

/** Where a record was shown from when it was decided. */
export const VIAS = ["ranked", "random-sample", "stop-check", "model-check", "manual"] as const;
export type Via = (typeof VIAS)[number];

/** One decision by one human. Never edited or removed: a changed mind is a newer row. */
export const HumanDecision = z.object({
  seq: z.number().int(),
  recordId: z.number().int(),
  reviewer: z.string(),
  stage: z.enum(STAGES),
  decision: z.enum(SCREEN_DECISIONS),
  /** The criterion that is the reason, for an exclusion. */
  criterionId: z.string().optional(),
  reason: z.string().default(""),
  /** The place of this record in what this reviewer has screened at this stage (1 = first). A changed decision keeps it. */
  order: z.number().int(),
  via: z.enum(VIAS).default("manual"),
  at: z.string(),
});
export type HumanDecision = z.infer<typeof HumanDecision>;

/** How a conflict (two reviewers, or a reviewer and the model) was settled. */
export const Resolution = z.object({
  seq: z.number().int(),
  recordId: z.number().int(),
  stage: z.enum(STAGES),
  decision: z.enum(SCREEN_DECISIONS),
  criterionId: z.string().optional(),
  reason: z.string().default(""),
  by: z.string(),
  note: z.string().default(""),
  at: z.string(),
});
export type Resolution = z.infer<typeof Resolution>;

export const ModelVote = z.object({
  recordId: z.number().int(),
  stage: z.enum(STAGES),
  vote: z.enum(["include", "exclude", "unsure"]),
  /** Words from the title or abstract that support the vote; "" when the vote is unsure. */
  quote: z.string().default(""),
  reason: z.string().default(""),
  /** What the model said before a missing quote turned it into "unsure"; "" when nothing changed. */
  claimed: z.string().default(""),
  at: z.string(),
});
export type ModelVote = z.infer<typeof ModelVote>;

export const Calibration = z.object({
  /** Human decisions the model was compared with. */
  n: z.number().int(),
  tp: z.number().int(),
  fn: z.number().int(),
  tn: z.number().int(),
  fp: z.number().int(),
  /** Of the records the human included, the share the model included or was unsure about. null: no such records. */
  sensitivity: z.number().nullable(),
  specificity: z.number().nullable(),
  at: z.string(),
});
export type Calibration = z.infer<typeof Calibration>;

/** A random sample of unscreened records, screened to test whether the target recall has been reached. */
export const StopCheck = z.object({
  id: z.number().int(),
  stage: z.enum(STAGES),
  drawn: z.string(),
  /** Records the human had screened (the active-learning part) when the sample was drawn. */
  alIds: z.array(z.number().int()),
  /** The sample, in the random order it is shown. */
  sample: z.array(z.number().int()),
  /** Records not yet screened when it was drawn (the sample came from these). */
  remaining: z.number().int(),
  target: z.number(),
  confidence: z.number(),
});
export type StopCheck = z.infer<typeof StopCheck>;

export const ScreeningProject = z.object({
  version: z.literal(1).default(1),
  id: z.string(),
  title: z.string(),
  stage: z.enum(STAGES).default("title-abstract"),
  criteria: z.array(Criterion).default([]),
  /** One or two humans. */
  reviewers: z.array(z.string().trim().min(1).max(40)).min(1).max(2),
  /** Two reviewers who cannot see each other's decisions, conflicts or agreement until both have finished the stage. */
  blind: z.boolean().default(true),
  seed: z.number().int().default(42),
  target: z.number().min(0.5).max(0.999).default(0.95),
  confidence: z.number().min(0.5).max(0.999).default(0.95),
  source: z.object({ kind: z.enum(["library", "csv", "ris", "list"]), detail: z.string().default("") }),
  records: z.array(ScreenRecord),
  /** The records that went on to the full-text stage; null before that stage starts. */
  carried: z.array(z.number().int()).nullable().default(null),
  decisions: z.array(HumanDecision).default([]),
  resolutions: z.array(Resolution).default([]),
  stopChecks: z.array(StopCheck).default([]),
  model: z
    .object({
      enabled: z.boolean().default(false),
      provider: z.string().default(""),
      name: z.string().default(""),
      votes: z.array(ModelVote).default([]),
      calibration: Calibration.nullable().default(null),
    })
    .default({ enabled: false, provider: "", name: "", votes: [], calibration: null }),
  nextSeq: z.number().int().default(1),
  created: z.string(),
  updated: z.string(),
});
export type ScreeningProject = z.infer<typeof ScreeningProject>;

/** The records a stage is about: everyone at title and abstract, the records carried forward at full text. */
export function screeningScopeOf(p: ScreeningProject, stage: Stage = p.stage): ScreenRecord[] {
  if (stage === "title-abstract") return p.records;
  const keep = new Set(p.carried ?? []);
  return p.records.filter((r) => keep.has(r.id));
}

export const recordText = (r: ScreenRecord) => `${r.title}\n${r.abstract}`.trim();
export const isRelevant = (d: ScreenDecision | "include" | "exclude" | "maybe") => d !== "exclude";

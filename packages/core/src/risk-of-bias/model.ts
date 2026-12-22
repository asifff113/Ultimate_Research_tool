// The shapes of the risk-of-bias tool: a tool definition (domains, question ids, decision rules as data) and an
// assessment (a person's answers to those questions for one study and outcome). Pure data, no files, no model.
// The definitions are in packages/core/skills/risk-of-bias/*.json and contain no question text (see docs/tools/risk-of-bias.md).

import { z } from "zod";

export const ANSWERS = ["Y", "PY", "PN", "N", "NI", "NA", "WY", "SY", "WN", "SN"] as const;
export const AnswerValue = z.enum(ANSWERS);
export type AnswerValue = z.infer<typeof AnswerValue>;

export const ANSWER_LABELS: Record<AnswerValue, string> = {
  Y: "Yes",
  PY: "Probably yes",
  PN: "Probably no",
  N: "No",
  NI: "No information",
  NA: "Not applicable",
  WY: "Weak yes",
  SY: "Strong yes",
  WN: "Weak no",
  SN: "Strong no",
};

// ---------- tool definitions ----------

/** A test on the answers of the question or questions a node asks. Branches are tried in order; the first that holds is taken. */
const Condition = z.union([
  /** One question, answered with one of these. */
  z.strictObject({ on: z.array(AnswerValue).min(1) }),
  /** Several questions: every one answered with one of these. */
  z.strictObject({ all: z.array(AnswerValue).min(1) }),
  /** Several questions: at least one answered with one of these. */
  z.strictObject({ any: z.array(AnswerValue).min(1) }),
  /** Several questions: the number answered with one of these is at least `min` and at most `max`. */
  z.strictObject({ count: z.strictObject({ in: z.array(AnswerValue).min(1), min: z.number().int().optional(), max: z.number().int().optional() }) }),
  z.strictObject({ else: z.literal(true) }),
]);
export type Condition = z.infer<typeof Condition>;

const Branch = z.strictObject({
  if: Condition,
  /** The id of another node of the part, or "=<level id>" for a result. */
  to: z.string(),
});

const Node = z.strictObject({ ask: z.union([z.string(), z.array(z.string()).min(2)]), branches: z.array(Branch).min(1) });
export type Node = z.infer<typeof Node>;

/** One decision tree. Its result is a level. */
const Part = z.strictObject({
  id: z.string(),
  start: z.string(),
  nodes: z.record(z.string(), Node),
  /** The part is left out when its first question is answered "not applicable". */
  skipIfNA: z.boolean().optional(),
});
export type Part = z.infer<typeof Part>;

const Combine = z.strictObject({
  /** The result of the domain is the worst result of its parts. */
  rule: z.literal("worst"),
  /** The parts that count in that first step (default: all). */
  stages: z.array(z.string()).optional(),
  /** After that: this many parts at a level make it a worse one. */
  escalate: z.array(z.strictObject({ level: z.string(), min: z.number().int(), to: z.string() })).optional(),
  /** After that: when the result is one of these levels, another part decides instead. */
  then: z.strictObject({ when: z.array(z.string()), part: z.string() }).optional(),
});

const Question = z.strictObject({ id: z.string(), answers: z.array(AnswerValue).min(2) });

const Variant = z.strictObject({
  id: z.string(),
  label: z.string().default(""),
  /** True when no algorithm is shipped for this domain: the judgement is yours. */
  manual: z.boolean().optional(),
  questions: z.array(Question).min(1),
  parts: z.array(Part),
  combine: Combine,
});
export type Variant = z.infer<typeof Variant>;

const Domain = z.strictObject({ id: z.string(), name: z.string(), variants: z.array(Variant).min(1) });
export type Domain = z.infer<typeof Domain>;

const Level = z.strictObject({ id: z.string(), label: z.string(), short: z.string(), symbol: z.string(), color: z.string() });
export type Level = z.infer<typeof Level>;

export const ToolDef = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}$/),
  name: z.string(),
  fullName: z.string(),
  version: z.string(),
  designs: z.string(),
  source: z.string(),
  paper: z.string(),
  licence: z.string(),
  notes: z.array(z.string()).optional(),
  /** From best to worst. */
  levels: z.array(Level).min(2),
  overall: z.strictObject({
    rule: z.literal("worst"),
    hints: z.array(z.strictObject({ level: z.string(), min: z.number().int(), text: z.string() })).default([]),
  }),
  domains: z.array(Domain).min(1),
});
export type ToolDef = z.infer<typeof ToolDef>;

/** The key under which an answer is stored: the same question id can mean different things in two variants. */
export const questionKey = (domainId: string, variantId: string, questionId: string) => `${domainId}:${variantId}:${questionId}`;

// ---------- assessments ----------

/** Where in the work the words of an answer are. */
export const RobEvidence = z.object({
  quote: z.string().default(""),
  /** "P7": the paragraph of the stored text the quote is in. */
  passage: z.string().default(""),
  section: z.string().default(""),
  page: z.number().default(0),
  fileId: z.number().nullable().default(null),
  fileName: z.string().default(""),
  /** True when the quote is in the work's title or abstract rather than in a stored file. */
  fromAbstract: z.boolean().default(false),
});
export type RobEvidence = z.infer<typeof RobEvidence>;

export const Confirmed = RobEvidence.extend({
  value: AnswerValue,
  time: z.string(),
  /** Taken over from the model's suggestion, or typed by the person. */
  from: z.enum(["suggestion", "you"]),
});
export type Confirmed = z.infer<typeof Confirmed>;

export const RobSuggestion = RobEvidence.extend({
  value: AnswerValue,
  time: z.string(),
  runId: z.string().default(""),
});
export type RobSuggestion = z.infer<typeof RobSuggestion>;

export const StoredAnswer = z.object({
  /** What a person decided. Only this counts towards a judgement. */
  confirmed: Confirmed.nullable().default(null),
  /** What the model proposed, shown as a suggestion until it is confirmed. */
  suggestion: RobSuggestion.nullable().default(null),
  /** For a refused suggestion: what the model said and why it was dropped. It is not a result. */
  rejected: z.object({ value: z.string(), quote: z.string(), reason: z.string(), detail: z.string(), runId: z.string().default("") }).nullable().default(null),
  note: z.string().default(""),
});
export type StoredAnswer = z.infer<typeof StoredAnswer>;

export const RobOverride = z.object({ level: z.string(), reason: z.string() });
export type RobOverride = z.infer<typeof RobOverride>;

const AssessmentChange = z.object({
  time: z.string(),
  field: z.string(),
  key: z.string(),
  before: z.json(),
  after: z.json(),
});

export const Assessment = z.object({
  history: z.array(AssessmentChange).optional(),
  version: z.literal(1).default(1),
  id: z.string(),
  workId: z.number(),
  /** The result being assessed ("recall at one week"). Free text. */
  outcome: z.string().default(""),
  tool: z.string(),
  /** The version of the tool definition the algorithm came from, for the methods sentence. */
  toolVersion: z.string().default(""),
  reviewer: z.string().default("reviewer-1"),
  created: z.string(),
  updated: z.string(),
  /** The variant chosen for each domain that has more than one. */
  variants: z.record(z.string(), z.string()).default({}),
  answers: z.record(z.string(), StoredAnswer).default({}),
  /** A judgement you set yourself ("a domain id" or "overall"), with the reason. */
  overrides: z.record(z.string(), RobOverride).default({}),
  domainNotes: z.record(z.string(), z.string()).default({}),
  note: z.string().default(""),
  /** Marked finished by its reviewer: in blind mode the other reviewer's answers are shown only when both are. */
  finished: z.boolean().default(false),
  /** "provider:model" of the last pre-fill, for the record. */
  model: z.string().default(""),
});
export type Assessment = z.infer<typeof Assessment>;

export const robSlug = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

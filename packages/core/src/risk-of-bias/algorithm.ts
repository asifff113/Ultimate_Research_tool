// The published decision rules, applied. A domain's answers go through its decision trees (data in the tool
// definition); the domain's judgement is the worst result of its parts; the overall judgement is the worst domain.
// Nothing here uses a model. Only answers a person has confirmed count (`confirmedOnly`); the same walk over
// confirmed answers and suggestions gives the provisional judgement shown beside it.

import { asked, domainOf, levelRank, partOf, variantOf } from "./tools.ts";
import { questionKey, type Assessment, type AnswerValue, type Condition, type Node, type Part, type ToolDef, type Variant } from "./model.ts";

/** The answer to a question of the variant, or undefined when there is none (yet). */
export type Answers = (questionId: string) => AnswerValue | undefined;

export interface PartResult {
  part: string;
  /** The level reached, when the walk got to a result. */
  level?: string;
  /** Questions on the path that have no answer yet: the first node that lacks answers. */
  waiting: string[];
  /** An answer that no branch handles (for example "not applicable" where an answer is needed). */
  invalid?: { question: string; answer: AnswerValue; node: string };
  /** The questions the path went through, in order. */
  path: string[];
  /** "node#branch" for each branch taken, so a test can show that every branch has been walked. */
  trail: string[];
  skipped?: boolean;
}

function holds(c: Condition, qs: string[], get: Answers): boolean {
  const values = qs.map((q) => get(q) as AnswerValue);
  if ("on" in c) return c.on.includes(values[0]!);
  if ("all" in c) return values.every((v) => c.all.includes(v));
  if ("any" in c) return values.some((v) => c.any.includes(v));
  if ("count" in c) {
    const n = values.filter((v) => c.count.in.includes(v)).length;
    return n >= (c.count.min ?? 0) && n <= (c.count.max ?? Infinity);
  }
  return true;
}

export function walkPart(part: Part, get: Answers): PartResult {
  const out: PartResult = { part: part.id, waiting: [], path: [], trail: [] };
  let at = part.start;
  for (let guard = 0; guard < 50; guard++) {
    const node: Node = part.nodes[at]!;
    const qs = asked(node.ask);
    const missing = qs.filter((q) => get(q) === undefined);
    out.path.push(...qs);
    if (missing.length) {
      out.waiting = missing;
      return out;
    }
    if (part.skipIfNA && at === part.start && get(qs[0]!) === "NA") return { ...out, skipped: true, path: [], trail: [] };
    const i = node.branches.findIndex((b) => holds(b.if, qs, get));
    if (i < 0) {
      const bad = qs.find((q) => get(q) === "NA") ?? qs[0]!;
      return { ...out, invalid: { question: bad, answer: get(bad)!, node: at } };
    }
    out.trail.push(`${at}#${i}`);
    const to = node.branches[i]!.to;
    if (to.startsWith("=")) return { ...out, level: to.slice(1) };
    at = to;
  }
  throw new Error(`The part "${part.id}" does not end.`);
}

export type DomainStatus =
  /** The algorithm gave a level. */
  | "done"
  /** Some questions on the path are not answered (or not confirmed). */
  | "waiting"
  /** An answer has no rule at its place. */
  | "invalid"
  /** No algorithm is shipped for this domain. */
  | "manual";

export interface DomainEval {
  status: DomainStatus;
  level?: string;
  /** Questions to answer next. */
  waiting: string[];
  invalid?: { question: string; answer: AnswerValue; node: string };
  /** Every question the path went through. */
  asked: string[];
  parts: PartResult[];
}

export function evalVariant(tool: ToolDef, v: Variant, get: Answers): DomainEval {
  if (v.manual || !v.parts.length) return { status: "manual", waiting: [], asked: [], parts: [] };
  const stages = (v.combine.stages ?? v.parts.map((p) => p.id)).map((id) => partOf(v, id));
  const results = stages.map((p) => walkPart(p, get));
  const live = results.filter((r) => !r.skipped);
  const waiting = [...new Set(live.flatMap((r) => r.waiting))];
  const invalid = live.find((r) => r.invalid)?.invalid;
  const asked_ = [...new Set(live.flatMap((r) => r.path))];
  if (invalid) return { status: "invalid", waiting, invalid, asked: asked_, parts: results };
  if (waiting.length || live.some((r) => !r.level)) return { status: "waiting", waiting, asked: asked_, parts: results };
  if (!live.length) return { status: "invalid", waiting: [], invalid: undefined, asked: [], parts: results };
  const rank = (l: string) => levelRank(tool, l);
  let level = live.map((r) => r.level!).reduce((a, b) => (rank(b) > rank(a) ? b : a));
  for (const e of v.combine.escalate ?? []) if (live.filter((r) => r.level === e.level).length >= e.min && rank(e.to) > rank(level)) level = e.to;
  if (v.combine.then?.when.includes(level)) {
    const next = walkPart(partOf(v, v.combine.then.part), get);
    const parts = [...results, next];
    const all = [...new Set([...asked_, ...next.path])];
    if (next.invalid) return { status: "invalid", waiting: [], invalid: next.invalid, asked: all, parts };
    if (!next.level) return { status: "waiting", waiting: next.waiting, asked: all, parts };
    return { status: "done", level: next.level, waiting: [], asked: all, parts };
  }
  return { status: "done", level, waiting: [], asked: asked_, parts: results };
}

// ---------- an assessment ----------

export interface DomainJudgement {
  domain: string;
  name: string;
  variant: string;
  /** From confirmed answers only. */
  confirmed: DomainEval;
  /** From confirmed answers and suggestions together: a preview, never a result. */
  provisional: DomainEval;
  /** The level the algorithm gave from confirmed answers. */
  algorithm: string | null;
  override: { level: string; reason: string } | null;
  /** The override if there is one, else the algorithm's level: what counts. Null until there is one. */
  level: string | null;
  /** Questions to confirm next. */
  waiting: string[];
}

export interface OverallJudgement {
  /** The worst domain level, when every domain has one. */
  algorithm: string | null;
  override: { level: string; reason: string } | null;
  level: string | null;
  /** Domains still without a level. */
  missing: string[];
  hints: string[];
}

export interface AssessmentEval {
  domains: DomainJudgement[];
  overall: OverallJudgement;
}

const confirmedValue = (a: Assessment, key: string) => a.answers[key]?.confirmed?.value;
const provisionalValue = (a: Assessment, key: string) => a.answers[key]?.confirmed?.value ?? a.answers[key]?.suggestion?.value;

export function evaluateAssessment(tool: ToolDef, a: Assessment): AssessmentEval {
  const domains = tool.domains.map((d): DomainJudgement => {
    const v = variantOf(tool, d.id, a.variants);
    const getter = (read: (a: Assessment, key: string) => AnswerValue | undefined): Answers => (q) => read(a, questionKey(d.id, v.id, q));
    const confirmed = evalVariant(tool, v, getter(confirmedValue));
    const provisional = evalVariant(tool, v, getter(provisionalValue));
    const ov = a.overrides[d.id];
    const override = ov && ov.reason.trim() && tool.levels.some((l) => l.id === ov.level) ? ov : null;
    const algorithm = confirmed.status === "done" ? confirmed.level! : null;
    return { domain: d.id, name: d.name, variant: v.id, confirmed, provisional, algorithm, override, level: override?.level ?? algorithm, waiting: confirmed.waiting };
  });
  const missing = domains.filter((d) => d.level === null).map((d) => d.domain);
  const rank = (l: string) => levelRank(tool, l);
  const algorithm = missing.length ? null : domains.map((d) => d.level!).reduce((x, y) => (rank(y) > rank(x) ? y : x));
  const ov = a.overrides.overall;
  const override = ov && ov.reason.trim() && tool.levels.some((l) => l.id === ov.level) ? ov : null;
  const hints = tool.overall.hints.filter((h) => domains.filter((d) => d.level === h.level).length >= h.min).map((h) => h.text);
  return { domains, overall: { algorithm, override, level: override?.level ?? algorithm, missing, hints } };
}

/** The questions of a domain's active variant, in order, with whether the algorithm's path needs them now. */
export function domainQuestions(tool: ToolDef, a: Assessment, domainId: string) {
  const v = variantOf(tool, domainId, a.variants);
  const ev = evalVariant(tool, v, (q) => provisionalValue(a, questionKey(domainId, v.id, q)));
  const onPath = new Set(ev.asked);
  return v.questions.map((q) => ({ ...q, key: questionKey(domainId, v.id, q.id), onPath: v.manual ? true : onPath.has(q.id) }));
}

export { domainOf };

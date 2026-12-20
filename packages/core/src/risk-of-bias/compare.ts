// Two reviewers: where they disagree, and Cohen's kappa per domain. Code only, no model.
// Blind mode: nothing is compared until both reviewers have marked their assessment finished (`force` skips that).
// Answers are folded as the guidance recommends for agreement statistics: "yes" and "probably yes" count as one
// answer, and "no" and "probably no" as another. Only questions both reviewers have confirmed are compared.

import { evaluateAssessment } from "./algorithm.ts";
import { questionKey, type Assessment, type AnswerValue, type ToolDef } from "./model.ts";
import { variantOf } from "./tools.ts";

export const foldAnswer = (v: AnswerValue): string => (v === "PY" ? "Y" : v === "PN" ? "N" : v);

/** Cohen's kappa for pairs of categories. Null when it is not defined (no pairs, or both used one category only). */
export function robCohenKappa(pairs: [string, string][]): number | null {
  const n = pairs.length;
  if (!n) return null;
  const cats = [...new Set(pairs.flat())];
  const po = pairs.filter(([a, b]) => a === b).length / n;
  const pe = cats.reduce((s, c) => s + (pairs.filter(([a]) => a === c).length / n) * (pairs.filter(([, b]) => b === c).length / n), 0);
  if (pe >= 1) return null;
  return (po - pe) / (1 - pe);
}

export interface Disagreement {
  domain: string;
  key: string;
  question: string;
  a: AnswerValue;
  b: AnswerValue;
  /** Disagreement after folding yes/probably yes and no/probably no. */
  real: boolean;
}

export interface DomainAgreement {
  domain: string;
  name: string;
  /** Questions both reviewers confirmed. */
  compared: number;
  agree: number;
  kappa: number | null;
}

export interface RobComparison {
  reviewers: [string, string];
  domains: DomainAgreement[];
  /** Over all domains together. */
  all: { compared: number; agree: number; kappa: number | null };
  disagreements: Disagreement[];
  /** Domain judgements that differ: the level each reviewer reached (null: none yet). */
  judgements: { work: number; domain: string; a: string | null; b: string | null }[];
  overall: { a: string | null; b: string | null };
}

export interface RobCompareOptions {
  /** Compare even when a reviewer has not marked finished. */
  force?: boolean;
}

function pairsOf(tool: ToolDef, a: Assessment, b: Assessment) {
  const out: { domain: string; key: string; question: string; a: AnswerValue; b: AnswerValue }[] = [];
  for (const d of tool.domains) {
    const va = variantOf(tool, d.id, a.variants);
    const vb = variantOf(tool, d.id, b.variants);
    if (va.id !== vb.id) continue; // different variants ask different questions: not comparable
    for (const q of va.questions) {
      const key = questionKey(d.id, va.id, q.id);
      const x = a.answers[key]?.confirmed?.value;
      const y = b.answers[key]?.confirmed?.value;
      if (x && y) out.push({ domain: d.id, key, question: q.id, a: x, b: y });
    }
  }
  return out;
}

/** Agreement of reviewer pairs over several studies: each pair is two assessments of the same study and outcome. */
export function compareMany(tool: ToolDef, pairs: [Assessment, Assessment][], opts: RobCompareOptions = {}): RobComparison {
  for (const [a, b] of pairs) if (!opts.force && !(a.finished && b.finished)) throw new Error("Blind mode: the answers of one reviewer are compared with the other's only when both have marked their assessment finished.");
  const items = pairs.flatMap(([a, b]) => pairsOf(tool, a, b));
  const domains = tool.domains.map((d): DomainAgreement => {
    const mine = items.filter((i) => i.domain === d.id);
    return { domain: d.id, name: d.name, compared: mine.length, agree: mine.filter((i) => foldAnswer(i.a) === foldAnswer(i.b)).length, kappa: robCohenKappa(mine.map((i) => [foldAnswer(i.a), foldAnswer(i.b)])) };
  });
  const [first, second] = pairs[0] ?? [];
  const judgements = pairs.flatMap(([a, b]) => {
    const ea = evaluateAssessment(tool, a);
    const eb = evaluateAssessment(tool, b);
    return ea.domains.map((d, i) => ({ work: a.workId, domain: d.domain, a: d.level, b: eb.domains[i]!.level })).filter((j) => j.a !== j.b);
  });
  const eo = first && second ? [evaluateAssessment(tool, first).overall.level, evaluateAssessment(tool, second).overall.level] : [null, null];
  return {
    reviewers: [first?.reviewer ?? "", second?.reviewer ?? ""],
    domains,
    all: { compared: items.length, agree: items.filter((i) => foldAnswer(i.a) === foldAnswer(i.b)).length, kappa: robCohenKappa(items.map((i) => [foldAnswer(i.a), foldAnswer(i.b)])) },
    disagreements: items.filter((i) => i.a !== i.b).map((i) => ({ domain: i.domain, key: i.key, question: i.question, a: i.a, b: i.b, real: foldAnswer(i.a) !== foldAnswer(i.b) })),
    judgements,
    overall: { a: eo[0] ?? null, b: eo[1] ?? null },
  };
}

export const compareAssessments = (tool: ToolDef, a: Assessment, b: Assessment, opts: RobCompareOptions = {}) => compareMany(tool, [[a, b]], opts);

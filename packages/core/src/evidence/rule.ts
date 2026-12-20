// The summary rule. Published in docs/tools/evidence.md and shown on the screen, so it is written here once.
//
//   1. Only papers with a verdict whose quote was found, and that are not retracted, are counted.
//   2. A paper counts as "supports", "opposes" or "mixed". "no finding" and "not relevant" are listed but carry no direction.
//   3. Each counted paper has a weight: the weight of its design times the weight of its size.
//   4. With fewer than 5 counted papers the answer is "too few studies".
//   5. Otherwise the weighted share of "supports" (of all counted weight) decides: at least 70% is "yes",
//      the share of "opposes" at least 70% is "no", anything else is "mixed".
// The counts per verdict are always shown beside the answer; the weighted shares never stand alone.

import type { Design, EvidenceRun, PaperResult } from "./model.ts";

export const DESIGN_WEIGHTS: Record<Design, number> = { "meta-analysis": 4, RCT: 3, cohort: 2, "case-control": 1.5, "cross-sectional": 1, other: 0.5, "case report": 0.25 };
/** A design the paper did not state, or whose quote was not found, weighs as "other". */
export const UNSTATED_DESIGN_WEIGHT = DESIGN_WEIGHTS.other;

/** Size steps: fewer than 30 participants 0.5, 30-99 0.75, 100-999 1, 1000 or more 1.25, not stated 0.5. */
export const SIZE_STEPS: { from: number; weight: number; label: string }[] = [
  { from: 1000, weight: 1.25, label: "1000 or more" },
  { from: 100, weight: 1, label: "100 to 999" },
  { from: 30, weight: 0.75, label: "30 to 99" },
  { from: 0, weight: 0.5, label: "fewer than 30" },
];
export const UNSTATED_SIZE_WEIGHT = 0.5;

export const MIN_STUDIES = 5;
export const AGREEMENT = 0.7;

export const sizeWeight = (n: number | null): number => (n === null || !Number.isFinite(n) || n < 0 ? UNSTATED_SIZE_WEIGHT : SIZE_STEPS.find((s) => n >= s.from)!.weight);
export const designWeight = (d: Design | null): number => (d ? DESIGN_WEIGHTS[d] : UNSTATED_DESIGN_WEIGHT);
export const paperWeight = (p: Pick<PaperResult, "design" | "n">): number => designWeight(p.design) * sizeWeight(p.n);

export type EvidenceAnswer = "yes" | "no" | "mixed" | "too few studies";

export interface EvidenceSummary {
  answer: EvidenceAnswer;
  /** The answer in a sentence that carries the counts. */
  sentence: string;
  counts: { supports: number; opposes: number; mixed: number; noFinding: number; notRelevant: number; dropped: number; retracted: number; papers: number };
  /** Papers that count toward the answer: supports + opposes + mixed. */
  counted: number;
  minStudies: number;
  /** Share of the counted weight, 0 to 1. Always shown with the counts. Null when nothing counts. */
  shares: { supports: number; opposes: number; mixed: number } | null;
}

export interface RuleOptions {
  minStudies?: number;
  agreement?: number;
}

/** The rule as plain sentences, for the screen and the docs. */
export function ruleText(o: RuleOptions = {}): string[] {
  const min = o.minStudies ?? MIN_STUDIES;
  const agree = Math.round((o.agreement ?? AGREEMENT) * 100);
  return [
    "Only papers whose verdict has a quote found in the paper, and that are not retracted, are counted. Retracted papers are listed apart.",
    "Each counted paper weighs its design times its size. Design: " + Object.entries(DESIGN_WEIGHTS).map(([d, w]) => `${d} ${w}`).join(", ") + ` (not stated: ${UNSTATED_DESIGN_WEIGHT}). Size: ${SIZE_STEPS.slice().reverse().map((s) => `${s.label} ${s.weight}`).join(", ")}, not stated ${UNSTATED_SIZE_WEIGHT}.`,
    `With fewer than ${min} papers that support, oppose or find mixed results, the answer is "too few studies".`,
    `Otherwise: "yes" when papers that support hold at least ${agree}% of the weight, "no" when papers that oppose do, and "mixed" in every other case.`,
    "The counts of each verdict are always shown with the answer. \"No finding\" and \"not relevant\" papers are listed but carry no direction.",
  ];
}

export function summarizeEvidence(papers: Pick<PaperResult, "status" | "verdict" | "design" | "n">[], o: RuleOptions = {}): EvidenceSummary {
  const min = o.minStudies ?? MIN_STUDIES;
  const agreement = o.agreement ?? AGREEMENT;
  const counts = { supports: 0, opposes: 0, mixed: 0, noFinding: 0, notRelevant: 0, dropped: 0, retracted: 0, papers: papers.length };
  const weight = { supports: 0, opposes: 0, mixed: 0 };
  for (const p of papers) {
    if (p.status === "retracted") counts.retracted++;
    else if (p.status === "dropped" || !p.verdict) counts.dropped++;
    else if (p.verdict === "no finding") counts.noFinding++;
    else if (p.verdict === "not relevant") counts.notRelevant++;
    else {
      counts[p.verdict]++;
      weight[p.verdict] += paperWeight(p);
    }
  }
  const counted = counts.supports + counts.opposes + counts.mixed;
  const total = weight.supports + weight.opposes + weight.mixed;
  const shares = counted ? { supports: weight.supports / total, opposes: weight.opposes / total, mixed: weight.mixed / total } : null;
  const answer: EvidenceAnswer = !shares || counted < min ? "too few studies" : shares.supports >= agreement ? "yes" : shares.opposes >= agreement ? "no" : "mixed";
  const tally = `${counts.supports} support, ${counts.opposes} oppose, ${counts.mixed} mixed`;
  const sentence = answer === "too few studies" ? `Too few studies: ${counted} paper${counted === 1 ? "" : "s"} with a direction (${tally}); at least ${min} are needed for an answer.` : `${answer === "yes" ? "Yes" : answer === "no" ? "No" : "Mixed"}: ${tally}, from ${counted} papers with a direction.`;
  return { answer, sentence, counts, counted, minStudies: min, shares };
}

export const summarizeRun = (run: Pick<EvidenceRun, "papers">, o: RuleOptions = {}) => summarizeEvidence(run.papers, o);

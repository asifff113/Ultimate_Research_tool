// The benchmark hook: `urt evidence bench <questions.jsonl>` runs the tool on questions that come with a given
// verdict and compares its summary with it. The questions are the user's own file (for example a local copy of a
// published set); none ships in this repository. One JSON object per line:
//   {"question": "Does X reduce Y?", "verdict": "yes" | "no" | "mixed", "queries": ["optional", "searches"]}
// "supports" / "opposes" are accepted for yes / no. The result is counted by outcome: agree, disagree, and "too few studies"
// (the tool declined to answer), never one number.

import { askEvidence, type EvidenceAskOptions } from "./run.ts";
import { summarizeRun, type EvidenceAnswer } from "./rule.ts";

export type Given = "yes" | "no" | "mixed";
export interface BenchQuestion {
  question: string;
  verdict: Given;
  queries?: string[];
}

const ALIASES: Record<string, Given> = { yes: "yes", supports: "yes", positive: "yes", no: "no", opposes: "no", negative: "no", mixed: "mixed", inconclusive: "mixed" };

export function parseBench(text: string): BenchQuestion[] {
  const out: BenchQuestion[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      throw new Error(`Line ${i + 1} is not JSON.`);
    }
    const question = String(row.question ?? row.q ?? "").trim();
    const verdict = ALIASES[String(row.verdict ?? row.answer ?? row.label ?? "").trim().toLowerCase()];
    if (!question) throw new Error(`Line ${i + 1} has no "question".`);
    if (!verdict) throw new Error(`Line ${i + 1} needs a "verdict" of yes, no or mixed.`);
    out.push({ question, verdict, ...(Array.isArray(row.queries) ? { queries: (row.queries as unknown[]).map(String) } : {}) });
  }
  if (!out.length) throw new Error("The file has no questions.");
  return out;
}

export interface BenchRow {
  question: string;
  given: Given;
  got: EvidenceAnswer;
  outcome: "agree" | "disagree" | "too few studies";
  /** "3 support, 1 oppose, 0 mixed" */
  counts: string;
  runId: string;
}

export interface BenchReport {
  rows: BenchRow[];
  agree: number;
  disagree: number;
  tooFew: number;
  /** Given verdict (rows) against the tool's answer (columns). */
  confusion: Record<Given, Record<EvidenceAnswer, number>>;
}

export async function benchEvidence(workspace: string, questions: BenchQuestion[], opts: Omit<EvidenceAskOptions, "question" | "queries">): Promise<BenchReport> {
  const rows: BenchRow[] = [];
  const confusion = Object.fromEntries((["yes", "no", "mixed"] as const).map((g) => [g, { yes: 0, no: 0, mixed: 0, "too few studies": 0 }])) as BenchReport["confusion"];
  for (const [i, q] of questions.entries()) {
    opts.say?.(`Question ${i + 1} of ${questions.length}: ${q.question}`);
    const run = await askEvidence(workspace, { ...opts, question: q.question, ...(q.queries ? { queries: q.queries } : {}) });
    const s = summarizeRun(run);
    confusion[q.verdict][s.answer]++;
    rows.push({ question: q.question, given: q.verdict, got: s.answer, outcome: s.answer === "too few studies" ? "too few studies" : s.answer === q.verdict ? "agree" : "disagree", counts: `${s.counts.supports} support, ${s.counts.opposes} oppose, ${s.counts.mixed} mixed`, runId: run.id });
  }
  const n = (o: BenchRow["outcome"]) => rows.filter((r) => r.outcome === o).length;
  return { rows, agree: n("agree"), disagree: n("disagree"), tooFew: n("too few studies"), confusion };
}

export function formatBench(r: BenchReport): string {
  const answered = r.agree + r.disagree;
  const lines = [`Agreement with the given verdict: ${r.agree} of ${answered} answered (${r.tooFew} of ${r.rows.length} questions had too few studies and are not counted either way).`, ""];
  for (const row of r.rows) lines.push(`${row.outcome.padEnd(15)} given ${row.given.padEnd(5)} got ${row.got.padEnd(15)} ${row.counts}  — ${row.question}`);
  return lines.join("\n");
}

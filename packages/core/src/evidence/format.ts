// The answer as plain text, for the command and for other AI assistants. Same content as the screen: the answer
// with its counts, the rule, each paper with its verdict and quote, then the papers left out and why.

import { DESIGN_LABELS, type EvidenceRun, type PaperResult } from "./model.ts";
import { ruleText, summarizeEvidence, type EvidenceSummary } from "./rule.ts";

const who = (p: PaperResult) => `${p.work.authors[0] ?? "Unknown"}${p.work.authors.length > 1 ? " et al." : ""}${p.work.year ? `, ${p.work.year}` : ""}`;

export function paperLine(p: PaperResult): string {
  const size = p.n === null ? "n not stated" : `n = ${p.n}`;
  const design = p.design ? DESIGN_LABELS[p.design] : "design not stated";
  return `${(p.verdict ?? "").toUpperCase().padEnd(12)} ${p.work.title} (${who(p)}) — ${design}, ${size}\n             "${p.quote}"${p.note ? `\n             ${p.note}` : ""}`;
}

export function formatEvidence(run: EvidenceRun, summary: EvidenceSummary = summarizeEvidence(run.papers)): string {
  const withVerdict = run.papers.filter((p) => p.status === "kept");
  const retracted = run.papers.filter((p) => p.status === "retracted");
  const dropped = run.papers.filter((p) => p.status === "dropped");
  const c = summary.counts;
  const lines = [
    `Question: ${run.question}`,
    `Searches: ${run.queries.map((q) => `"${q}"`).join(", ")}`,
    run.coverage,
    "",
    summary.sentence,
    `Counts: ${c.supports} support · ${c.opposes} oppose · ${c.mixed} mixed · ${c.noFinding} no finding · ${c.notRelevant} not relevant · ${c.dropped} dropped · ${c.retracted} retracted (of ${c.papers} papers)`,
    ...(summary.shares ? [`Weighted share of the ${summary.counted} papers with a direction: ${Math.round(summary.shares.supports * 100)}% support, ${Math.round(summary.shares.opposes * 100)}% oppose, ${Math.round(summary.shares.mixed * 100)}% mixed. This never stands alone: read it with the counts and the papers below.`] : []),
    "",
    "The rule:",
    ...ruleText({ minStudies: summary.minStudies }).map((r) => `  - ${r}`),
    "",
    `Papers with a verdict (${withVerdict.length}):`,
    ...withVerdict.map(paperLine),
  ];
  if (retracted.length) lines.push("", `Retracted, left out of the summary (${retracted.length}):`, ...retracted.map((p) => `  ${p.work.title} (${who(p)}) — ${p.note}`));
  if (dropped.length) lines.push("", `Left out, and why (${dropped.length}):`, ...dropped.map((p) => `  ${p.work.title} (${who(p)}) — ${p.note}`));
  if (run.notes.length) lines.push("", ...run.notes.map((n) => `Note: ${n}`));
  lines.push("", `Read by ${run.model} at temperature 0. Run ${run.id}; model runs are in library/runs.jsonl.`);
  return lines.join("\n");
}

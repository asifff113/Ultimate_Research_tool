// Ask your library: runs the 30 questions of the corpus through `urt ask` with the local model, one at a time.
// Writes results/ask/<id>.txt (what the command printed), results/ask/<id>.md (its report, with the run log id),
// and results/ask/summary.csv (time, citations kept, sentences left out and why, "not in your library").
// Usage: node benchmarks/research/trial-wave2/scripts/run-ask.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { csv, ensureDir, loadQuestions, MODEL, RESULTS, urt, urtArgs } from "./common.ts";

const NO_ANSWER = "Your library does not answer this.";
const out = ensureDir(join(RESULTS, "ask"));
const rows: (string | number | boolean)[][] = [["id", "type", "expected_papers", "seconds", "exit", "answered", "says_not_in_library", "citations", "left_out", "left_out_reasons", "run_id"]];

for (const q of loadQuestions()) {
  const r = urt(urtArgs("ask", q.question, "--provider", "ollama", "--model", MODEL, "--out", join(out, `${q.id}.md`)));
  writeFileSync(join(out, `${q.id}.txt`), `${q.question}\n\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`, "utf8");
  const lines = r.stdout.split("\n");
  const says = lines.some((l) => l.trim() === NO_ANSWER);
  const citations = lines.filter((l) => /^\s+\[\d+\] /.test(l)).length;
  const leftIdx = lines.findIndex((l) => /^Left out \(\d+\)/.test(l));
  const leftOut = leftIdx >= 0 ? Number(lines[leftIdx]!.match(/\((\d+)\)/)![1]) : 0;
  const reasons = leftIdx >= 0 ? lines.slice(leftIdx + 1).filter((l) => /^    \S/.test(l)).map((l) => l.trim()).join(" | ") : "";
  const run = r.stdout.match(/Run (run-[\w-]+)\./)?.[1] ?? "";
  rows.push([q.id, q.type, q.papers.join("+") || "none", r.seconds.toFixed(1), r.status, !says && r.status === 0, says, citations, leftOut, reasons, run]);
  console.log(`${q.id} ${r.seconds.toFixed(0)}s exit ${r.status} citations ${citations} left out ${leftOut}${says ? " (not in your library)" : ""}`);
}
writeFileSync(join(out, "summary.csv"), csv(rows), "utf8");
console.log(`wrote ${join(out, "summary.csv")}`);

// Extraction matrix: all 12 papers, the ten preset columns, the local model; then the scoring against the corpus gold.
// Output in results/matrix/: run.txt (the run's messages), matrix.csv and matrix.md (the export), gold-for-trial.csv
// (the corpus gold renamed to the preset column names, see the README), score.txt (`urt matrix score`).
// Usage: node benchmarks/research/trial-wave2/scripts/run-matrix.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CORPUS, csv, ensureDir, MODEL, readHeader, RESULTS, urt, urtArgs } from "./common.ts";
import { parseCsv } from "./parse-csv.ts";

const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const COLUMNS = "design,population,n,intervention,comparator,outcome,effect,follow-up,funding,limitations";
// Gold column (corpus file) -> preset column name (the matrix matches gold columns by name).
const GOLD_TO_PRESET: Record<string, string> = {
  design: "Study design", population: "Population", n: "Sample size", intervention: "Intervention", comparator: "Comparator",
  outcome: "Main outcome", effect: "Effect size with CI", follow_up: "Follow-up", funding: "Funding",
};
const out = ensureDir(join(RESULTS, "matrix"));

const made = urt(urtArgs("matrix", "new", "--title", "Wave 2 trial", "--all", "--columns", COLUMNS));
const id = strip(made.stdout).match(/Created (\S+):/)?.[1];
if (!id) throw new Error(`matrix new failed: ${made.stdout}${made.stderr}`);
console.log(strip(made.stdout).trim());

const run = urt(urtArgs("matrix", "run", id, "--provider", "ollama", "--model", MODEL));
writeFileSync(join(out, "run.txt"), `${run.stdout}\n--- stderr ---\n${run.stderr}`, "utf8");
console.log(`run: exit ${run.status}, ${run.seconds.toFixed(0)}s`);
console.log(strip(run.stdout).trim().split("\n").slice(-2).join("\n"));

writeFileSync(join(out, "matrix.csv"), urt(urtArgs("matrix", "export", id)).stdout, "utf8");
writeFileSync(join(out, "matrix.md"), urt(urtArgs("matrix", "export", id, "--format", "md")).stdout, "utf8");
writeFileSync(join(out, "show.txt"), strip(urt(urtArgs("matrix", "show", id)).stdout), "utf8");

// The gold keeps the work by title (the library's title is the YAML title), and only the columns that have a preset.
const gold = parseCsv(readFileSync(join(CORPUS, "gold-matrix.csv"), "utf8"));
const [head, ...body] = gold;
const titles = new Map<string, string>();
for (let n = 1; n <= 12; n++) {
  const k = `paper-${String(n).padStart(2, "0")}`;
  titles.set(k, readHeader(readFileSync(join(CORPUS, `${k}.md`), "utf8")).title!);
}
const keep = Object.keys(GOLD_TO_PRESET);
const goldRows = [["work", ...keep.map((k) => GOLD_TO_PRESET[k]!)]];
for (const r of body) {
  const paper = r[head!.indexOf("paper")]!;
  goldRows.push([titles.get(paper)!, ...keep.map((k) => r[head!.indexOf(k)] ?? "")]);
}
const goldPath = join(out, "gold-for-trial.csv");
writeFileSync(goldPath, csv(goldRows), "utf8");

const score = urt(urtArgs("matrix", "score", id, goldPath));
writeFileSync(join(out, "score.txt"), strip(score.stdout) + (score.stderr ? `\n--- stderr ---\n${score.stderr}` : ""), "utf8");
console.log(`score: exit ${score.status}`);

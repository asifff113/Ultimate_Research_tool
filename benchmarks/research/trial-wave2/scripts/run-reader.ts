// Paper reader: explain three passages at three levels, and compare three pairs of papers, with the local model.
// Passages are found by text, so the trial can be repeated on another copy of the corpus.
// Output in results/reader/: one Markdown file per explanation or comparison, plus the command output in .txt.
// Usage: node benchmarks/research/trial-wave2/scripts/run-reader.ts
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { openDocument } from "../../../../packages/core/src/index.ts";
import { CORPUS, ensureDir, MODEL, RESULTS, urt, urtArgs } from "./common.ts";

const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");
const out = ensureDir(join(RESULTS, "reader"));
const log = (name: string, r: { stdout: string; stderr: string; status: number; seconds: number }) => {
  writeFileSync(join(out, `${name}.txt`), `${strip(r.stdout)}\n--- stderr ---\n${r.stderr}`, "utf8");
  console.log(`${name}: exit ${r.status}, ${r.seconds.toFixed(0)}s`);
};

// The passages to explain: a number in the text (paper-01), a result that is only in a table (paper-05), and an equation (paper-12).
const picks: { paper: string; label: string; find: (p: { section: string; text: string }) => boolean }[] = [
  { paper: "paper-01.md", label: "number", find: (p) => /4\.2 points/.test(p.text) },
  { paper: "paper-05.md", label: "table-only", find: (p) => /results/i.test(p.section) && /table/i.test(p.text) },
  { paper: "paper-12.md", label: "equation", find: (p) => p.text.includes("=") },
];
for (const pick of picks) {
  const file = join(CORPUS, pick.paper);
  const doc = await openDocument(file);
  const passage = doc.passages.find(pick.find);
  if (!passage) throw new Error(`No passage found in ${pick.paper} for ${pick.label}`);
  console.log(`${pick.paper} ${pick.label}: ${passage.id} (${passage.section})`);
  for (const level of ["plain", "student", "expert"]) {
    const name = `explain-${pick.label}-${level}`;
    log(name, urt(urtArgs("read", file, "--explain", passage.id, "--level", level, "--provider", "ollama", "--model", MODEL, "--out", join(out, `${name}.md`))));
  }
}

const pairs: [string, string][] = [["paper-01.md", "paper-02.md"], ["paper-04.md", "paper-06.md"], ["paper-08.md", "paper-09.md"]];
for (const [a, b] of pairs) {
  const name = `compare-${a.slice(0, 8)}-${b.slice(0, 8)}`;
  log(name, urt(urtArgs("read", "--compare", join(CORPUS, a), join(CORPUS, b), "--provider", "ollama", "--model", MODEL, "--out", join(out, `${name}.md`), "--csv", join(out, `${name}.csv`))));
}

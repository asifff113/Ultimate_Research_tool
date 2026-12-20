// Independent check of the ask answers: every quote shown under a citation must appear word for word (after
// folding quotes, dashes and spaces) in the paper the citation names. Reads results/ask/q*.txt; runs no model.
// Usage (repository root): node benchmarks/research/trial-wave2/scripts/check-quotes.ts
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CORPUS, ensureDir, RESULTS, readHeader, csv } from "./common.ts";

const fold = (s: string) => s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/\s+/g, " ").toLowerCase();
const papers = readdirSync(CORPUS).filter((f) => /^paper-\d+\.md$/.test(f)).map((f) => {
  const text = readFileSync(join(CORPUS, f), "utf8");
  return { file: f, title: readHeader(text).title!, body: fold(text.replace(/^---[\s\S]*?---/, "")) };
});
const dir = join(RESULTS, "ask");
const rows: (string | number)[][] = [["id", "citations", "quotes", "quotes_verbatim_in_cited_paper", "quotes_verbatim_in_some_paper", "problems"]];
for (const f of readdirSync(dir).filter((x) => /^q\d+\.txt$/.test(x)).sort()) {
  const lines = readFileSync(join(dir, f), "utf8").split("\n");
  let cited = "";
  let citations = 0, quotes = 0, inCited = 0, inAny = 0;
  const problems: string[] = [];
  for (const line of lines) {
    const cite = line.match(/^\s+\[\d+\] (.+?) \(\d{4}\)$/);
    if (cite) { cited = cite[1]!; citations++; continue; }
    const q = line.match(/^      "(.*)"$/);
    if (!q) continue;
    quotes++;
    const needle = fold(q[1]!);
    const paper = papers.find((p) => p.title === cited);
    const ok = !!paper && paper.body.includes(needle);
    const any = papers.some((p) => p.body.includes(needle));
    if (ok) inCited++;
    if (any) inAny++;
    if (!ok) problems.push(`${any ? "in another paper" : "not in corpus"}: "${q[1]!.slice(0, 70)}"`);
  }
  rows.push([f.replace(".txt", ""), citations, quotes, inCited, inAny, problems.join(" | ")]);
}
ensureDir(dir);
import("node:fs").then(({ writeFileSync }) => writeFileSync(join(dir, "quote-check.csv"), csv(rows), "utf8"));
console.log(csv(rows));

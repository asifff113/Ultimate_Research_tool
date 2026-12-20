// Library search on ten questions, with the library's full-text index (BM25). The embedding half (`embeddinggemma`)
// is not run: the model was not installed on the trial machine when this was written (see the README).
// For each question: the expected paper(s), the works of the first five hits, and whether the right paper came first.
// Output: results/search/search.csv. Usage: node benchmarks/research/trial-wave2/scripts/run-search.ts
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { openLibrary } from "../../../../packages/core/src/index.ts";
import { csv, ensureDir, loadQuestions, RESULTS, WORKSPACE } from "./common.ts";

const IDS = ["q02", "q05", "q06", "q08", "q09", "q11", "q12", "q15", "q18", "q21"];
const out = ensureDir(join(RESULTS, "search"));
const lib = openLibrary(resolve(WORKSPACE));
const rows: (string | number | boolean)[][] = [["id", "question", "expected", "first_work", "first_hit_is_expected", "top5_works"]];
try {
  const questions = loadQuestions().filter((q) => IDS.includes(q.id));
  for (const q of questions) {
    const hits = lib.search(q.question, { limit: 8 });
    const works: string[] = [];
    for (const h of hits) {
      const label = h.fileName.match(/paper-\d+/)?.[0] ?? h.title.slice(0, 40);
      if (!works.includes(label)) works.push(label);
    }
    const expected = q.papers;
    const first = works[0] ?? "";
    rows.push([q.id, q.question, expected.join("+"), first, expected.includes(first), works.slice(0, 5).join(" > ")]);
    console.log(`${q.id} first ${first || "(none)"} expected ${expected.join("+")} -> ${expected.includes(first) ? "yes" : "no"}`);
  }
} finally {
  lib.close();
}
writeFileSync(join(out, "search.csv"), csv(rows), "utf8");

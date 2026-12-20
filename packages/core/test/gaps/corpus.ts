// T17's fictional corpus as a matrix: the gold values with their quotes are the cells, so the counts can be
// checked by hand against the table in the corpus README. Nothing here is real.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeColumns, parseCsvRows, type ExtractedCell, type Matrix, type WorkInfos } from "../../src/index.ts";

export const CORPUS = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "corpus");
const GOLD_COLUMNS = ["design", "population", "n", "intervention", "comparator", "outcome", "effect", "ci", "p", "follow_up", "funding"];

export const paperText = (n: number) => readFileSync(join(CORPUS, `paper-${String(n).padStart(2, "0")}.md`), "utf8");

/** The first paragraph under "## Limitations" of a paper, word for word. */
export const limitationsOf = (n: number): string => /\n## Limitations\n+([^\n]+)/.exec(paperText(n))![1]!;

const cell = (value: string, quote: string, status: ExtractedCell["status"] = "extracted"): ExtractedCell => ({
  value, quote, passage: "P1", section: "", page: 0, fileId: null, fileName: "", fromAbstract: false, source: "", license: "", status, reason: "", detail: "", flags: [], rejected: null, runId: "", time: "", history: [],
});

export interface Corpus {
  matrix: Matrix;
  works: WorkInfos;
}

/** The twelve papers as work ids 1 to 12, with the gold values as extracted cells and a limitations column quoted from each paper. */
export function corpusMatrix(): Corpus {
  const rows = parseCsvRows(readFileSync(join(CORPUS, "gold-matrix.csv"), "utf8"));
  const head = rows[0]!;
  const at = (name: string) => head.indexOf(name);
  const columns = normalizeColumns([...GOLD_COLUMNS.map((c) => ({ name: c, instruction: c })), { name: "Limitations stated by the authors", instruction: "limitations" }]);
  const matrix: Matrix = { version: 1, id: "corpus", title: "Sleep and exams", created: "", updated: "", columns, works: [], rows: {}, model: "" };
  const works: WorkInfos = {};
  rows.slice(1).forEach((r, i) => {
    const id = i + 1;
    matrix.works.push(id);
    const row: Record<string, ExtractedCell> = {};
    for (const c of GOLD_COLUMNS) {
      const v = r[at(c)]!;
      const q = r[at(`${c}_quote`)]!;
      row[c.replace("_", "-")] = v === "not found" ? cell("", "", "not found") : cell(v, q);
    }
    const lim = limitationsOf(id);
    row["limitations-stated-by-the-authors"] = cell(lim, lim);
    matrix.rows[String(id)] = row;
    const text = paperText(id);
    works[id] = { id, title: /^title: "(.*)"$/m.exec(text)![1]!, authors: [], year: /^year: (\d+)$/m.exec(text)![1]! };
  });
  return { matrix, works };
}

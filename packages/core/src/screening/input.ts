// Where the records of a project come from: works in the library (by collection or tag), a CSV file with the
// columns title and abstract (and optionally year, authors, doi), or an RIS file.

import { parseCsv } from "../tables.ts";
import type { Library } from "../library/index.ts";
import { parseRis } from "../library/parse.ts";
import type { ScreenRecord } from "./model.ts";

export type NewRecord = Omit<ScreenRecord, "id">;

export interface Loaded {
  records: NewRecord[];
  /** Rows or entries without a title. */
  skipped: number;
}

export function recordsFromLibrary(lib: Library, filter: { collection?: string; tag?: string; workIds?: number[] }): Loaded {
  const works = lib.listWorks({ ...(filter.collection ? { collection: filter.collection } : {}), ...(filter.tag ? { tag: filter.tag } : {}), ...(filter.workIds ? { ids: filter.workIds } : {}), sort: "title", order: "asc" });
  return { records: works.map((w) => ({ title: w.title, abstract: w.abstract, authors: w.authors, year: w.year, doi: w.doi, workId: w.id })), skipped: 0 };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const ALIASES: Record<string, string> = { title: "title", articletitle: "title", abstract: "abstract", summary: "abstract", year: "year", publicationyear: "year", authors: "authors", author: "authors", doi: "doi", label: "label" };

/** The rows of a CSV file as records, with the label column (1/0, include/exclude, yes/no) when it has one. */
export function parseLabelledCsv(text: string): { records: (NewRecord & { label: boolean | null })[]; skipped: number } {
  const [head, ...rows] = parseCsv(text);
  if (!head) throw new Error("The file is empty.");
  const col = new Map<string, number>();
  head.forEach((h, i) => {
    const key = ALIASES[norm(h)];
    if (key && !col.has(key)) col.set(key, i);
  });
  if (!col.has("title")) throw new Error('The file needs a column called "title" (and usually "abstract").');
  const at = (row: string[], key: string) => (col.has(key) ? (row[col.get(key)!] ?? "").trim() : "");
  let skipped = 0;
  const records = rows.flatMap((row) => {
    const title = at(row, "title");
    if (!title) {
      skipped++;
      return [];
    }
    const raw = at(row, "label").toLowerCase();
    const label = !raw ? null : ["1", "true", "yes", "y", "include", "included", "relevant"].includes(raw) ? true : ["0", "false", "no", "n", "exclude", "excluded", "irrelevant"].includes(raw) ? false : null;
    return [{ title, abstract: at(row, "abstract"), authors: at(row, "authors") ? at(row, "authors").split(/\s*;\s*/) : [], year: at(row, "year"), doi: at(row, "doi"), label }];
  });
  return { records, skipped };
}

export function recordsFromCsv(text: string): Loaded {
  const { records, skipped } = parseLabelledCsv(text);
  return { records: records.map(({ label: _label, ...r }) => r), skipped };
}

export function recordsFromRis(text: string): Loaded {
  let skipped = 0;
  const records = parseRis(text).flatMap((r) => {
    if (!r.work.title?.trim()) {
      skipped++;
      return [];
    }
    return [{ title: r.work.title.trim(), abstract: r.work.abstract ?? "", authors: r.work.authors ?? [], year: String(r.work.year ?? ""), doi: r.work.doi ?? "" }];
  });
  return { records, skipped };
}

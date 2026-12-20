// The matrix as a CSV (for a spreadsheet) or Markdown (for a document). Every value comes with its quote.

import { csvCell } from "../library/export.ts";
import type { Library } from "../library/index.ts";
import { cellOf, FLAG_TABLE, type ExtractedCell, type Matrix } from "./model.ts";

/** What a reader should know about a cell besides its value: its status, where it is from, and what to check. */
export function cellNote(c: ExtractedCell | undefined): string {
  if (!c) return "not extracted yet";
  const where = c.passage ? [c.section, c.page ? `page ${c.page}` : "", c.fromAbstract ? "abstract" : c.passage].filter(Boolean).join(", ") : "";
  const parts: string[] = [c.status === "dropped" ? `dropped: ${c.detail}` : c.status === "not found" ? "not found" : c.status];
  if (where) parts.push(where);
  parts.push(...c.flags);
  return parts.join("; ");
}

/** The text of a cell where the value is empty: "not found" or "not found (dropped: why)". */
export function matrixCellText(c: ExtractedCell | undefined): string {
  if (!c) return "";
  if (c.status === "dropped") return `not found (dropped: ${c.detail})`;
  if (c.status === "not found") return "not found";
  return c.value;
}

const authorsOf = (a: string[]) => (a.length > 2 ? `${a[0]} et al.` : a.join(" and "));

/** One row per work: id, title, year, DOI, then for each column its value, its quote and a check column. */
export function matrixCsv(lib: Library, m: Matrix): string {
  const head = ["work_id", "title", "year", "doi", ...m.columns.flatMap((c) => [c.name, `${c.name} (quote)`, `${c.name} (check)`])];
  const rows = m.works.map((id) => {
    const w = lib.getWork(id);
    const cells = m.columns.flatMap((c) => {
      const cell = cellOf(m, id, c.id);
      return [matrixCellText(cell), cell?.quote ?? "", cellNote(cell)];
    });
    return [id, w?.title ?? "(removed work)", w?.year ?? "", w?.doi ?? "", ...cells];
  });
  return `${[head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

const pipe = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

/** A table of values, then every quote with its place, so the table can be checked line by line. */
export function matrixMarkdown(lib: Library, m: Matrix): string {
  const out = [`# ${m.title}`, "", `| Work | ${m.columns.map((c) => pipe(c.name)).join(" | ")} |`, `|---|${m.columns.map(() => "---").join("|")}|`];
  for (const id of m.works) {
    const w = lib.getWork(id);
    const label = w ? `${authorsOf(w.authors) || w.title}${w.year ? ` (${w.year})` : ""}` : `work ${id}`;
    out.push(`| ${pipe(label)} | ${m.columns.map((c) => pipe(markCell(cellOf(m, id, c.id)))).join(" | ")} |`);
  }
  out.push("", "Cells marked [check] have a flag listed with their quote. (checked) and (edited) were set by you.", "", "## Quotes", "");
  for (const id of m.works) {
    const w = lib.getWork(id);
    out.push(`### ${w?.title ?? `Work ${id}`}`, "");
    for (const c of m.columns) {
      const cell = cellOf(m, id, c.id);
      out.push(`- **${c.name}:** ${matrixCellText(cell) || "(empty)"}${cell?.quote ? `\n  > "${cell.quote}"` : ""}\n  _${cellNote(cell)}_`);
    }
    out.push("");
  }
  return `${out.join("\n")}\n`;
}

function markCell(c: ExtractedCell | undefined): string {
  if (!c) return "";
  const base = matrixCellText(c);
  const tags = [...c.flags.map((flag) => flag === FLAG_TABLE ? "[check]" : `[${flag}]`), c.status === "checked by you" ? "(checked)" : c.status === "edited by you" ? "(edited)" : ""].filter(Boolean);
  return [base, ...tags].join(" ");
}

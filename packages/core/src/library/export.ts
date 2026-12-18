// Writing the library out: BibTeX and RIS for reference managers and LaTeX, CSV for spreadsheets.
// The same filter that lists works picks what is exported.

import type { Library, WorkFilter } from "./index.ts";
import type { LibraryWork } from "./model.ts";

export interface ExportItem {
  work: LibraryWork;
  tags: string[];
  /** Collection paths. */
  collections: string[];
  files: number;
  notes: number;
}

export function exportItems(lib: Library, filter: WorkFilter = {}): ExportItem[] {
  return lib.listWorks({ sort: "added", order: "asc", ...filter }).map((work) => ({
    work,
    tags: lib.tagsOf(work.id),
    collections: lib.collectionsOf(work.id).map((c) => c.path),
    files: lib.listFiles(work.id).length,
    notes: lib.listNotes(work.id).length,
  }));
}

// ---------- BibTeX ----------

/** Braces and backslashes would break the entry; the characters BibTeX treats as markup are escaped. */
const bibValue = (s: string) => s.replace(/[{}\\]/g, "").replace(/([&%#_$])/g, "\\$1").replace(/\s+/g, " ").trim();

const familyFirst = (name: string) => {
  if (name.includes(",")) return name;
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name;
  // "van der Berg": particles stay with the family name
  let i = parts.length - 1;
  while (i > 1 && /^(?:van|von|der|den|de|del|della|di|da|la|le|du|dos|das|bin|al|ter|ten)$/i.test(parts[i - 1]!)) i--;
  return `${parts.slice(i).join(" ")}, ${parts.slice(0, i).join(" ")}`;
};

const BIB_OUT: Record<string, { entry: string; venue: string }> = {
  article: { entry: "article", venue: "journal" },
  preprint: { entry: "misc", venue: "howpublished" },
  "proceedings-article": { entry: "inproceedings", venue: "booktitle" },
  book: { entry: "book", venue: "publisher" },
  "book-chapter": { entry: "incollection", venue: "booktitle" },
  dissertation: { entry: "phdthesis", venue: "school" },
  report: { entry: "techreport", venue: "institution" },
  dataset: { entry: "misc", venue: "howpublished" },
  other: { entry: "misc", venue: "howpublished" },
};

export function bibtexEntry(item: Pick<ExportItem, "work" | "tags">): string {
  const w = item.work;
  const kind = BIB_OUT[w.type] ?? (w.venue ? BIB_OUT.article! : BIB_OUT.other!);
  const preprint = kind.entry === "misc" && !!w.arxiv && !w.venue;
  const fields: [string, string][] = [
    ["author", w.authors.map((a) => bibValue(familyFirst(a))).join(" and ")],
    ["title", bibValue(w.title)],
    ["year", w.year],
    [preprint ? "howpublished" : kind.venue, preprint ? `arXiv preprint arXiv:${w.arxiv}` : bibValue(w.venue)],
    ["volume", bibValue(w.extra.volume ?? "")],
    ["number", bibValue(w.extra.issue ?? "")],
    ["pages", bibValue((w.extra.pages ?? "").replace(/[-–—]+/g, "--"))],
    ["publisher", kind.venue === "publisher" ? "" : bibValue(w.extra.publisher ?? "")],
    ["isbn", bibValue(w.extra.isbn ?? "")],
    ["issn", bibValue(w.extra.issn ?? "")],
    ["eprint", w.arxiv],
    ["archiveprefix", w.arxiv ? "arXiv" : ""],
    ["pmid", w.pmid],
    ["doi", w.doi],
    ["url", w.doi ? "" : w.url],
    ["abstract", bibValue(w.abstract)],
    ["keywords", bibValue(item.tags.join(", "))],
  ];
  return `@${kind.entry}{${w.citekey || "work" + w.id},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

export function exportBibtex(lib: Library, filter: WorkFilter = {}): string {
  const entries = exportItems(lib, filter).map(bibtexEntry);
  return entries.length ? `${entries.join("\n\n")}\n` : "";
}

// ---------- RIS ----------

const RIS_OUT: Record<string, string> = { article: "JOUR", preprint: "UNPB", "proceedings-article": "CPAPER", book: "BOOK", "book-chapter": "CHAP", dissertation: "THES", report: "RPRT", dataset: "DATA", other: "GEN" };

const risLine = (tag: string, value: string) => (value ? `${tag}  - ${value.replace(/\s*[\r\n]+\s*/g, " ")}` : "");

export function risEntry(item: Pick<ExportItem, "work" | "tags">): string {
  const w = item.work;
  const [first, last] = (w.extra.pages ?? "").split(/\s*[-–—]+\s*/);
  const lines = [
    risLine("TY", RIS_OUT[w.type] ?? (w.venue ? "JOUR" : "GEN")),
    risLine("ID", w.citekey),
    risLine("TI", w.title),
    ...w.authors.map((a) => risLine("AU", familyFirst(a))),
    risLine("PY", w.year),
    risLine(w.type === "proceedings-article" || w.type === "book-chapter" ? "T2" : "JO", w.venue),
    risLine("VL", w.extra.volume ?? ""),
    risLine("IS", w.extra.issue ?? ""),
    risLine("SP", first ?? ""),
    risLine("EP", last ?? ""),
    risLine("PB", w.extra.publisher ?? ""),
    risLine("SN", w.extra.issn ?? w.extra.isbn ?? ""),
    risLine("DO", w.doi),
    risLine("UR", w.url || (w.arxiv ? `https://arxiv.org/abs/${w.arxiv}` : "")),
    risLine("AN", w.pmid),
    risLine("AB", w.abstract),
    ...item.tags.map((t) => risLine("KW", t)),
    "ER  - ",
  ];
  return lines.filter(Boolean).join("\r\n");
}

export function exportRis(lib: Library, filter: WorkFilter = {}): string {
  const entries = exportItems(lib, filter).map(risEntry);
  return entries.length ? `${entries.join("\r\n\r\n")}\r\n` : "";
}

// ---------- CSV ----------

export const CSV_COLUMNS = ["id", "citekey", "title", "authors", "year", "venue", "type", "doi", "arxiv", "pmid", "url", "abstract", "tags", "collections", "retracted", "citations", "files", "notes"] as const;

/** One cell. Cells that a spreadsheet would run as a formula get a leading apostrophe. */
export function csvCell(value: string | number | boolean): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvRow(item: ExportItem): string {
  const w = item.work;
  const cells: Record<(typeof CSV_COLUMNS)[number], string | number | boolean> = {
    id: w.id,
    citekey: w.citekey,
    title: w.title,
    authors: w.authors.join("; "),
    year: w.year,
    venue: w.venue,
    type: w.type,
    doi: w.doi,
    arxiv: w.arxiv,
    pmid: w.pmid,
    url: w.url,
    abstract: w.abstract,
    tags: item.tags.join("; "),
    collections: item.collections.join("; "),
    retracted: w.retracted ? "yes" : "",
    citations: w.citations < 0 ? "" : w.citations,
    files: item.files,
    notes: item.notes,
  };
  return CSV_COLUMNS.map((c) => csvCell(cells[c])).join(",");
}

export function exportCsv(lib: Library, filter: WorkFilter = {}): string {
  return `${[CSV_COLUMNS.join(","), ...exportItems(lib, filter).map(csvRow)].join("\r\n")}\r\n`;
}

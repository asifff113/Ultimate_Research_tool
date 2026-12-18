// Reading the files other reference managers write: BibTeX, RIS and CSL-JSON. These functions only parse;
// nothing is stored here. A record is a work plus what travels with it: tags, notes and file paths.

import { parseBib } from "../bib.ts";
import { type WorkInput, displayName, idsFromText } from "./model.ts";

export interface FileRef {
  /** As written in the export: absolute, relative to the export, or a file:// URL. */
  path: string;
  mime?: string;
}

export interface ParsedRecord {
  work: WorkInput;
  tags: string[];
  notes: string[];
  files: FileRef[];
  /** Why the record cannot be used (no title), when it cannot. */
  problem?: string;
}

// ---------- LaTeX in BibTeX values ----------

const COMBINING: Record<string, string> = { '"': "\u0308", "'": "\u0301", "`": "\u0300", "^": "\u0302", "~": "\u0303", "=": "\u0304", ".": "\u0307", v: "\u030C", u: "\u0306", H: "\u030B", c: "\u0327", k: "\u0328", r: "\u030A" };
const LETTERS: Record<string, string> = { ss: "ß", o: "ø", O: "Ø", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", l: "ł", L: "Ł", i: "i", j: "j" };

/** Accent and symbol macros as the characters they stand for: {\"o} → ö, \& → &. */
export function unLatex(s: string): string {
  return s
    .replace(/\\(["'`^~=.])(?:\s*\{\s*\\?([A-Za-z])\s*\}|\s*\\?([A-Za-z]))/g, (_m, a: string, c1?: string, c2?: string) => (c1 ?? c2)! + COMBINING[a]!)
    .replace(/\\([vuHckr])\s*\{([A-Za-z])\}|\\([vuHckr])\s+([A-Za-z])/g, (_m, a1?: string, c1?: string, a2?: string, c2?: string) => (c1 ?? c2)! + COMBINING[(a1 ?? a2)!]!)
    .replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)(?![A-Za-z])\s?/g, (_m, name: string) => LETTERS[name]!)
    .replace(/\\(?:emph|textit|textbf|textsc|textrm|texttt|mathrm|mathit|url)\s*\{/g, "{")
    .replace(/\\([&%_#$])/g, "$1")
    .normalize("NFC");
}

// ---------- BibTeX ----------

const BIB_TYPES: Record<string, string> = { article: "article", inproceedings: "proceedings-article", conference: "proceedings-article", proceedings: "proceedings-article", book: "book", inbook: "book-chapter", incollection: "book-chapter", phdthesis: "dissertation", mastersthesis: "dissertation", techreport: "report", report: "report", unpublished: "preprint", online: "other", misc: "other" };

/** A BibTeX "file" field: "Full Text:C\:\\papers\\a.pdf:application/pdf;Snapshot:…", or plain "a.pdf". */
export function bibFileRefs(value: string): FileRef[] {
  const out: FileRef[] = [];
  for (const entry of value.split(/(?<!\\);/)) {
    const parts = entry.split(/(?<!\\):/).map((p) => p.replace(/\\([:;\\])/g, "$1").trim());
    let mime: string | undefined;
    const last = parts[parts.length - 1] ?? "";
    if (parts.length > 1 && /^(?:application\/[\w.+-]+|text\/[\w.+-]+|pdf|html?|xml|txt)$/i.test(last)) mime = parts.pop();
    // What is left is "description:path" (Zotero, JabRef) or ":path" (Mendeley) or just a path; a Windows
    // drive letter ("C:/…") belongs to the path.
    if (parts.length > 1 && !/^[A-Za-z]$/.test(parts[0]!) && !/[\\/]|\.\w{2,4}$/.test(parts[0]!)) parts.shift();
    const path = parts.join(":").trim();
    if (path) out.push({ path, ...(mime ? { mime } : {}) });
  }
  return out;
}

const splitKeywords = (s: string) => s.split(/\s*[;,]\s*/).map((k) => k.trim()).filter(Boolean);

export function parseBibtex(text: string): ParsedRecord[] {
  return parseBib(unLatex(text)).map((e) => {
    const f = e.fields;
    // "arXiv preprint arXiv:2101.00001" says where the preprint is, not where it was published
    const venue = (f.journal ?? f.journaltitle ?? f.booktitle ?? f.howpublished ?? f.school ?? f.institution ?? f.publisher ?? "").replace(/^arxiv preprint\b.*$/i, "");
    const ids = idsFromText(`${f.url ?? ""} ${f.doi ?? ""} ${f.note ?? ""}`);
    const arxivPrefix = /arxiv/i.test(`${f.archiveprefix ?? ""} ${f.eprinttype ?? ""}`);
    const authors = (f.author ?? f.editor ?? "").split(/\s+and\s+/).map(displayName).filter(Boolean);
    const type = (e.type === "misc" || e.type === "unpublished") && (f.eprint && arxivPrefix) ? "preprint" : (BIB_TYPES[e.type] ?? "other");
    const extra: Record<string, string> = {};
    for (const k of ["volume", "number", "pages", "publisher", "isbn", "issn", "language", "edition", "series", "editor"] as const) if (f[k]) extra[k === "number" ? "issue" : k] = f[k]!;
    if (f.keywords) extra.keywords = f.keywords;
    const work: WorkInput = {
      title: e.title,
      authors,
      year: f.year ?? f.date ?? "",
      venue,
      doi: f.doi ?? ids.doi,
      arxiv: (arxivPrefix ? f.eprint : undefined) ?? ids.arxiv,
      pmid: f.pmid ?? ids.pmid,
      pmcid: f.pmcid ?? ids.pmcid,
      url: f.url,
      abstract: f.abstract,
      type,
      citekey: e.key,
      extra,
      license: f.license ?? f.rights ?? f.copyright,
    };
    return { work, tags: f.keywords ? splitKeywords(f.keywords) : [], notes: [], files: f.file ? bibFileRefs(f.file) : [], ...(e.title ? {} : { problem: `${e.key}: no title` }) };
  });
}

// ---------- RIS ----------

const RIS_TYPES: Record<string, string> = { JOUR: "article", JFULL: "article", MGZN: "article", NEWS: "article", CONF: "proceedings-article", CPAPER: "proceedings-article", BOOK: "book", EBOOK: "book", CHAP: "book-chapter", ECHAP: "book-chapter", THES: "dissertation", RPRT: "report", DATA: "dataset", UNPB: "preprint", GEN: "other", ELEC: "other", INPR: "preprint" };

export function parseRis(text: string): ParsedRecord[] {
  const records: Record<string, string[]>[] = [];
  let cur: Record<string, string[]> | null = null;
  let lastTag = "";
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/.exec(line);
    if (m) {
      const [, tag, value] = m as unknown as [string, string, string];
      if (tag === "TY") {
        cur = {};
        records.push(cur);
      } else if (tag === "ER") {
        cur = null;
        lastTag = "";
        continue;
      }
      if (!cur) continue;
      (cur[tag] ??= []).push(value.trim());
      lastTag = tag;
    } else if (cur && lastTag && line.trim()) {
      // A value continued on the next line (long abstracts)
      const list = cur[lastTag]!;
      list[list.length - 1] = `${list[list.length - 1]} ${line.trim()}`;
    }
  }
  return records.map((r) => {
    const one = (...tags: string[]) => tags.map((t) => r[t]?.[0]).find((v) => v) ?? "";
    const many = (...tags: string[]) => tags.flatMap((t) => r[t] ?? []);
    const type = RIS_TYPES[one("TY")] ?? "other";
    const urls = many("UR", "L2");
    const ids = idsFromText(`${urls.join(" ")} ${one("DO")} ${many("N1", "M3", "AN", "C2").join(" ")}`);
    const pages = [one("SP"), one("EP")].filter(Boolean).join("-");
    const extra: Record<string, string> = {};
    if (one("VL")) extra.volume = one("VL");
    if (one("IS")) extra.issue = one("IS");
    if (pages) extra.pages = pages;
    if (one("PB")) extra.publisher = one("PB");
    if (one("SN")) extra[type === "book" ? "isbn" : "issn"] = one("SN");
    if (one("LA")) extra.language = one("LA");
    const keywords = many("KW");
    if (keywords.length) extra.keywords = keywords.join("; ");
    const venue = type === "article" || type === "preprint" ? one("JF", "T2", "JO", "J2", "JA") : one("T2", "JF", "JO", "BT");
    const work: WorkInput = {
      title: one("TI", "T1", "BT"),
      authors: many("AU", "A1").map(displayName),
      year: one("PY", "Y1", "DA"),
      venue,
      doi: one("DO") || ids.doi,
      arxiv: ids.arxiv,
      pmid: /^\d+$/.test(one("AN")) ? one("AN") : ids.pmid,
      pmcid: ids.pmcid,
      url: urls[0],
      abstract: one("AB", "N2"),
      type: type === "other" && ids.arxiv ? "preprint" : type,
      citekey: one("ID"),
      extra,
    };
    const notes = many("N1").filter((n) => !/^(?:PMID|PMCID|DOI)\b/i.test(n) && n.length > 1);
    // Attachments: Zotero writes L1 as file:// URLs; other tools write plain paths.
    const files = many("L1").filter((p) => !/^https?:/i.test(p)).map((path) => ({ path }));
    return { work, tags: keywords, notes, files, ...(work.title ? {} : { problem: `${one("ID") || "a record"}: no title` }) };
  });
}

// ---------- CSL-JSON ----------

const CSL_TYPES: Record<string, string> = { "article-journal": "article", "article-magazine": "article", "article-newspaper": "article", article: "preprint", "paper-conference": "proceedings-article", book: "book", chapter: "book-chapter", thesis: "dissertation", report: "report", dataset: "dataset", manuscript: "preprint", webpage: "other", document: "other" };

interface CslName {
  family?: string;
  given?: string;
  literal?: string;
  name?: string;
}

const cslName = (n: CslName) => (n.literal ?? n.name ?? [n.given, n.family].filter(Boolean).join(" ")).trim();
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

export function parseCslJson(text: string): ParsedRecord[] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("That is not valid JSON.");
  }
  const items = Array.isArray(data) ? data : Array.isArray((data as { items?: unknown })?.items) ? (data as { items: unknown[] }).items : null;
  if (!items) throw new Error("CSL-JSON is a list of items (or an object with an \"items\" list).");
  return items.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").map((c) => {
    const issued = c.issued as { "date-parts"?: unknown[][]; raw?: string; literal?: string } | undefined;
    const year = str(issued?.["date-parts"]?.[0]?.[0]) || str(issued?.raw) || str(issued?.literal);
    const names = (key: string) => (Array.isArray(c[key]) ? (c[key] as CslName[]).map(cslName).filter(Boolean) : []);
    const keywords = str(c.keyword) ? splitKeywords(str(c.keyword)) : [];
    const ids = idsFromText(`${str(c.URL)} ${str(c.note)}`);
    const type = CSL_TYPES[str(c.type)] ?? "other";
    const extra: Record<string, string> = {};
    for (const [from, to] of [["volume", "volume"], ["issue", "issue"], ["page", "pages"], ["publisher", "publisher"], ["ISBN", "isbn"], ["ISSN", "issn"], ["language", "language"], ["edition", "edition"]] as const) if (str(c[from])) extra[to] = str(c[from]);
    if (keywords.length) extra.keywords = keywords.join("; ");
    const work: WorkInput = {
      title: str(c.title),
      authors: names("author").length ? names("author") : names("editor"),
      year,
      venue: str(c["container-title"]) || str(c["collection-title"]) || str(c["event-title"]) || str(c.publisher),
      doi: str(c.DOI) || ids.doi,
      arxiv: ids.arxiv,
      pmid: str(c.PMID) || ids.pmid,
      pmcid: str(c.PMCID) || ids.pmcid,
      url: str(c.URL),
      abstract: str(c.abstract),
      type,
      citekey: str(c["citation-key"]) || str(c.id).replace(/^.*\//, ""),
      extra,
      license: str(c.license) || str(c.rights),
    };
    return { work, tags: keywords, notes: [], files: [], ...(work.title ? {} : { problem: `${str(c.id) || "an item"}: no title` }) };
  });
}

/** Tells the three formats apart from their content. */
export function sniffFormat(text: string, name = ""): "bibtex" | "ris" | "csl-json" | null {
  const head = text.replace(/^\uFEFF/, "").trimStart();
  if (/^[[{]/.test(head)) return "csl-json";
  if (/^TY {1,2}- /m.test(head.slice(0, 5000))) return "ris";
  if (/^@\w+\s*\{/m.test(head)) return "bibtex";
  const ext = name.toLowerCase().split(".").pop();
  return ext === "bib" ? "bibtex" : ext === "ris" ? "ris" : ext === "json" ? "csl-json" : null;
}

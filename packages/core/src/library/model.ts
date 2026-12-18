// What a work is in the library, how identifiers are cleaned, and when two records are the same work.
// Everything here is pure: no database, no files.

import type { Work } from "../sources/types.ts";
import { lastName } from "../bib.ts";
import { normalizeDoi, squashTitle, titleSimilarity } from "../scholar.ts";
import { slug } from "../tables.ts";

/** What can be given when adding a work: any of it. `Work` from the search tools fits. */
export interface WorkInput {
  title?: string;
  authors?: string[];
  year?: string | number;
  venue?: string;
  doi?: string;
  arxiv?: string;
  pmid?: string;
  pmcid?: string;
  s2?: string;
  url?: string;
  abstract?: string;
  /** article, preprint, proceedings-article, book, book-chapter, dissertation, report, dataset, other. */
  type?: string;
  citations?: number;
  topic?: string;
  /** Fields of study (Semantic Scholar). Kept with the record, not filtered on. */
  fieldsOfStudy?: string[];
  /** The open-access copy's address and licence, as the sources service names them (openAccess and license are the same things). */
  oaUrl?: string;
  oaLicence?: string;
  retracted?: boolean;
  openAccess?: string;
  sources?: string[];
  foundBy?: string[];
  citekey?: string;
  /** Bibliographic details that have no column: volume, issue, pages, publisher, isbn, issn, language … */
  extra?: Record<string, string>;
  /** Where the record came from ("bibtex", "zotero", "openalex" …) and when it was fetched or imported (ISO time). */
  source?: string;
  fetchedAt?: string;
  /** A licence the input carries: "CC-BY-4.0", a licence URL, or a rights statement. Nothing is assumed when absent. */
  license?: string;
  licenseUrl?: string;
}

/** Where something came from and what it may be used for. Empty strings when nothing was recorded. */
export interface Provenance {
  source: string;
  /** ISO time the record or file was fetched or imported. */
  fetchedAt: string;
  /** "CC-BY-4.0", "public-domain", or the rights statement as given. */
  license: string;
  licenseUrl: string;
}

/** A work as the library stores and returns it. */
export interface LibraryWork extends Provenance {
  id: number;
  citekey: string;
  title: string;
  authors: string[];
  /** "" when unknown. */
  year: string;
  venue: string;
  doi: string;
  arxiv: string;
  pmid: string;
  pmcid: string;
  s2: string;
  url: string;
  abstract: string;
  type: string;
  /** -1 when unknown. */
  citations: number;
  topic: string;
  fieldsOfStudy: string[];
  retracted: boolean;
  openAccess: string;
  sources: string[];
  foundBy: string[];
  extra: Record<string, string>;
  added: string;
  updated: string;
  /** When the work was removed (it is hidden, not deleted), or "" for a work in the library. */
  removed: string;
  removedReason: string;
}

const CC = /creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)(?:\/(\d\.\d))?/i;

/** Licence text as recorded: Creative Commons names and URLs become "CC-BY-4.0"; anything else is kept as written. */
export function cleanLicense(license: unknown, url: unknown = ""): { license: string; licenseUrl: string } {
  let text = clean(license);
  let licenseUrl = clean(url);
  if (/^https?:\/\//i.test(text)) {
    licenseUrl ||= text;
    text = "";
  }
  const fromUrl = CC.exec(licenseUrl);
  if (!text && fromUrl) text = fromUrl[1]!.toLowerCase() === "publicdomain" ? "CC0-1.0" : `CC-${fromUrl[2]!.toUpperCase()}${fromUrl[3] ? `-${fromUrl[3]}` : ""}`;
  const named = /^cc[\s-]*(0|by(?:[\s-]*(?:nc|nd|sa))*)(?:[\s-]*(\d\.\d))?$/i.exec(text);
  if (named) text = named[1] === "0" ? "CC0-1.0" : `CC-${named[1]!.toUpperCase().replace(/[\s-]+/g, "-")}${named[2] ? `-${named[2]}` : ""}`;
  if (/^public[\s-]*domain$/i.test(text)) text = "public-domain";
  return { license: text, licenseUrl };
}

/** An open licence (Creative Commons or public domain), as opposed to a rights statement such as "© Publisher". */
export const isOpenLicense = (license: string) => /^CC(?:0|-BY)/.test(license) || license === "public-domain";

/** The fields of a work without the library's own bookkeeping. */
export type WorkFields = Omit<LibraryWork, "id" | "added" | "updated" | "removed" | "removedReason">;

const clean = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");

export function cleanDoi(s: unknown): string {
  const doi = normalizeDoi(clean(s).replace(/^doi\s*[:=]\s*/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ""));
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi.replace(/[.,;)\]}>]+$/, "") : "";
}

/** arXiv id without prefix, URL or version: "2101.00001", "hep-th/9901001". */
export function cleanArxiv(s: unknown): string {
  const id = clean(s)
    .replace(/^(?:https?:\/\/(?:export\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv\s*:\s*)/i, "")
    .replace(/\.pdf$/i, "")
    .replace(/v\d+$/i, "")
    .toLowerCase();
  return /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})$/.test(id) ? id : "";
}

export const cleanPmid = (s: unknown) => /^\d{1,9}$/.exec(clean(s).replace(/^pmid\s*:?\s*/i, ""))?.[0] ?? "";
export const cleanPmcid = (s: unknown) => {
  const id = /^(?:PMC)?(\d{3,9})$/i.exec(clean(s));
  return id ? `PMC${id[1]}` : "";
};

/** Identifiers hidden in a URL or an "Extra" line. */
export function idsFromText(text: string): Pick<WorkInput, "doi" | "arxiv" | "pmid" | "pmcid"> {
  const out: Pick<WorkInput, "doi" | "arxiv" | "pmid" | "pmcid"> = {};
  const doi = /\b(10\.\d{4,9}\/[^\s"<>]+)/.exec(text)?.[1];
  if (doi) out.doi = doi;
  const arxiv = /arxiv\.org\/(?:abs|pdf)\/([^\s?#"<>]+)/i.exec(text)?.[1] ?? /\barxiv\s*:\s*([^\s"<>]+)/i.exec(text)?.[1];
  if (arxiv) out.arxiv = arxiv;
  const pmid = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)|\bPMID\s*:\s*(\d+)/i.exec(text);
  if (pmid) out.pmid = pmid[1] ?? pmid[2];
  const pmcid = /\b(PMC\d{3,9})\b/i.exec(text)?.[1];
  if (pmcid) out.pmcid = pmcid;
  return out;
}

const yearOf = (y: unknown) => /\b(1[5-9]\d\d|20\d\d)\b/.exec(String(y ?? ""))?.[1] ?? "";

/** A complete, tidy record from whatever was given. */
export function normalizeWork(input: WorkInput): WorkFields {
  const doi = cleanDoi(input.doi);
  // arXiv's own DOIs name the preprint: 10.48550/arXiv.2101.00001
  const arxiv = cleanArxiv(input.arxiv) || cleanArxiv(/^10\.48550\/arxiv\.(.+)$/i.exec(doi)?.[1] ?? "");
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.extra ?? {})) if (clean(v)) extra[k] = clean(v);
  const unique = (xs: string[] | undefined) => [...new Set((xs ?? []).map(clean).filter(Boolean))];
  return {
    citekey: /^[^\s,{}]+$/.test(clean(input.citekey)) ? clean(input.citekey) : "",
    title: clean(input.title).replace(/<[^>]+>/g, ""),
    authors: unique(input.authors),
    year: yearOf(input.year),
    venue: clean(input.venue),
    doi,
    arxiv,
    pmid: cleanPmid(input.pmid),
    pmcid: cleanPmcid(input.pmcid),
    s2: clean(input.s2),
    ...cleanLicense(input.license || input.oaLicence, input.licenseUrl),
    source: clean(input.source),
    fetchedAt: clean(input.fetchedAt),
    url: clean(input.url),
    abstract: clean(input.abstract).replace(/^abstract[:.\s]+/i, ""),
    type: clean(input.type),
    citations: Number.isFinite(input.citations) ? Math.trunc(input.citations!) : -1,
    topic: clean(input.topic),
    fieldsOfStudy: unique(input.fieldsOfStudy),
    retracted: !!input.retracted,
    openAccess: clean(input.openAccess || input.oaUrl),
    sources: unique(input.sources),
    foundBy: unique(input.foundBy),
    extra,
  };
}

/** The record the search tools use (their `Work`), with an id built from the best identifier. */
export function toWork(w: WorkFields): Work {
  const id = w.doi ? `doi:${w.doi}` : w.arxiv ? `arxiv:${w.arxiv}` : w.pmid ? `pmid:${w.pmid}` : w.pmcid ? `pmcid:${w.pmcid}` : w.s2 ? `s2:${w.s2}` : `title:${squashTitle(w.title).replace(/ /g, "-").slice(0, 60)}`;
  return {
    id,
    title: w.title,
    authors: w.authors,
    year: w.year,
    venue: w.venue,
    doi: w.doi,
    arxiv: w.arxiv,
    url: w.url || (w.doi ? `https://doi.org/${w.doi}` : w.arxiv ? `https://arxiv.org/abs/${w.arxiv}` : ""),
    abstract: w.abstract,
    citations: w.citations,
    type: w.type,
    topic: w.topic,
    retracted: w.retracted,
    openAccess: w.openAccess,
    sources: w.sources,
    foundBy: w.foundBy,
    ...(w.pmid ? { pmid: w.pmid } : {}),
    ...(w.pmcid ? { pmcid: w.pmcid } : {}),
    ...(w.s2 ? { s2: w.s2 } : {}),
    ...(w.fieldsOfStudy.length ? { fieldsOfStudy: w.fieldsOfStudy } : {}),
    ...(w.openAccess ? { oaUrl: w.openAccess } : {}),
    // Only an open licence describes the open-access copy; "© Publisher" does not.
    ...(isOpenLicense(w.license) ? { oaLicence: w.license } : {}),
  };
}

/** Text folded for searching: no accents, no case, no punctuation. */
export const fold = squashTitle;

export const searchText = (w: WorkFields) => fold([w.title, w.authors.join(" "), w.venue, w.abstract, w.year, w.doi, w.arxiv, w.extra.keywords ?? ""].join(" "));

const IDENTIFIERS = ["doi", "arxiv", "pmid", "pmcid", "s2"] as const;
export type IdentifierKey = (typeof IDENTIFIERS)[number];
export { IDENTIFIERS };

const isArxivDoi = (doi: string) => doi.startsWith("10.48550/arxiv.");

/** What deciding "same title" looks at. */
export type TitleKey = Pick<WorkFields, "title" | "authors" | "year" | "doi">;

const firstFamily = (w: { authors: string[] }) => fold(w.authors[0] ? lastName(w.authors[0]) : "");

/**
 * Whether two records are one work, judged by title and year (identifiers are compared separately).
 *  - the same title (by its words) within two years: a preprint and its journal version differ by that much;
 *  - a near-identical title (90% of its words) within a year and by the same first author.
 * Titles of fewer than four words ("Introduction", "Editorial") also need the same first author.
 * Two different DOIs mean two works, unless one is an arXiv DOI (a preprint and its published version), because
 * a correction or a reply often repeats the title of the paper it is about.
 */
export function sameByTitle(a: TitleKey, b: TitleKey): boolean {
  if (!a.title || !b.title) return false;
  if (a.doi && b.doi && a.doi !== b.doi && !isArxivDoi(a.doi) && !isArxivDoi(b.doi)) return false;
  const sim = titleSimilarity(a.title, b.title);
  if (sim < 0.9) return false;
  const ya = Number(a.year) || 0;
  const yb = Number(b.year) || 0;
  const gap = ya && yb ? Math.abs(ya - yb) : 0;
  const fa = firstFamily(a);
  const fb = firstFamily(b);
  const sameAuthor = !!fa && fa === fb;
  const noAuthors = !a.authors.length || !b.authors.length;
  const short = squashTitle(a.title).split(" ").length < 4;
  if (short && !sameAuthor) return false;
  if (sim === 1) return gap <= 2 && (ya && yb ? true : sameAuthor || noAuthors);
  return !!ya && !!yb && gap <= 1 && (sameAuthor || noAuthors);
}

const longer = (a: string, b: string) => (b.length > a.length ? b : a);

/** `into` gains what `from` knows and it does not. What `into` already says is kept. */
export function mergeFields(into: WorkFields, from: WorkFields): { merged: WorkFields; changed: string[] } {
  const merged: WorkFields = { ...into, authors: [...into.authors], sources: [...into.sources], foundBy: [...into.foundBy], extra: { ...into.extra } };
  const changed: string[] = [];
  const fill = (key: "title" | "year" | "venue" | "url" | "type" | "topic" | "openAccess" | "doi" | "arxiv" | "pmid" | "pmcid" | "s2") => {
    if (!merged[key] && from[key]) {
      merged[key] = from[key];
      changed.push(key);
    }
  };
  // A preprint's DOI gives way to the published one; the arXiv id stays
  if (isArxivDoi(merged.doi) && from.doi && !isArxivDoi(from.doi)) {
    merged.doi = from.doi;
    changed.push("doi");
  }
  for (const k of ["title", "year", "venue", "url", "type", "topic", "openAccess", ...IDENTIFIERS] as const) fill(k);
  if (!merged.authors.length && from.authors.length) {
    merged.authors = [...from.authors];
    changed.push("authors");
  }
  const abstract = longer(merged.abstract, from.abstract);
  if (abstract !== merged.abstract) {
    merged.abstract = abstract;
    changed.push("abstract");
  }
  if (from.citations > merged.citations) {
    merged.citations = from.citations;
    changed.push("citations");
  }
  if (from.retracted && !merged.retracted) {
    merged.retracted = true;
    changed.push("retracted");
  }
  for (const k of ["sources", "foundBy", "fieldsOfStudy"] as const) {
    const all = [...new Set([...merged[k], ...from[k]])];
    if (all.length !== merged[k].length) {
      merged[k] = all;
      changed.push(k);
    }
  }
  for (const [k, v] of Object.entries(from.extra)) {
    if (!merged.extra[k]) {
      merged.extra[k] = v;
      changed.push(`extra.${k}`);
    }
  }
  for (const k of ["source", "fetchedAt", "license", "licenseUrl"] as const) {
    if (!merged[k] && from[k]) {
      merged[k] = from[k];
      changed.push(k);
    }
  }
  if (!merged.citekey && from.citekey) merged.citekey = from.citekey;
  return { merged, changed };
}

const KEY_STOP = new Set("the and for with from into over under between among using based what when does that this these those their about toward towards".split(" "));

/** "smith2020spaced": first author's family name, year, first long word of the title. */
export function makeCitekey(w: Pick<WorkFields, "authors" | "year" | "title">, taken: (key: string) => boolean): string {
  const author = slug(lastName(w.authors[0] ?? "anon")).replace(/_/g, "") || "anon";
  const word = slug(w.title.split(/\s+/).map((x) => x.replace(/[^\p{L}\d]/gu, "")).find((x) => x.length > 3 && !KEY_STOP.has(x.toLowerCase())) ?? "work").replace(/_/g, "");
  const base = `${author}${w.year}${word}`;
  let key = base;
  for (let n = 2; taken(key); n++) key = `${base}${n}`;
  return key;
}

/** "Smith, Jane" and "Smith, Jr., Jane" become "Jane Smith"; other forms are left alone. */
export function displayName(name: string): string {
  const parts = name.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "";
  const [family, ...rest] = parts;
  const given = rest[rest.length - 1]!;
  const suffix = rest.length > 1 ? ` ${rest.slice(0, -1).join(" ")}` : "";
  return `${given} ${family}${suffix}`.replace(/\s+/g, " ").trim();
}

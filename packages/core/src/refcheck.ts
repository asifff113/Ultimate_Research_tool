// Reference hygiene: duplicates and incomplete entries are found on this computer; missing DOIs, missing
// fields and retractions are looked up at api.crossref.org when the user asks. Nothing in refs.bib changes
// until the user confirms the proposed edits.

import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type BibEntry, parseBib, bibSpans, lastName } from "./bib.ts";
import { appendLog, paths, readState, writeState } from "./project.ts";
import { getJson, normalizeDoi, squashTitle, titleSimilarity, wait, type RequestOptions } from "./scholar.ts";
import { CITE_RE } from "./refs.ts";
import { Draft, Ledger } from "./writer.ts";

export const CROSSREF = "https://api.crossref.org";

const Change = z.object({
  /** Stable id, used to confirm single changes. */
  id: z.string(),
  key: z.string(),
  kind: z.enum(["add", "replace", "remove-duplicate"]),
  field: z.string().optional(),
  from: z.string().optional(),
  to: z.string(),
  source: z.enum(["crossref", "your entry"]),
  note: z.string().optional(),
});
export type RefChange = z.infer<typeof Change>;

const Issue = z.object({
  key: z.string(),
  kind: z.enum(["retracted", "concern", "corrected", "duplicate", "incomplete", "mismatch", "not-found", "unchecked", "format"]),
  message: z.string(),
  url: z.string().optional(),
});
export type RefIssue = z.infer<typeof Issue>;

export const RefReport = z.object({
  checkedAt: z.string(),
  online: z.boolean(),
  entries: z.number(),
  /** What was sent to api.crossref.org, so the user can see it. */
  sent: z.array(z.string()),
  issues: z.array(Issue),
  changes: z.array(Change),
});
export type RefReport = z.infer<typeof RefReport>;

const REQUIRED: Record<string, string[][]> = {
  article: [["author"], ["title"], ["journal"], ["year"]],
  inproceedings: [["author"], ["title"], ["booktitle"], ["year"]],
  conference: [["author"], ["title"], ["booktitle"], ["year"]],
  incollection: [["author"], ["title"], ["booktitle"], ["publisher"], ["year"]],
  book: [["author", "editor"], ["title"], ["publisher"], ["year"]],
  inbook: [["author", "editor"], ["title"], ["publisher"], ["year"]],
  phdthesis: [["author"], ["title"], ["school"], ["year"]],
  mastersthesis: [["author"], ["title"], ["school"], ["year"]],
  techreport: [["author"], ["title"], ["institution"], ["year"]],
  misc: [["title"], ["year"]],
  online: [["title"], ["url", "doi"]],
};

/** "World Psychiatry, 15(2), 103–111" typed into the journal field. */
const PACKED_JOURNAL = /^(.*?[A-Za-z)])\s*,\s*(\d+)\s*(?:\(([^)]+)\))?\s*(?:,\s*([\w]+\s*[-–—]+\s*[\w]+|[eE]?\d+))?\.?$/;

const change = (c: Omit<RefChange, "id">): RefChange => ({ ...c, id: `${c.key}:${c.kind}:${c.field ?? ""}` });
const pages = (s: string) => s.replace(/\s*[-–—]+\s*/, "--");

/** Everything that can be seen without the network. */
export function localRefCheck(entries: BibEntry[], duplicateKeys: string[] = []): { issues: RefIssue[]; changes: RefChange[] } {
  const issues: RefIssue[] = [];
  const changes: RefChange[] = [];
  for (const key of duplicateKeys) issues.push({ key, kind: "duplicate", message: `The key "${key}" is used by more than one entry; only one of them can be cited.` });
  const byDoi = new Map<string, BibEntry>();
  const byTitle = new Map<string, BibEntry>();
  for (const e of entries) {
    const missing = (REQUIRED[e.type] ?? REQUIRED.misc!).filter((alts) => !alts.some((f) => e.fields[f]?.trim())).map((alts) => alts.join(" or "));
    if (missing.length) issues.push({ key: e.key, kind: "incomplete", message: `Missing ${missing.join(", ")}.` });
    if (e.year && !/^(?:1[5-9]|20)\d{2}[a-z]?$/.test(e.year)) issues.push({ key: e.key, kind: "format", message: `The year "${e.year}" is not a four-digit year.` });
    if (e.doi && !/^10\.\d{4,9}\/\S+$/.test(normalizeDoi(e.doi))) issues.push({ key: e.key, kind: "format", message: `"${e.doi}" does not look like a DOI.` });
    else if (e.doi && /^(?:https?:|doi:)/i.test(e.doi.trim())) changes.push(change({ key: e.key, kind: "replace", field: "doi", from: e.doi, to: normalizeDoi(e.doi), source: "your entry", note: "A DOI field holds the DOI only." }));
    const packed = e.type === "article" && e.fields.journal ? PACKED_JOURNAL.exec(e.fields.journal) : null;
    if (packed) {
      changes.push(change({ key: e.key, kind: "replace", field: "journal", from: e.fields.journal, to: packed[1]!.trim(), source: "your entry", note: "Volume and pages belong in their own fields." }));
      for (const [field, value] of [["volume", packed[2]], ["number", packed[3]], ["pages", packed[4] ? pages(packed[4]) : undefined]] as const)
        if (value && !e.fields[field]) changes.push(change({ key: e.key, kind: "add", field, to: value, source: "your entry" }));
    }
    const doi = e.doi ? normalizeDoi(e.doi) : "";
    const title = squashTitle(e.title);
    const twin = (doi && byDoi.get(doi)) || (title.length > 12 ? byTitle.get(`${title}|${e.year}`) : undefined);
    if (twin && twin.key !== e.key) {
      issues.push({ key: e.key, kind: "duplicate", message: `Looks like the same work as "${twin.key}".` });
      changes.push(change({ key: e.key, kind: "remove-duplicate", to: twin.key, source: "your entry", note: `Remove this entry and cite "${twin.key}" instead.` }));
    } else {
      if (doi) byDoi.set(doi, e);
      if (title) byTitle.set(`${title}|${e.year}`, e);
    }
  }
  return { issues, changes };
}

// ---------- Crossref ----------

interface Work {
  DOI: string;
  title?: string[];
  subtitle?: string[];
  author?: { given?: string; family?: string; name?: string }[];
  issued?: { "date-parts"?: (number | null)[][] };
  "container-title"?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  publisher?: string;
  type?: string;
  "updated-by"?: { DOI: string; type: string; label?: string; updated?: { "date-time"?: string } }[];
  "update-to"?: { DOI: string; type: string }[];
}

const yearOf = (w: Work) => w.issued?.["date-parts"]?.[0]?.[0]?.toString() ?? "";
/** Crossref often keeps what follows the colon in a separate subtitle ("ColBERT" + "Efficient …"). */
const titleOf = (w: Work) => {
  const main = (w.title?.[0] ?? "").replace(/<[^>]+>/g, "").trim();
  const sub = (w.subtitle?.[0] ?? "").replace(/<[^>]+>/g, "").trim();
  return sub && !squashTitle(main).includes(squashTitle(sub)) ? `${main.replace(/[:.]$/, "")}: ${sub}` : main;
};
const similarTo = (title: string, w: Work) => Math.max(titleSimilarity(title, titleOf(w)), titleSimilarity(title, w.title?.[0] ?? ""));
const firstAuthor = (e: BibEntry) => (e.authors[0] ? squashTitle(lastName(e.authors[0])) : "");

/** A search result counts only when title, year and first author all agree with the entry. */
export function sameWork(e: BibEntry, w: Work): boolean {
  if (similarTo(e.title, w) < 0.85) return false;
  const year = yearOf(w);
  if (e.year && year && Math.abs(Number(e.year.slice(0, 4)) - Number(year)) > 1) return false;
  const family = squashTitle(w.author?.[0]?.family ?? w.author?.[0]?.name ?? "");
  const mine = firstAuthor(e);
  return !mine || !family || family.includes(mine) || mine.includes(family);
}

async function lookup(e: BibEntry, opts: RequestOptions, sent: string[]): Promise<{ work: Work | null; foundBySearch: boolean }> {
  if (e.doi) {
    const doi = normalizeDoi(e.doi);
    sent.push(`DOI ${doi}`);
    const r = await getJson<{ message: Work }>(`${CROSSREF}/works/${encodeURIComponent(doi)}`, opts);
    return { work: r?.message ?? null, foundBySearch: false };
  }
  if (!e.title) return { work: null, foundBySearch: false };
  const query = [e.title, e.authors[0] ? lastName(e.authors[0]) : "", e.year].filter(Boolean).join(" ");
  sent.push(`search: ${query}`);
  const r = await getJson<{ message: { items: Work[] } }>(`${CROSSREF}/works?rows=5&query.bibliographic=${encodeURIComponent(query)}&select=DOI,title,subtitle,author,issued,container-title,volume,issue,page,publisher,type`, opts);
  const hit = r?.message.items.find((w) => sameWork(e, w));
  if (!hit) return { work: null, foundBySearch: true };
  // The search answer leaves out update notices (retractions), so read the full record.
  sent.push(`DOI ${hit.DOI}`);
  const full = await getJson<{ message: Work }>(`${CROSSREF}/works/${encodeURIComponent(hit.DOI)}`, opts);
  return { work: full?.message ?? hit, foundBySearch: true };
}

const NOTICE: Record<string, RefIssue["kind"]> = {
  retraction: "retracted",
  withdrawal: "retracted",
  removal: "retracted",
  partial_retraction: "retracted",
  expression_of_concern: "concern",
  correction: "corrected",
  corrigendum: "corrected",
  erratum: "corrected",
};

export function compareWithRecord(e: BibEntry, w: Work, foundBySearch: boolean): { issues: RefIssue[]; changes: RefChange[] } {
  const issues: RefIssue[] = [];
  const changes: RefChange[] = [];
  const doiUrl = `https://doi.org/${w.DOI}`;
  const notices = new Map<string, NonNullable<Work["updated-by"]>[number]>();
  for (const u of w["updated-by"] ?? []) if (NOTICE[u.type]) notices.set(`${u.type}|${u.DOI}`, u);
  for (const u of notices.values()) {
    const kind = NOTICE[u.type]!;
    const when = u.updated?.["date-time"]?.slice(0, 10);
    const what = kind === "retracted" ? "This work has been RETRACTED" : kind === "concern" ? "The publisher has issued an expression of concern about this work" : "A correction has been published";
    issues.push({ key: e.key, kind, message: `${what}${u.label && kind === "retracted" ? ` (${u.label.toLowerCase()})` : ""}${when ? `, ${when}` : ""}.`, url: `https://doi.org/${u.DOI}` });
  }
  const title = titleOf(w);
  if (/^\s*(?:retracted|withdrawn)\b/i.test(title) && !issues.some((i) => i.kind === "retracted")) issues.push({ key: e.key, kind: "retracted", message: "Crossref's title marks this work as retracted.", url: doiUrl });
  if (w["update-to"]?.some((u) => NOTICE[u.type] === "retracted")) issues.push({ key: e.key, kind: "mismatch", message: "This DOI is a retraction notice, not the work itself.", url: doiUrl });

  const bare = title.replace(/^(?:retracted|withdrawn)(?: article)?\s*:\s*/i, "");
  const main = (w.title?.[0] ?? "").replace(/^(?:retracted|withdrawn)(?: article)?\s*:\s*/i, "");
  if (e.title && bare && Math.max(titleSimilarity(e.title, bare), titleSimilarity(e.title, main)) < 0.6) {
    issues.push({ key: e.key, kind: "mismatch", message: `The DOI belongs to a different title at Crossref: "${bare}". Check the DOI.`, url: doiUrl });
    return { issues, changes };
  }
  const add = (field: string, to: string, note?: string) => {
    if (to && !e.fields[field]?.trim()) changes.push(change({ key: e.key, kind: "add", field, to, source: "crossref", note }));
  };
  if (foundBySearch) add("doi", w.DOI.toLowerCase(), "Found by title, year and first author.");
  const venueField = e.type === "article" ? "journal" : /inproceedings|conference|incollection/.test(e.type) ? "booktitle" : "";
  if (venueField) add(venueField, (w["container-title"]?.[0] ?? "").replace(/&amp;/g, "&"));
  if (/article|inproceedings|conference|incollection/.test(e.type)) {
    add("volume", w.volume ?? "");
    add("number", w.issue ?? "");
    add("pages", w.page ? pages(w.page) : "");
  }
  if (/book|inbook|incollection/.test(e.type)) add("publisher", w.publisher ?? "");
  add("year", yearOf(w));
  add("author", (w.author ?? []).map((a) => (a.family ? [a.family, a.given].filter(Boolean).join(", ") : (a.name ?? ""))).filter(Boolean).join(" and "));
  add("title", bare);
  const year = yearOf(w);
  if (e.year && year && e.year.slice(0, 4) !== year) issues.push({ key: e.key, kind: "mismatch", message: `Your entry says ${e.year}; Crossref says ${year}.`, url: doiUrl });
  return { issues, changes };
}

const duplicateKeysIn = (text: string) => {
  const keys = bibSpans(text).map((s) => s.key);
  return [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))];
};

const reportFile = (dir: string) => join(paths(dir).state, "refcheck.json");
export const readRefReport = (dir: string) => readState(reportFile(dir), RefReport);

/** Checks a project's refs.bib and saves the report. `online` sends titles and DOIs to api.crossref.org. */
export async function checkReferences(dir: string, opts: RequestOptions & { online?: boolean; say?: (s: string) => void } = {}): Promise<RefReport> {
  const say = opts.say ?? (() => {});
  const file = paths(dir).bib;
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const entries = parseBib(text);
  const { issues, changes } = localRefCheck(entries, duplicateKeysIn(text));
  const sent: string[] = [];
  if (opts.online && entries.length) {
    say(`Sending the titles and DOIs of ${entries.length} reference(s) to api.crossref.org`);
    for (const [i, e] of entries.entries()) {
      say(`Looking up ${i + 1} of ${entries.length}: ${e.key}`);
      try {
        const { work, foundBySearch } = await lookup(e, opts, sent);
        if (!work) {
          issues.push({ key: e.key, kind: "not-found", message: e.doi && !foundBySearch ? `Crossref has no record of the DOI ${normalizeDoi(e.doi)}. Check it (some DOIs, e.g. from arXiv or DataCite, are not in Crossref).` : "No matching record at Crossref (preprints, books and web pages often have none). Check this reference by hand." });
        } else {
          const r = compareWithRecord(e, work, foundBySearch);
          issues.push(...r.issues);
          for (const c of r.changes) if (!changes.some((x) => x.id === c.id)) changes.push(c);
        }
      } catch (err) {
        issues.push({ key: e.key, kind: "unchecked", message: (err as Error).message });
      }
      await wait(opts.pause ?? 150);
    }
    appendLog(dir, { action: "reference lookup", provider: "crossref", model: "api.crossref.org", remote: true, inputChars: sent.join("").length, outputChars: 0, detail: sent.join("; "), kind: "lookup" });
  }
  const report: RefReport = { checkedAt: new Date().toISOString(), online: !!opts.online, entries: entries.length, sent, issues, changes };
  writeState(reportFile(dir), report);
  return report;
}

// ---------- applying confirmed changes ----------

const bibValue = (s: string) => `{${s.replace(/[{}]/g, "")}}`;

/** Applies changes to BibTeX text, touching only the fields concerned. */
export function editBib(text: string, changes: RefChange[]): { text: string; applied: string[]; renamed: Map<string, string> } {
  const applied: string[] = [];
  const renamed = new Map<string, string>();
  let out = text;
  for (const c of changes) {
    const spans = bibSpans(out).filter((s) => s.key === c.key);
    if (!spans.length) continue;
    if (c.kind === "remove-duplicate") {
      // With two entries under one key, the later one goes.
      const span = spans.at(-1)!;
      out = `${out.slice(0, span.start)}${out.slice(span.end).replace(/^\s*\n/, "")}`;
      if (c.to !== c.key) renamed.set(c.key, c.to);
      applied.push(c.id);
      continue;
    }
    const span = spans[0]!;
    const field = span.fields.find((f) => f.name === c.field);
    if (field) {
      if (c.kind === "add") continue; // never overwrite what the user wrote
      out = out.slice(0, field.start) + bibValue(c.to) + out.slice(field.end);
    } else {
      const body = out.slice(span.start, span.end - 1).replace(/\s*,?\s*$/, "");
      out = `${out.slice(0, span.start)}${body},\n  ${c.field} = ${bibValue(c.to)}\n}${out.slice(span.end)}`;
    }
    applied.push(c.id);
  }
  return { text: out, applied, renamed };
}

const renameCitations = (s: string, renamed: Map<string, string>) =>
  s.replace(CITE_RE, (_m, inner: string) => {
    const keys = inner.split(";").map((k) => k.trim().replace(/^@/, "")).map((k) => renamed.get(k) ?? k);
    return `[${[...new Set(keys)].map((k) => `@${k}`).join("; ")}]`;
  });

/** Applies the confirmed changes to refs.bib (keeping a copy of the old file), then updates citations. */
export function applyRefChanges(dir: string, ids: string[]): { applied: number; backup: string } {
  const report = readRefReport(dir);
  if (!report) throw new Error("Check the references first.");
  const file = paths(dir).bib;
  const chosen = report.changes.filter((c) => ids.includes(c.id));
  if (!chosen.length) return { applied: 0, backup: "" };
  const backup = join(paths(dir).state, "refs.bib.before");
  copyFileSync(file, backup);
  const { text, applied, renamed } = editBib(readFileSync(file, "utf8"), chosen);
  writeFileSync(file, text, "utf8");
  if (renamed.size) {
    const draft = readState(paths(dir).draft, Draft);
    if (draft) {
      draft.abstract = renameCitations(draft.abstract, renamed);
      for (const s of draft.sections) s.text = renameCitations(s.text, renamed);
      writeState(paths(dir).draft, draft);
    }
    const ledger = readState(paths(dir).ledger, Ledger);
    if (ledger) {
      for (const c of ledger.claims) c.citations = [...new Set(c.citations.map((k) => renamed.get(k) ?? k))];
      writeState(paths(dir).ledger, ledger);
    }
  }
  const removed = new Set([...renamed.keys()]);
  writeState(reportFile(dir), { ...report, changes: report.changes.filter((c) => !applied.includes(c.id) && !removed.has(c.key)), issues: report.issues.filter((i) => !removed.has(i.key)) });
  return { applied: applied.length, backup };
}

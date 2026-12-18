// Zotero's local API: when the Zotero desktop app is running on this computer and allows it, the library can
// be read straight from it (read-only), PDFs included. The address must be this computer: nothing is sent
// anywhere else, and Zotero is only ever read.
//   Zotero → Settings → Advanced → "Allow other applications on this computer to communicate with Zotero"

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Fetcher, USER_AGENT } from "../scholar.ts";
import { type WorkInput, idsFromText } from "./model.ts";

export const ZOTERO_URL = "http://localhost:23119";

export interface ZoteroOptions {
  /** Defaults to ZOTERO_URL. Only this computer is accepted. */
  baseUrl?: string;
  /** Tests pass a stand-in for Zotero. */
  fetcher?: Fetcher;
  /** Items per request (Zotero allows up to 100). */
  pageSize?: number;
}

export interface ZoteroStatus {
  available: boolean;
  /** Why it is not available, in words for the user. */
  reason: string;
}

export interface ZoteroAttachment {
  key: string;
  contentType: string;
  filename: string;
  /** imported_file, imported_url, linked_file or linked_url */
  linkMode: string;
}

export interface ZoteroRecord {
  key: string;
  work: WorkInput;
  tags: string[];
  /** Keys of the Zotero collections it is in. */
  collections: string[];
  notes: string[];
  attachments: ZoteroAttachment[];
}

export interface ZoteroLibrary {
  records: ZoteroRecord[];
  /** Collection key → path ("Parent/Child"). */
  collections: Map<string, string>;
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

function base(opts: ZoteroOptions): string {
  const url = new URL(opts.baseUrl ?? ZOTERO_URL);
  if (!LOCAL.has(url.hostname)) throw new Error("Zotero is read only from this computer (localhost).");
  return url.origin;
}

type Reply = Awaited<ReturnType<Fetcher>>;

async function ask(opts: ZoteroOptions, path: string): Promise<Reply> {
  const fetcher = opts.fetcher ?? (fetch as unknown as Fetcher);
  return fetcher(`${base(opts)}${path}`, { headers: { "user-agent": USER_AGENT, "zotero-api-version": "3" }, signal: AbortSignal.timeout(20_000) });
}

/** Is Zotero running and willing to talk? Never throws. */
export async function zoteroStatus(opts: ZoteroOptions = {}): Promise<ZoteroStatus> {
  try {
    base(opts);
  } catch (e) {
    return { available: false, reason: (e as Error).message };
  }
  let res: Reply;
  try {
    res = await ask(opts, "/api/users/0/items?limit=1&format=json");
  } catch {
    return { available: false, reason: "Zotero is not running on this computer, so its library was not read." };
  }
  if (res.ok) return { available: true, reason: "" };
  if (res.status === 403) return { available: false, reason: "Zotero is running but does not allow other programs yet. Turn on Settings → Advanced → “Allow other applications on this computer to communicate with Zotero”." };
  if (res.status === 404) return { available: false, reason: "Zotero answered, but without its local API. Update Zotero to version 7 or later." };
  return { available: false, reason: `Zotero answered HTTP ${res.status}.` };
}

interface ZData {
  key?: string;
  itemType?: string;
  title?: string;
  creators?: { creatorType?: string; firstName?: string; lastName?: string; name?: string }[];
  abstractNote?: string;
  publicationTitle?: string;
  proceedingsTitle?: string;
  bookTitle?: string;
  repository?: string;
  publisher?: string;
  university?: string;
  institution?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  date?: string;
  DOI?: string;
  url?: string;
  ISBN?: string;
  ISSN?: string;
  language?: string;
  archiveID?: string;
  extra?: string;
  rights?: string;
  tags?: { tag?: string }[];
  collections?: string[];
  parentItem?: string;
  note?: string;
  contentType?: string;
  filename?: string;
  linkMode?: string;
}

const ITEM_TYPES: Record<string, string> = { journalArticle: "article", magazineArticle: "article", newspaperArticle: "article", conferencePaper: "proceedings-article", book: "book", bookSection: "book-chapter", thesis: "dissertation", report: "report", preprint: "preprint", dataset: "dataset", manuscript: "preprint" };

const plain = (html: string) =>
  html
    .replace(/<\/(?:p|div|li|h\d)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export function recordFromZotero(d: ZData): ZoteroRecord {
  const people = (d.creators ?? []).filter((c) => !c.creatorType || c.creatorType === "author");
  const named = people.length ? people : (d.creators ?? []);
  const ids = idsFromText(`${d.url ?? ""} ${d.extra ?? ""} ${d.archiveID ?? ""}`);
  const extraLine = (key: string) => new RegExp(`^${key}\\s*:\\s*(\\S+)`, "im").exec(d.extra ?? "")?.[1];
  const extra: Record<string, string> = {};
  for (const [from, to] of [["volume", "volume"], ["issue", "issue"], ["pages", "pages"], ["publisher", "publisher"], ["ISBN", "isbn"], ["ISSN", "issn"], ["language", "language"]] as const) if (d[from]) extra[to] = d[from]!;
  if (d.key) extra.zoteroKey = d.key;
  return {
    key: d.key ?? "",
    work: {
      title: d.title,
      authors: named.map((c) => c.name ?? [c.firstName, c.lastName].filter(Boolean).join(" ")),
      year: d.date,
      venue: d.publicationTitle || d.proceedingsTitle || d.bookTitle || d.repository || d.university || d.institution || (d.itemType === "book" ? d.publisher : "") || "",
      doi: d.DOI || ids.doi,
      arxiv: ids.arxiv,
      pmid: extraLine("PMID") ?? ids.pmid,
      pmcid: extraLine("PMCID") ?? ids.pmcid,
      url: d.url,
      abstract: d.abstractNote,
      type: ITEM_TYPES[d.itemType ?? ""] ?? "other",
      extra,
      license: d.rights,
    },
    tags: (d.tags ?? []).map((t) => t.tag ?? "").filter(Boolean),
    collections: d.collections ?? [],
    notes: [],
    attachments: [],
  };
}

/** Reads every page of a list endpoint. */
async function pages<T>(opts: ZoteroOptions, path: string): Promise<T[]> {
  const size = Math.min(100, opts.pageSize ?? 100);
  const out: T[] = [];
  for (let start = 0; start < 1_000_000; start += size) {
    const res = await ask(opts, `${path}${path.includes("?") ? "&" : "?"}format=json&limit=${size}&start=${start}`);
    if (!res.ok) throw new Error(`Zotero answered HTTP ${res.status}.`);
    const page = JSON.parse(await res.text()) as T[];
    out.push(...page);
    if (page.length < size) break;
  }
  return out;
}

/** Everything in the user's personal Zotero library: items with their tags, notes and attachments, and the collection tree. */
export async function readZotero(opts: ZoteroOptions = {}): Promise<ZoteroLibrary> {
  const [items, cols] = await Promise.all([pages<{ data: ZData }>(opts, "/api/users/0/items"), pages<{ data: { key: string; name: string; parentCollection?: string | false } }>(opts, "/api/users/0/collections")]);
  const byKey = new Map(cols.map((c) => [c.data.key, c.data]));
  const collections = new Map<string, string>();
  const pathOf = (key: string, seen = new Set<string>()): string => {
    const c = byKey.get(key);
    if (!c || seen.has(key)) return "";
    seen.add(key);
    const parent = c.parentCollection ? pathOf(c.parentCollection, seen) : "";
    return parent ? `${parent}/${c.name}` : c.name;
  };
  for (const key of byKey.keys()) collections.set(key, pathOf(key));

  const records = new Map<string, ZoteroRecord>();
  const children: ZData[] = [];
  for (const { data } of items) {
    if (!data?.key) continue;
    if (data.itemType === "note" || data.itemType === "attachment" || data.itemType === "annotation") {
      children.push(data);
      continue;
    }
    records.set(data.key, recordFromZotero(data));
  }
  for (const c of children) {
    const parent = c.parentItem ? records.get(c.parentItem) : undefined;
    if (!parent) continue;
    if (c.itemType === "note" && c.note) parent.notes.push(plain(c.note));
    else if (c.itemType === "attachment") parent.attachments.push({ key: c.key!, contentType: c.contentType ?? "", filename: c.filename ?? "", linkMode: c.linkMode ?? "" });
  }
  return { records: [...records.values()], collections };
}

/** Where Zotero keeps an attachment on this computer, or null when the file is not there. */
export async function zoteroFilePath(attachmentKey: string, opts: ZoteroOptions = {}): Promise<string | null> {
  const res = await ask(opts, `/api/users/0/items/${encodeURIComponent(attachmentKey)}/file/view/url`);
  if (!res.ok) return null;
  const url = (await res.text()).trim();
  if (!url.startsWith("file:")) return null;
  try {
    const path = fileURLToPath(url);
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

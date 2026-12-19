// Fetching the free full text of a work in the library, and looking a work up by identifier. Nothing here
// runs unless a person asks for it: each lookup sends one identifier (a PMC id, a DOI, an arXiv id) to the
// service named in the result, and Unpaywall also receives the user's own email (its terms ask for one).
// A licence is recorded only when the service states it.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveKey } from "../llm.ts";
import { getBytes, getJson, getText, normalizeArxivId, normalizeDoi, normalizePmcid, paceHost, type RequestOptions } from "../scholar.ts";
import { ARXIV, EUROPE_PMC, MISSING_UNPAYWALL_EMAIL_NOTE, UNPAYWALL, fromArxiv, fromOpenAlex, type OaWork, type Work } from "../sources/index.ts";
import { type Library } from "./index.ts";
import { cleanLicense } from "./model.ts";

export type FetchSource = "europepmc" | "unpaywall" | "arxiv";

export interface FetchOptions extends RequestOptions {
  /** The email Unpaywall asks for. Not given: the saved UNPAYWALL_EMAIL. Given as "": none, so Unpaywall is skipped. */
  email?: string;
  /** Fetch even when the work already has readable full text. */
  force?: boolean;
  say?: (s: string) => void;
}

export interface FetchResult {
  workId: number;
  title: string;
  /** fetched: a file was stored. not found: nothing open was found. has text: the work already has readable text (use `force`). */
  status: "fetched" | "not found" | "has text";
  source?: FetchSource;
  fileId?: number;
  fileName?: string;
  /** What the source says, or "" when it says nothing. */
  license: string;
  licenseUrl: string;
  paragraphs: number;
  parseError: string;
  /** Where it looked, in order, and what it found there. */
  tried: string[];
}

const HOSTS: Record<FetchSource, string> = { europepmc: "Europe PMC", unpaywall: "Unpaywall", arxiv: "arXiv" };

/** The licence an article states about itself (JATS `<permissions>`): a Creative Commons link, if there is one. */
export function jatsLicense(xml: string): { license: string; licenseUrl: string } {
  const permissions = /<permissions\b[\s\S]*?<\/permissions>/i.exec(xml)?.[0] ?? "";
  const url = /<ali:license_ref\b[^>]*>\s*(https?:\/\/[^<\s]+)\s*<\/ali:license_ref>/i.exec(permissions)?.[1] ?? /<license\b[^>]*\bxlink:href="(https?:\/\/[^"]+)"/i.exec(permissions)?.[1] ?? "";
  return cleanLicense("", url);
}

/** Unpaywall's own words for a licence. "implied-oa" is its guess, not a statement, so it is not recorded. */
function unpaywallLicense(raw: string | null | undefined): { license: string; licenseUrl: string } {
  const text = (raw ?? "").trim();
  return !text || /^implied-oa$/i.test(text) ? { license: "", licenseUrl: "" } : cleanLicense(text);
}

interface UnpaywallReply {
  is_oa?: boolean;
  best_oa_location?: { url_for_pdf?: string | null; url?: string | null; license?: string | null } | null;
}

const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";

/** Looks for the free full text of one work and, if found, stores it with its source, date and licence. */
export async function fetchOpenFullText(lib: Library, workId: number, opts: FetchOptions = {}): Promise<FetchResult> {
  const work = lib.getWork(workId);
  if (!work) throw new Error(`No work number ${workId} in the library.`);
  const result: FetchResult = { workId, title: work.title, status: "not found", license: "", licenseUrl: "", paragraphs: 0, parseError: "", tried: [] };
  if (!opts.force && lib.listFiles(workId).some((f) => f.parsed)) return { ...result, status: "has text", tried: ["The work already has readable full text."] };

  const dir = mkdtempSync(join(tmpdir(), "urt-fetch-"));
  const keep = async (source: FetchSource, name: string, data: string | Buffer, prov: { license: string; licenseUrl: string }) => {
    const path = join(dir, name);
    writeFileSync(path, data);
    const f = await lib.attachFile(workId, path, { source, ...prov });
    Object.assign(result, { status: "fetched", source, fileId: f.fileId, fileName: name, paragraphs: f.paragraphs, parseError: f.parseError, ...prov });
  };
  const tried = (line: string) => {
    result.tried.push(line);
    opts.say?.(line);
  };

  try {
    // 1. Europe PMC: the article's own XML, with the licence it states.
    const pmcid = normalizePmcid(work.pmcid);
    if (pmcid) {
      try {
        const xml = await getText(`${EUROPE_PMC}/${encodeURIComponent(pmcid)}/fullTextXML`, opts);
        if (xml && /<article\b/i.test(xml)) {
          const lic = jatsLicense(xml);
          await keep("europepmc", `${pmcid}.xml`, xml, lic);
          tried(`Europe PMC: found the full text of ${pmcid}${lic.license ? ` (${lic.license})` : " (it states no licence)"}.`);
          return result;
        }
        tried(`Europe PMC: no open full text for ${pmcid}.`);
      } catch (e) {
        tried(`Europe PMC: ${(e as Error).message}`);
      }
    } else tried("Europe PMC: skipped, the work has no PMC id.");

    // 2. Unpaywall: the best open copy of a DOI, when the user has given an email.
    const doi = normalizeDoi(work.doi);
    if (doi && !doi.startsWith("10.48550/arxiv.")) {
      const email = (opts.email ?? resolveKey("UNPAYWALL_EMAIL") ?? "").trim();
      if (!email) tried(MISSING_UNPAYWALL_EMAIL_NOTE);
      else {
        try {
          const r = await getJson<UnpaywallReply>(`${UNPAYWALL}/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`, opts);
          const loc = r?.best_oa_location;
          const pdfUrl = loc?.url_for_pdf?.trim() ?? "";
          if (!r || !r.is_oa || !loc) tried(`Unpaywall: no open copy of ${doi}.`);
          else if (!pdfUrl) tried(`Unpaywall: an open copy of ${doi} exists, but only as a web page${loc.url ? ` (${loc.url})` : ""}, not a file.`);
          else {
            const bytes = await getBytes(pdfUrl, opts);
            if (!bytes || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") tried(`Unpaywall: ${new URL(pdfUrl).host} did not give a PDF.`);
            else {
              const lic = unpaywallLicense(loc.license);
              await keep("unpaywall", `${slug(doi)}.pdf`, bytes, lic);
              tried(`Unpaywall: found a PDF at ${new URL(pdfUrl).host}${lic.license ? ` (${lic.license})` : " (no licence stated)"}.`);
              return result;
            }
          }
        } catch (e) {
          tried(`Unpaywall: ${(e as Error).message}`);
        }
      }
    } else tried("Unpaywall: skipped, the work has no DOI.");

    // 3. arXiv: the preprint's PDF. arXiv's feed names no licence for it, so none is recorded.
    const arxiv = normalizeArxivId(work.arxiv);
    if (arxiv) {
      try {
        await paceHost("arxiv.org", 3000, opts);
        const bytes = await getBytes(`https://arxiv.org/pdf/${arxiv}`, opts);
        if (!bytes || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") tried(`arXiv: no PDF for ${arxiv}.`);
        else {
          await keep("arxiv", `arxiv-${slug(arxiv)}.pdf`, bytes, { license: "", licenseUrl: "" });
          tried(`arXiv: found the PDF of ${arxiv} (arXiv states no licence in its listing).`);
          return result;
        }
      } catch (e) {
        tried(`arXiv: ${(e as Error).message}`);
      }
    } else tried("arXiv: skipped, the work has no arXiv id.");
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Tries `fetchOpenFullText` for each work, one at a time (the services are asked politely, never in parallel). */
export async function fetchOpenFullTexts(lib: Library, workIds: number[], opts: FetchOptions = {}): Promise<FetchResult[]> {
  const out: FetchResult[] = [];
  for (const [i, id] of workIds.entries()) {
    opts.say?.(`${i + 1} of ${workIds.length}: ${lib.getWork(id)?.title.slice(0, 70) ?? id}`);
    out.push(await fetchOpenFullText(lib, id, { ...opts, say: undefined }));
  }
  return out;
}

export const sourceName = (s: FetchSource) => HOSTS[s];

// ---------- looking up a record ----------

const OPENALEX_FIELDS = "id,doi,title,publication_year,authorships,primary_location,cited_by_count,abstract_inverted_index,primary_topic,type,is_retracted,open_access";

/** The record of a DOI (from OpenAlex) or an arXiv id (from arXiv), or null when the service does not know it. Sends only that identifier. */
export async function lookupRecord(ref: { doi?: string; arxiv?: string }, opts: RequestOptions = {}): Promise<Work | null> {
  const doi = ref.doi ? normalizeDoi(ref.doi) : "";
  if (doi) {
    const key = resolveKey("OPENALEX_API_KEY");
    const w = await getJson<OaWork>(`https://api.openalex.org/works/doi:${doi}?select=${OPENALEX_FIELDS}${key ? `&api_key=${encodeURIComponent(key)}` : ""}`, opts);
    const work = w ? fromOpenAlex(w, "library") : null;
    return work?.title ? work : null;
  }
  const arxiv = ref.arxiv ? normalizeArxivId(ref.arxiv) : "";
  if (arxiv) {
    await paceHost("export.arxiv.org", 3000, opts);
    const feed = await getText(`${ARXIV}?id_list=${encodeURIComponent(arxiv)}&max_results=1`, opts);
    return (feed ? fromArxiv(feed, "library")[0] : undefined) ?? null;
  }
  return null;
}

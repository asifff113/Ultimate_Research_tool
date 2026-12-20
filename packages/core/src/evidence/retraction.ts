// Retraction status. Two places supply it:
//   1. The search record: OpenAlex `is_retracted`, PubMed's "Retracted Publication" type and Europe PMC's retraction type
//      set `Work.retracted` while searching (a merged record is retracted if any source says so).
//   2. Crossref update notices, only when the user asks (`crossref`): the work's record lists `updated-by` notices
//      of type retraction, withdrawal, removal or partial retraction. This sends the DOIs of the papers to api.crossref.org.

import { CROSSREF } from "../refcheck.ts";
import { getJson, normalizeDoi, wait, type RequestOptions } from "../scholar.ts";

const NOTICES = new Set(["retraction", "withdrawal", "removal", "partial_retraction"]);

interface CrossrefRecord {
  message?: { title?: string[]; "updated-by"?: { type?: string; DOI?: string; label?: string }[] };
}

/** The retraction notice Crossref holds for a DOI, as a sentence, or "" when it has none. Throws when Crossref cannot be reached. */
export async function crossrefRetraction(doi: string, opts: RequestOptions = {}): Promise<string> {
  const d = normalizeDoi(doi);
  if (!d) return "";
  const r = await getJson<CrossrefRecord>(`${CROSSREF}/works/${encodeURIComponent(d)}`, opts);
  const notice = r?.message?.["updated-by"]?.find((u) => u.type && NOTICES.has(u.type));
  if (notice) return `Crossref lists a ${notice.label?.toLowerCase() ?? notice.type!.replace("_", " ")} notice${notice.DOI ? ` (doi:${notice.DOI})` : ""}.`;
  if (/^\s*(?:retracted|withdrawn)\b/i.test(r?.message?.title?.[0] ?? "")) return "Crossref's title marks this work as retracted.";
  return "";
}

/** Asks Crossref about each DOI, one at a time. Returns the notice per DOI that has one, and the DOIs it could not check. */
export async function crossrefRetractions(dois: string[], opts: RequestOptions & { say?: (s: string) => void } = {}): Promise<{ found: Map<string, string>; failed: string[] }> {
  const found = new Map<string, string>();
  const failed: string[] = [];
  for (const [i, doi] of dois.entries()) {
    opts.say?.(`Checking retraction notices at Crossref: ${i + 1} of ${dois.length}`);
    try {
      const n = await crossrefRetraction(doi, opts);
      if (n) found.set(doi, n);
    } catch {
      failed.push(doi);
    }
    if (i < dois.length - 1) await wait(opts.pause ?? 150);
  }
  return { found, failed };
}

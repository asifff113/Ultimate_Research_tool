import { normalizeArxivId, normalizeDoi, normalizePmid, squashTitle, titleSimilarity } from "../scholar.ts";
import type { Work } from "./types.ts";

function conflictingIds(a: Work, b: Work): boolean {
  if (a.doi && b.doi && normalizeDoi(a.doi) !== normalizeDoi(b.doi)) return true;
  if (a.arxiv && b.arxiv && normalizeArxivId(a.arxiv) !== normalizeArxivId(b.arxiv)) return true;
  if (a.pmid && b.pmid && normalizePmid(a.pmid) !== normalizePmid(b.pmid)) return true;
  return false;
}

function sameTitleAndYear(a: Work, b: Work): boolean {
  const sa = squashTitle(a.title);
  const sb = squashTitle(b.title);
  if (!sa || !sb) return false;
  const exact = sa === sb;
  const similar = exact || (sa.length >= 8 && sb.length >= 8 && titleSimilarity(a.title, b.title) >= 0.85);
  if (!similar) return false;
  const ya = Number(a.year);
  const yb = Number(b.year);
  if (a.year && b.year && ya > 0 && yb > 0) return Math.abs(ya - yb) <= 2;
  return exact;
}

function findTwin(out: Work[], w: Work): Work | undefined {
  if (w.doi) {
    const doi = normalizeDoi(w.doi);
    const byDoi = out.find((x) => x.doi && normalizeDoi(x.doi) === doi);
    if (byDoi) return byDoi;
  }
  if (w.arxiv) {
    const arxiv = normalizeArxivId(w.arxiv);
    const byArxiv = out.find((x) => x.arxiv && normalizeArxivId(x.arxiv) === arxiv);
    if (byArxiv) return byArxiv;
  }
  if (w.pmid) {
    const pmid = normalizePmid(w.pmid);
    const byPmid = pmid ? out.find((x) => x.pmid && normalizePmid(x.pmid) === pmid) : undefined;
    if (byPmid) return byPmid;
  }
  if (w.title) {
    return out.find((x) => !conflictingIds(x, w) && sameTitleAndYear(x, w));
  }
  return undefined;
}

/** One entry per work: merges on DOI, then arXiv id, then PMID, then title similarity + year. */
export function mergeWorks(found: Work[]): Work[] {
  const out: Work[] = [];
  for (const w of found) {
    const twin = findTwin(out, w);
    if (!twin) {
      out.push({
        ...w,
        authors: [...w.authors],
        sources: [...w.sources],
        foundBy: [...w.foundBy],
        ...(w.fieldsOfStudy ? { fieldsOfStudy: [...w.fieldsOfStudy] } : {}),
      });
      continue;
    }
    twin.sources = [...new Set([...twin.sources, ...w.sources])];
    twin.foundBy = [...new Set([...twin.foundBy, ...w.foundBy])];
    if (!twin.authors.length && w.authors.length) twin.authors = [...w.authors];
    for (const k of ["doi", "arxiv", "venue", "abstract", "openAccess", "topic", "year", "type", "url"] as const) twin[k] ||= w[k];
    for (const k of ["pmid", "pmcid", "s2", "oaUrl", "oaLicence"] as const) if (!twin[k] && w[k]) twin[k] = w[k];
    if (w.fieldsOfStudy?.length) twin.fieldsOfStudy = [...new Set([...(twin.fieldsOfStudy ?? []), ...w.fieldsOfStudy])];
    twin.citations = Math.max(twin.citations, w.citations);
    twin.retracted ||= w.retracted;
  }
  return out;
}

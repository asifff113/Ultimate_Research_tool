import { resolveKey } from "../llm.ts";
import { getJson, normalizeDoi, type RequestOptions } from "../scholar.ts";
import type { Work } from "./types.ts";

export const UNPAYWALL = "https://api.unpaywall.org/v2";

interface UnpaywallOaLocationRaw {
  url?: string | null;
  url_for_pdf?: string | null;
  url_for_landing_page?: string | null;
  license?: string | null;
  version?: string | null;
  host_type?: string | null;
  is_best?: boolean | null;
}

interface UnpaywallResponse {
  doi?: string;
  is_oa?: boolean;
  oa_status?: string;
  best_oa_location?: UnpaywallOaLocationRaw | null;
}

export interface UnpaywallLocation {
  pdfUrl: string;
  url: string;
  landingUrl: string;
  licence: string;
  version: string;
  hostType: string;
  isBest: boolean;
}

export interface UnpaywallLookup {
  doi: string;
  isOa: boolean;
  oaStatus: string;
  best: UnpaywallLocation | null;
  note?: string;
}

export const MISSING_UNPAYWALL_EMAIL_NOTE =
  "Unpaywall skipped: save your email as UNPAYWALL_EMAIL in keys (~/.urt/keys.json or environment) to look up open-access locations.";

export async function lookupUnpaywall(doi: string, opts: RequestOptions = {}): Promise<UnpaywallLookup> {
  const cleanDoi = normalizeDoi(doi);
  const email = resolveKey("UNPAYWALL_EMAIL")?.trim();
  if (!email) {
    return { doi: cleanDoi, isOa: false, oaStatus: "", best: null, note: MISSING_UNPAYWALL_EMAIL_NOTE };
  }
  if (!cleanDoi) {
    return { doi: "", isOa: false, oaStatus: "", best: null, note: "Unpaywall skipped: no DOI provided." };
  }
  const url = `${UNPAYWALL}/${encodeURIComponent(cleanDoi)}?email=${encodeURIComponent(email)}`;
  const r = await getJson<UnpaywallResponse>(url, opts);
  if (!r) return { doi: cleanDoi, isOa: false, oaStatus: "", best: null };
  const loc = r.best_oa_location;
  const best: UnpaywallLocation | null = loc
    ? {
        pdfUrl: loc.url_for_pdf?.trim() ?? "",
        url: loc.url?.trim() || loc.url_for_pdf?.trim() || loc.url_for_landing_page?.trim() || "",
        landingUrl: loc.url_for_landing_page?.trim() ?? "",
        licence: loc.license?.trim() ?? "",
        version: loc.version?.trim() ?? "",
        hostType: loc.host_type?.trim() ?? "",
        isBest: Boolean(loc.is_best ?? true),
      }
    : null;
  return {
    doi: r.doi ? normalizeDoi(r.doi) : cleanDoi,
    isOa: Boolean(r.is_oa),
    oaStatus: r.oa_status ?? "",
    best,
  };
}

/** Enriches works that have DOIs with Unpaywall's best open-access URL and licence; skips cleanly without UNPAYWALL_EMAIL. */
export async function enrichWithUnpaywall(works: Work[], opts: RequestOptions = {}): Promise<{ works: Work[]; note?: string }> {
  const email = resolveKey("UNPAYWALL_EMAIL")?.trim();
  if (!email) return { works, note: MISSING_UNPAYWALL_EMAIL_NOTE };

  const out: Work[] = [];
  for (const w of works) {
    if (!w.doi || (w.oaUrl && w.oaLicence)) {
      out.push(w);
      continue;
    }
    const res = await lookupUnpaywall(w.doi, opts);
    if (!res.best) {
      out.push(w);
      continue;
    }
    const oaUrl = w.oaUrl || res.best.pdfUrl || res.best.url;
    const oaLicence = w.oaLicence || res.best.licence;
    out.push({
      ...w,
      openAccess: w.openAccess || oaUrl,
      ...(oaUrl ? { oaUrl } : {}),
      ...(oaLicence ? { oaLicence } : {}),
      sources: [...new Set([...w.sources, "unpaywall"])],
    });
  }
  return { works: out };
}

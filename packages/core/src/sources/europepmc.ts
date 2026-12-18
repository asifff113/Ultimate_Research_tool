import { getJson, getText, normalizeDoi, normalizePmcid, normalizePmid, type RequestOptions } from "../scholar.ts";
import { decodeXmlEntities, tidyText, type Work } from "./types.ts";

export const EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest";

export interface EpmcResult {
  id?: string;
  source?: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title?: string;
  authorString?: string;
  authorList?: {
    author?: { fullName?: string; firstName?: string; lastName?: string }[];
  };
  journalInfo?: { journal?: { title?: string; medlineAbbreviation?: string } };
  bookOrReportDetails?: { publisher?: string };
  pubYear?: string;
  abstractText?: string;
  citedByCount?: number;
  pubTypeList?: { pubType?: string[] };
  isOpenAccess?: string;
  fullTextUrlList?: {
    fullTextUrl?: {
      availability?: string;
      availabilityCode?: string;
      documentStyle?: string;
      site?: string;
      url?: string;
    }[];
  };
}

export interface FullTextSection {
  heading: string;
  paragraphs: string[];
}

export interface FullTextPaper {
  pmcid: string;
  title: string;
  sections: FullTextSection[];
}

export function fromEuropePmc(r: EpmcResult, label = "europepmc"): Work {
  const doi = r.doi ? normalizeDoi(r.doi) : "";
  const pmid = r.pmid ? normalizePmid(r.pmid) || undefined : undefined;
  const pmcid = r.pmcid ? normalizePmcid(r.pmcid) || undefined : undefined;
  const listAuthors = (r.authorList?.author ?? [])
    .map((a) => a.fullName?.trim() || [a.firstName, a.lastName].filter(Boolean).join(" ").trim())
    .filter(Boolean);
  const authors = listAuthors.length
    ? listAuthors
    : (r.authorString ?? "")
        .split(/\s*,\s*/)
        .map((a) => a.replace(/\.$/, "").trim())
        .filter(Boolean);

  const oaUrls = (r.fullTextUrlList?.fullTextUrl ?? []).filter((u) => u.availabilityCode === "OA" || /open access/i.test(u.availability ?? ""));
  const oaUrl =
    oaUrls.find((u) => u.documentStyle === "pdf")?.url?.trim() ||
    oaUrls[0]?.url?.trim() ||
    (r.isOpenAccess === "Y" && pmcid ? `https://europepmc.org/articles/${pmcid}` : "");

  const id = doi ? `doi:${doi}` : pmid ? `pmid:${pmid}` : pmcid ? `pmcid:${pmcid}` : `europepmc:${r.source ?? "MED"}:${r.id ?? ""}`;
  const url = doi
    ? `https://doi.org/${doi}`
    : pmcid
      ? `https://europepmc.org/articles/${pmcid}`
      : pmid
        ? `https://europepmc.org/article/MED/${pmid}`
        : "";

  return {
    id,
    title: tidyText(r.title ?? ""),
    authors,
    year: r.pubYear ? String(r.pubYear).slice(0, 4) : "",
    venue: tidyText(r.journalInfo?.journal?.title ?? r.journalInfo?.journal?.medlineAbbreviation ?? r.bookOrReportDetails?.publisher ?? ""),
    doi,
    arxiv: "",
    url,
    abstract: tidyText(r.abstractText ?? "").slice(0, 2500),
    citations: typeof r.citedByCount === "number" ? r.citedByCount : -1,
    type: r.pubTypeList?.pubType?.[0] ?? "",
    topic: "",
    retracted: (r.pubTypeList?.pubType ?? []).some((t) => /retract/i.test(t)),
    openAccess: oaUrl,
    sources: ["europepmc"],
    foundBy: [label],
    ...(pmid ? { pmid } : {}),
    ...(pmcid ? { pmcid } : {}),
    ...(oaUrl ? { oaUrl } : {}),
  };
}

export async function searchEuropePmc(query: string, label = "europepmc", limit = 20, opts: RequestOptions = {}): Promise<Work[]> {
  const pageSize = Math.min(1000, Math.max(1, limit));
  const url = `${EUROPE_PMC}/search?query=${encodeURIComponent(query)}&resultType=core&format=json&pageSize=${pageSize}`;
  const r = await getJson<{ resultList?: { result?: EpmcResult[] } }>(url, opts);
  return (r?.resultList?.result ?? []).map((x) => fromEuropePmc(x, label)).filter((w) => w.id && w.title);
}

const SKIP_CONTAINERS = new Set(["fig", "table-wrap", "boxed-text", "fn-group", "ref-list", "glossary"]);
const cleanCaptured = (raw: string) => decodeXmlEntities(raw).replace(/\s+/g, " ").trim();

/** Scans a JATS XML fragment for `<sec>`, `<title>`, and `<p>` elements without retaining raw XML. */
function scanJatsSections(fragment: string, fallbackHeading: string): FullTextSection[] {
  const sections: FullTextSection[] = [];
  const secStack: FullTextSection[] = [];
  const looseParagraphs: string[] = [];
  let skipDepth = 0;
  let capture: { kind: "title" | "p"; text: string } | null = null;

  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([a-zA-Z0-9:_-]+)(?:\s[^>]*)?(\/?)>/g;
  let last = 0;
  for (const m of fragment.matchAll(tokenRe)) {
    const idx = m.index ?? 0;
    if (capture && skipDepth === 0 && idx > last) capture.text += fragment.slice(last, idx);
    last = idx + m[0].length;

    if (m[1] !== undefined) {
      if (capture && skipDepth === 0) capture.text += m[1];
      continue;
    }
    const closing = m[2] === "/";
    const tag = (m[3] ?? "").toLowerCase();
    const selfClosing = m[4] === "/";
    if (!tag) continue;

    if (SKIP_CONTAINERS.has(tag) && !selfClosing) {
      skipDepth = closing ? Math.max(0, skipDepth - 1) : skipDepth + 1;
      continue;
    }
    if (skipDepth > 0) continue;

    if (selfClosing) {
      if (capture && (tag === "break" || tag === "br")) capture.text += " ";
      continue;
    }
    if (tag === "sec") {
      if (!closing) {
        const sec: FullTextSection = { heading: "", paragraphs: [] };
        secStack.push(sec);
        sections.push(sec);
      } else if (secStack.length) {
        secStack.pop();
      }
      continue;
    }
    if (tag === "title" && !closing && !capture && secStack.length && !secStack.at(-1)!.heading) {
      capture = { kind: "title", text: "" };
      continue;
    }
    if (tag === "title" && closing && capture?.kind === "title") {
      const heading = cleanCaptured(capture.text);
      if (heading && secStack.length) secStack.at(-1)!.heading = heading;
      capture = null;
      continue;
    }
    if (tag === "p" && !closing && !capture) {
      capture = { kind: "p", text: "" };
      continue;
    }
    if (tag === "p" && closing && capture?.kind === "p") {
      const text = cleanCaptured(capture.text);
      if (text) {
        if (secStack.length) secStack.at(-1)!.paragraphs.push(text);
        else looseParagraphs.push(text);
      }
      capture = null;
    }
  }
  const out = sections.filter((s) => s.paragraphs.length > 0);
  if (looseParagraphs.length) out.unshift({ heading: fallbackHeading, paragraphs: looseParagraphs });
  return out;
}

/** Parses Europe PMC full-text JATS XML into plain sections without retaining the XML. */
export function parseEuropePmcXml(xml: string, pmcid = ""): FullTextPaper {
  const titleMatch = /<article-title(?:\s[^>]*)?>([\s\S]*?)<\/article-title>/i.exec(xml);
  const title = titleMatch ? tidyText(titleMatch[1]!) : "";
  const sections: FullTextSection[] = [];

  const abstractMatch = /<abstract(?:\s[^>]*)?>([\s\S]*?)<\/abstract>/i.exec(xml);
  if (abstractMatch) {
    const absSections = scanJatsSections(abstractMatch[1]!, "Abstract");
    for (const s of absSections) {
      sections.push({
        heading: s.heading && s.heading !== "Abstract" ? `Abstract: ${s.heading}` : "Abstract",
        paragraphs: s.paragraphs,
      });
    }
  }

  const bodyMatch = /<body(?:\s[^>]*)?>([\s\S]*?)<\/body>/i.exec(xml);
  if (bodyMatch) {
    for (const s of scanJatsSections(bodyMatch[1]!, "Body")) {
      sections.push({ heading: s.heading || "Section", paragraphs: s.paragraphs });
    }
  }

  return { pmcid: pmcid ? normalizePmcid(pmcid) : "", title, sections };
}

/** Fetches open-access full-text JATS XML from Europe PMC and returns plain sections (discards the XML). */
export async function fetchEuropePmcFullText(pmcidOrWork: string | Pick<Work, "pmcid">, opts: RequestOptions = {}): Promise<FullTextPaper | null> {
  const raw = typeof pmcidOrWork === "string" ? pmcidOrWork : (pmcidOrWork.pmcid ?? "");
  const pmcid = normalizePmcid(raw);
  if (!pmcid) return null;
  const xml = await getText(`${EUROPE_PMC}/${encodeURIComponent(pmcid)}/fullTextXML`, opts);
  if (!xml) return null;
  return parseEuropePmcXml(xml, pmcid);
}

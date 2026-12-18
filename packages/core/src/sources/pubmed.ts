import { resolveKey } from "../llm.ts";
import { getJson, getText, normalizeDoi, normalizePmcid, normalizePmid, paceHost, type RequestOptions } from "../scholar.ts";
import { tidyText, type Work } from "./types.ts";

export const PUBMED = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

interface PubMedSummary {
  uid?: string;
  pubdate?: string;
  epubdate?: string;
  source?: string;
  fulljournalname?: string;
  title?: string;
  authors?: { name?: string }[];
  pubtype?: string[];
  articleids?: { idtype?: string; value?: string }[];
}

interface ESearchResult {
  esearchresult?: { idlist?: string[] };
}

interface ESummaryResult {
  result?: { uids?: string[]; [uid: string]: PubMedSummary | string[] | undefined };
}

export interface PubMedArticleExtra {
  abstract: string;
  pmcid?: string;
  doi?: string;
}

/** Extracts abstracts and primary article identifiers from PubMed EFetch XML, ignoring reference lists. */
export function parsePubMedAbstracts(xml: string): Map<string, PubMedArticleExtra> {
  const out = new Map<string, PubMedArticleExtra>();
  for (const m of xml.matchAll(/<PubmedArticle\b[^>]*>([\s\S]*?)<\/PubmedArticle>/g)) {
    const article = m[1]!;
    // Scope PMID to MedlineCitation header before <Article> so citation/comment PMIDs are ignored.
    const citationHead = /<MedlineCitation\b[^>]*>([\s\S]*?)<Article\b/.exec(article)?.[1] ?? "";
    const pmid = normalizePmid(/<PMID\b[^>]*>(\d+)<\/PMID>/.exec(citationHead)?.[1] ?? "");
    if (!pmid) continue;

    const abstractBlock = /<Abstract\b[^>]*>([\s\S]*?)<\/Abstract>/.exec(article)?.[1] ?? "";
    const parts: string[] = [];
    for (const seg of abstractBlock.matchAll(/<AbstractText\b([^>]*)>([\s\S]*?)<\/AbstractText>/g)) {
      const attrs = seg[1] ?? "";
      const text = tidyText(seg[2] ?? "");
      if (!text) continue;
      const label = /\bLabel="([^"]+)"/i.exec(attrs)?.[1]?.trim() ?? "";
      parts.push(label && !/^unlabelled$/i.test(label) ? `${label}: ${text}` : text);
    }
    const abstract = (parts.length ? parts.join(" ") : tidyText(abstractBlock)).slice(0, 2500);

    // Scope PubmedData identifiers to before <ReferenceList> so reference DOIs/PMCIDs do not leak in.
    const pubmedData = /<PubmedData\b[^>]*>([\s\S]*?)(?:<ReferenceList\b|<\/PubmedData>)/.exec(article)?.[1] ?? "";
    const idList = /<ArticleIdList>([\s\S]*?)<\/ArticleIdList>/.exec(pubmedData)?.[1] ?? "";
    let pmcid = "";
    let doi = "";
    for (const idMatch of idList.matchAll(/<ArticleId\b[^>]*IdType="([^"]+)"[^>]*>([\s\S]*?)<\/ArticleId>/gi)) {
      const kind = idMatch[1]!.toLowerCase();
      const val = tidyText(idMatch[2]!);
      if (kind === "pmc" && !pmcid) pmcid = normalizePmcid(val);
      if (kind === "doi" && !doi) doi = normalizeDoi(val);
    }
    out.set(pmid, { abstract, ...(pmcid ? { pmcid } : {}), ...(doi ? { doi } : {}) });
  }
  return out;
}

export function fromPubMed(summary: ESummaryResult | null, efetchXml: string | null, label = "pubmed"): Work[] {
  const uids = summary?.result?.uids ?? [];
  if (!uids.length) return [];
  const extras = efetchXml ? parsePubMedAbstracts(efetchXml) : new Map<string, PubMedArticleExtra>();
  const works: Work[] = [];
  for (const rawUid of uids) {
    const rec = summary?.result?.[rawUid];
    if (!rec || Array.isArray(rec)) continue;
    const pmid = normalizePmid(rec.uid ?? rawUid);
    if (!pmid) continue;
    const title = tidyText(rec.title ?? "");
    if (!title) continue;

    const extra = extras.get(pmid);
    const ids = rec.articleids ?? [];
    const doiRaw = ids.find((x) => x.idtype === "doi")?.value ?? extra?.doi ?? "";
    const doi = doiRaw ? normalizeDoi(doiRaw) : "";
    const pmcRaw = ids.find((x) => x.idtype === "pmc")?.value ?? extra?.pmcid ?? "";
    const pmcid = pmcRaw ? normalizePmcid(pmcRaw) : "";
    const year = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(rec.pubdate ?? rec.epubdate ?? "")?.[1] ?? "";
    const oaUrl = pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : "";
    const retracted = (rec.pubtype ?? []).some((t) => /retracted publication/i.test(t));

    works.push({
      id: doi ? `doi:${doi}` : `pmid:${pmid}`,
      title,
      authors: (rec.authors ?? []).map((a) => a.name?.trim() ?? "").filter(Boolean),
      year,
      venue: tidyText(rec.fulljournalname || rec.source || ""),
      doi,
      arxiv: "",
      url: doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      abstract: extra?.abstract ?? "",
      citations: -1,
      type: rec.pubtype?.[0] ?? "",
      topic: "",
      retracted,
      openAccess: oaUrl,
      sources: ["pubmed"],
      foundBy: [label],
      pmid,
      ...(pmcid ? { pmcid } : {}),
      ...(oaUrl ? { oaUrl } : {}),
    });
  }
  return works;
}

export async function searchPubMed(query: string, label = "pubmed", limit = 20, opts: RequestOptions = {}): Promise<Work[]> {
  const apiKey = resolveKey("NCBI_API_KEY")?.trim();
  const minInterval = apiKey ? 110 : 350;
  const auth = `tool=UltimateResearchTool${apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : ""}`;

  await paceHost("eutils.ncbi.nlm.nih.gov", minInterval, opts);
  const esearchUrl = `${PUBMED}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=${Math.min(100, Math.max(1, limit))}&retmode=json&sort=relevance&${auth}`;
  const found = await getJson<ESearchResult>(esearchUrl, opts);
  const ids = (found?.esearchresult?.idlist ?? []).map((id) => normalizePmid(id)).filter(Boolean);
  if (!ids.length) return [];

  await paceHost("eutils.ncbi.nlm.nih.gov", minInterval, opts);
  const esummaryUrl = `${PUBMED}/esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json&${auth}`;
  const summary = await getJson<ESummaryResult>(esummaryUrl, opts);

  await paceHost("eutils.ncbi.nlm.nih.gov", minInterval, opts);
  const efetchUrl = `${PUBMED}/efetch.fcgi?db=pubmed&id=${ids.join(",")}&retmode=xml&${auth}`;
  const xml = await getText(efetchUrl, opts);
  return fromPubMed(summary, xml, label);
}

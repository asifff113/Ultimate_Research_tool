import { getText, normalizeDoi, paceHost, type RequestOptions } from "../scholar.ts";
import { tidyText, xmlTag, type Work } from "./types.ts";

export const ARXIV = "https://export.arxiv.org/api/query";

export const arxivSearchQuery = (query: string) =>
  query
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((w) => `all:${encodeURIComponent(w)}`)
    .join("+AND+");

/** Reads arXiv's Atom feed. */
export function fromArxiv(feed: string, label: string): Work[] {
  return [...feed.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap((m) => {
    const e = m[1]!;
    const id = xmlTag(e, "id").replace(/^https?:\/\/arxiv\.org\/abs\//, "").replace(/v\d+$/, "");
    const title = xmlTag(e, "title");
    if (!id || !title || /^Error/.test(title)) return [];
    const doi = normalizeDoi(xmlTag(e, "arxiv:doi"));
    const oaUrl = `https://arxiv.org/pdf/${id}`;
    return [
      {
        id: doi ? `doi:${doi}` : `arxiv:${id}`,
        title,
        authors: [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((a) => tidyText(a[1]!)),
        year: xmlTag(e, "published").slice(0, 4),
        venue: xmlTag(e, "arxiv:journal_ref"),
        doi,
        arxiv: id,
        url: `https://arxiv.org/abs/${id}`,
        abstract: xmlTag(e, "summary").slice(0, 2500),
        citations: -1,
        type: "preprint",
        topic: /<arxiv:primary_category[^>]*term="([^"]+)"/.exec(e)?.[1] ?? "",
        retracted: false,
        openAccess: oaUrl,
        oaUrl,
        sources: ["arxiv"],
        foundBy: [label],
      },
    ];
  });
}

export async function searchArxiv(query: string, label = "arxiv", limit = 20, opts: RequestOptions = {}): Promise<Work[]> {
  // arXiv asks clients to wait a few seconds between requests.
  await paceHost("export.arxiv.org", 3000, opts);
  const terms = arxivSearchQuery(query);
  if (!terms) return [];
  const text = await getText(`${ARXIV}?search_query=${terms}&start=0&max_results=${limit}&sortBy=relevance`, opts);
  return text ? fromArxiv(text, label) : [];
}

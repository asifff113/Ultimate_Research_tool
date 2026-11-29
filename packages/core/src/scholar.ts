// Requests to scholarly databases (Crossref, OpenAlex, arXiv). The network is only used when the user asks
// for a lookup or a search. What leaves this computer is a title, DOI or search words, nothing else, with a
// plain client name as User-Agent.

export const USER_AGENT = "UltimateResearchTool/0.1";

export type Fetcher = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; headers: { get(name: string): string | null } }>;

export interface RequestOptions {
  fetcher?: Fetcher;
  /** Pause between retries and between requests, in ms (tests use 0). */
  pause?: number;
}

export const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** A polite GET: one at a time, retried when the service asks us to slow down. Returns null for "not found". */
export async function getText(url: string, opts: RequestOptions = {}): Promise<string | null> {
  const fetcher = opts.fetcher ?? (fetch as unknown as Fetcher);
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    let res: Awaited<ReturnType<Fetcher>>;
    try {
      res = await fetcher(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (attempt < 1) {
        await wait(opts.pause ?? 1000);
        continue;
      }
      const err = e as Error & { cause?: { code?: string } };
      throw new Error(`Could not reach ${host}: ${err.cause?.code ?? err.message}.`);
    }
    if (res.ok) return res.text();
    if (res.status === 404) return null;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const after = Number(res.headers.get("retry-after"));
      await wait(opts.pause ?? Math.min(20_000, after > 0 ? after * 1000 : 1500 * (attempt + 1)));
      continue;
    }
    throw new Error(`${host} answered HTTP ${res.status}${res.status === 429 ? " (too many requests: try again in a minute)" : ""}.`);
  }
}

export async function getJson<T>(url: string, opts: RequestOptions = {}): Promise<T | null> {
  const text = await getText(url, opts);
  return text === null ? null : (JSON.parse(text) as T);
}

export const normalizeDoi = (doi: string) =>
  doi
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .toLowerCase();

/** Titles compare by their words alone: case, punctuation and accents differ between databases. */
export const squashTitle = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/<[^>]+>/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Share of words two titles have in common (1 = the same title). */
export function titleSimilarity(a: string, b: string): number {
  const x = new Set(squashTitle(a).split(" ").filter(Boolean));
  const y = new Set(squashTitle(b).split(" ").filter(Boolean));
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

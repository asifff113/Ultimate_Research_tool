// Requests to scholarly databases (Crossref, OpenAlex, arXiv, Semantic Scholar, PubMed, Europe PMC, Unpaywall).
// The network is only used when the user asks for a lookup or a search. What leaves this computer is a title,
// DOI, identifier or search words, nothing else, with a plain client name as User-Agent.

export const USER_AGENT = "UltimateResearchTool/0.1";

export type FetchInit = {
  method?: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
};

export type Fetcher = (url: string, init: FetchInit) => Promise<{ ok: boolean; status: number; text(): Promise<string>; headers: { get(name: string): string | null }; /** Present on real responses; needed only for files (see `getBytes`). */ arrayBuffer?(): Promise<ArrayBuffer> }>;

export interface RequestOptions {
  fetcher?: Fetcher;
  /** Pause between retries and between requests, in ms (tests use 0). */
  pause?: number;
  /** Extra HTTP headers for the request (for example x-api-key). */
  headers?: Record<string, string>;
}

export const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

const lastHostRequest = new Map<string, number>();

/** Waits politely between consecutive requests to the same host, unless `opts.pause === 0` (used in tests). */
export async function paceHost(host: string, minIntervalMs: number, opts: RequestOptions = {}): Promise<void> {
  if (opts.pause === 0 || minIntervalMs <= 0) return;
  const prev = lastHostRequest.get(host);
  if (prev !== undefined) {
    const gap = opts.pause ?? Math.max(0, minIntervalMs - (Date.now() - prev));
    if (gap > 0) await wait(gap);
  }
  lastHostRequest.set(host, Date.now());
}

/** A polite HTTP request: retried when the service asks us to slow down. Returns null for "not found". */
async function request(url: string, opts: RequestOptions & { method?: string; body?: string } = {}): Promise<Awaited<ReturnType<Fetcher>> | null> {
  const fetcher = opts.fetcher ?? (fetch as unknown as Fetcher);
  const host = new URL(url).host;
  const headers: Record<string, string> = { "user-agent": USER_AGENT, ...(opts.headers ?? {}) };
  for (let attempt = 0; ; attempt++) {
    let res: Awaited<ReturnType<Fetcher>>;
    try {
      const init: FetchInit = {
        headers,
        signal: AbortSignal.timeout(30_000),
        ...(opts.method ? { method: opts.method } : {}),
        ...(opts.body !== undefined ? { body: opts.body } : {}),
      };
      res = await fetcher(url, init);
    } catch (e) {
      if (attempt < 1) {
        await wait(opts.pause ?? 1000);
        continue;
      }
      const err = e as Error & { cause?: { code?: string } };
      throw new Error(`Could not reach ${host}: ${err.cause?.code ?? err.message}.`);
    }
    if (res.ok) return res;
    if (res.status === 404) return null;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const after = Number(res.headers.get("retry-after"));
      await wait(opts.pause ?? Math.min(20_000, after > 0 ? after * 1000 : 1500 * (attempt + 1)));
      continue;
    }
    throw new Error(`${host} answered HTTP ${res.status}${res.status === 429 ? " (too many requests: try again in a minute)" : ""}.`);
  }
}

async function requestText(url: string, opts: RequestOptions & { method?: string; body?: string } = {}): Promise<string | null> {
  const res = await request(url, opts);
  return res ? res.text() : null;
}

/** A polite GET of a file (a PDF, say). Returns null for "not found", and refuses a file larger than `maxBytes` (default 50 MB). */
export async function getBytes(url: string, opts: RequestOptions & { maxBytes?: number } = {}): Promise<Buffer | null> {
  const res = await request(url, opts);
  if (!res) return null;
  const max = opts.maxBytes ?? 50_000_000;
  const declared = Number(res.headers.get("content-length"));
  if (declared > max) throw new Error(`${new URL(url).host}: the file is larger than ${Math.round(max / 1e6)} MB, so it was not downloaded.`);
  const data = res.arrayBuffer ? Buffer.from(await res.arrayBuffer()) : Buffer.from(await res.text(), "latin1");
  if (data.length > max) throw new Error(`${new URL(url).host}: the file is larger than ${Math.round(max / 1e6)} MB, so it was not kept.`);
  return data;
}

/** A polite GET: one at a time, retried when the service asks us to slow down. Returns null for "not found". */
export async function getText(url: string, opts: RequestOptions = {}): Promise<string | null> {
  return requestText(url, opts);
}

export async function getJson<T>(url: string, opts: RequestOptions = {}): Promise<T | null> {
  const text = await getText(url, opts);
  return text === null ? null : (JSON.parse(text) as T);
}

export async function postJson<T>(url: string, body: unknown, opts: RequestOptions = {}): Promise<T | null> {
  const text = await requestText(url, {
    ...opts,
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...(opts.headers ?? {}) },
  });
  return text === null ? null : (JSON.parse(text) as T);
}

export const normalizeDoi = (doi: string) =>
  doi
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .toLowerCase();

export const normalizeArxivId = (id: string) =>
  id
    .trim()
    .replace(/^https?:\/\/arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/^arxiv:\s*/i, "")
    .replace(/\.pdf$/i, "")
    .replace(/v\d+$/i, "")
    .toLowerCase();

export const normalizePmid = (id: string) => {
  const clean = id.trim().replace(/^pmid:\s*/i, "");
  return /^\d+$/.test(clean) ? clean : "";
};

export const normalizePmcid = (id: string) => {
  const clean = id.trim().replace(/^(?:pmcid|pmc):\s*/i, "").toUpperCase();
  if (/^PMC\d+$/.test(clean)) return clean;
  return /^\d+$/.test(clean) ? `PMC${clean}` : "";
};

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

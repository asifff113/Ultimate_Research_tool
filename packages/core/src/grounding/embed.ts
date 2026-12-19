// Optional embeddings. Off by default: nothing is embedded unless the user asks for it. The one implementation
// talks to Ollama on this computer, so no text leaves it. Without embeddings the library search is BM25 only.

import type { Fetcher } from "../scholar.ts";

export interface Embedder {
  /** Names the model. Vectors of different embedders are stored apart and never compared. */
  id: string;
  /** One vector per text, in the same order. */
  embed(texts: string[]): Promise<number[][]>;
}

export interface OllamaEmbedderOptions {
  /** An embedding model pulled into Ollama, for example "nomic-embed-text". */
  model: string;
  /** Where Ollama listens; the same setting as model.baseUrl for the Ollama provider. Must be this computer. */
  baseUrl?: string;
  /** For tests: replaces the network call. */
  fetcher?: Fetcher;
  timeoutSeconds?: number;
}

const isLocal = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url);

/** Embeds with Ollama's /api/embed. Refuses an address that is not on this computer. */
export function ollamaEmbedder(opts: OllamaEmbedderOptions): Embedder {
  const baseUrl = (opts.baseUrl ?? "http://localhost:11434").replace(/\/+$/, "").replace(/\/v1$/, "");
  if (!isLocal(baseUrl)) throw new Error("Embeddings are made with Ollama on this computer, so the address must be localhost.");
  if (!opts.model.trim()) throw new Error("Name an embedding model (for example nomic-embed-text).");
  const fetcher = opts.fetcher ?? (fetch as unknown as Fetcher);
  return {
    id: `ollama:${opts.model}`,
    async embed(texts) {
      if (!texts.length) return [];
      let res: Awaited<ReturnType<Fetcher>>;
      try {
        res = await fetcher(`${baseUrl}/api/embed`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: opts.model, input: texts }),
          signal: AbortSignal.timeout((opts.timeoutSeconds ?? 120) * 1000),
        });
      } catch (e) {
        const why = (e as Error & { cause?: { code?: string } }).cause?.code ?? (e as Error).message;
        throw new Error(`Could not reach Ollama at ${baseUrl}: ${why}.${why === "ECONNREFUSED" ? " Is it running?" : ""}`);
      }
      const body = await res.text();
      if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status} for the embedding model ${opts.model}: ${body.slice(0, 200)}`);
      let vectors: unknown;
      try {
        vectors = (JSON.parse(body) as { embeddings?: unknown }).embeddings;
      } catch {
        throw new Error("Ollama sent an answer that is not JSON.");
      }
      if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every((v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number" && Number.isFinite(x)))) {
        throw new Error(`Ollama did not return ${texts.length} vector(s) of numbers.`);
      }
      return vectors as number[][];
    },
  };
}

# Grounding and library search

The service under every tool that answers from your own papers: **ask your library**, the **extraction matrix**, the reader's **explain and compare**, the citation check. It does two jobs: it finds the right passages across the whole library, and it checks that every sentence a model writes is backed by words that are really in the work it is cited to.

**Nothing leaves your computer.** Search runs inside the library's own database file. The only optional part that talks to anything is the embedding step, which uses **Ollama on this same computer**, is **off by default**, and refuses any address that is not `localhost`.

## What it guarantees

**Grounded or dropped.** A model's sentence is kept only if

1. it names a work that is in the library (and not removed),
2. its quote is found in that work's stored text, or in its title and abstract (quotes copied from a PDF still match: curly quotes, dashes, line-end hyphens and spacing are folded; a quote may be shortened with "..."), and
3. every number in the sentence is in the paragraph that holds the quote.

Anything else is removed, and the answer says **why**, one reason per claim:

| Reason | Meaning |
|---|---|
| `quote-not-found` | the quote is not in that work |
| `wrong-work` | the quote is not in that work but **is** in another one (attribution drift: a true sentence cited to the wrong paper). The result names the work and paragraph it is really from |
| `number-not-in-passage` | the sentence has a number the passage lacks. The numbers are listed |
| `quote-too-short` | under 20 characters, too little to show anything |
| `unknown-work` | no such work, or it was removed |
| `no-sentence` | empty sentence |

The number check is plain code, no model. It allows the usual reformatting: `1,000` and `1000`, `.5` and `0.5`, `50%` and `0.5`, `5 percent`, a minus sign, and a number written as a word in the paper (`three` for 3). A number that only looks similar (`1,200` against `1,000`, `13` against `3`) is refused. Labels such as `Paper 01`, `Table 2`, `Figure 3` and `Study 4` are skipped.

Kept claims can carry **check: says more than its quote** when most of their content words are absent from the quoted text and its passage. Read the source to decide whether the claim is supported.

**Every hit can be quoted and traced.** A search result is a chunk of text with the ids of its paragraphs (`P4`, `P5`), their section and page, the file and work, and where it came from: `source`, `fetchedAt`, `license`, `licenseUrl` (empty when none was recorded). Whether full text may be quoted at all is for the tool to decide from that licence; the service never hides the fact that a licence is missing.

**Reproducible.** Each model run can be written to the run log (below).

## What is stored

Everything is in the library folder, nothing elsewhere:

| What | Where | Notes |
|---|---|---|
| Chunks | table `chunks` in `library.db` | runs of consecutive paragraphs of one file and one section, about 150 to 400 words, never across a section border. Rebuilt from the stored text whenever a file is attached or re-read, and removed with the file or work |
| Full-text index | table `chunks_fts` (SQLite FTS5) | ranked with BM25; word endings and accents are ignored (`practising` finds `practice`, `cafe` finds `café`) |
| Vectors | table `chunk_vectors` | only if you ask for embeddings |
| Run log | `library/runs.jsonl` | one line per model run |

Removing a work hides its chunks from search without deleting them; restoring it, or adding the same work again, brings them back. A library made before this existed is indexed the first time it is searched (`rebuildSearchIndex()` builds it again from the stored text on demand).

## Search

A search is a list of words, not a query language. Only letters and digits are used, each word is put in quotes before it reaches the index, and the words are combined so that a long question still finds the passages that answer most of it, with the most and rarest words first. So `AND`, `NOT`, `*`, `:` and quotation marks typed by a user are plain characters and cannot break or change the search.

## Optional embeddings (local, off by default)

Words that mean the same but are spelled differently ("overnight rest" and "sleep") are missed by BM25. If you run Ollama on this computer, you can make vectors for the library with an embedding model, once, on request. The default is `embeddinggemma` (about 300M parameters, fits an 8 GB GPU; `ollama pull embeddinggemma`); any other Ollama embedding model can be named. Searches then combine the BM25 ranking and the vector ranking (reciprocal rank fusion). Vectors are stored per model and are never mixed between models. Without them, search is BM25 only and nothing else changes.

## The run log

`library/runs.jsonl` gets one JSON line per model run: id (shown to the user with the answer), time, tool, provider and model, temperature, the full prompt and its hash (so the run can be repeated exactly), the query, the ids of the chunks shown to the model, and the claims kept and dropped with their reasons. It holds your questions and the passages shown to the model, so it stays in the library folder with the rest of your data.

## For developers

```ts
import { openLibrary, groundClaims, recordRun, ollamaEmbedder } from "./packages/core/src/index.ts";

const lib = openLibrary(workspace);
const hits = lib.search("does spacing help recall", { limit: 8, licensed: "open" });   // ranked chunks
// … show hits[i].passages to a model, ask for { sentence, workId, quote, passage } claims …
const grounded = groundClaims(lib, claims);        // kept, or dropped with a reason
recordRun(lib, { tool: "ask-library", provider, model, temperature: 0, prompt, query, chunks: hits.map((h) => h.chunkId), claims: grounded });

// optional, local:
const embedder = ollamaEmbedder(); // embeddinggemma; or ollamaEmbedder({ model: "nomic-embed-text" })
await lib.embedChunks(embedder);
const better = await lib.searchHybrid("overnight rest", embedder);
```

The code is in `packages/core/src/grounding/` and `packages/core/src/library/search.ts`; tests are in `packages/core/test/grounding/` and `packages/core/test/library/search.test.ts`.

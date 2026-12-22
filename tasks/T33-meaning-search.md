# T33: Search by meaning, for the user

**Suggested tool:** Claude Code Sonnet. Fallback: Codex.
**Branch:** `task/T33` from `origin/dev`, in its own worktree. **Start after T31 is merged** (both change Ask and the matrix).
**Needs:** the owner has run `ollama pull embeddinggemma`. Do not pull it yourself.
**Owns:**
- `packages/core/src/library/search.ts`, `packages/core/src/grounding/embed.ts` and their tests;
- the `library` files in `packages/cli/` (command, routes, screen, MCP tool) and `packages/cli/test/library.test.ts`;
- only the search calls in `ask-library/index.ts` and `matrix/extract.ts`, with their tests;
- `benchmarks/research/meaning-search/` (new); `docs/tools/library.md`, `ask-library.md`, `matrix.md`, `grounding.md`.

## Why
T10 built local embeddings and a search that fuses them with word search. Nothing calls them: no command, screen or tool can turn them on. So "poor sleepers" does not find "short sleep duration".

## Read first
`docs/tools/grounding.md`, `library/search.ts` (`embedChunks`, `missingVectors`, `queryVector`, the `vector` option of `search`), `grounding/embed.ts`.

## Do
1. **Turn it on.** `urt library embed [--model embeddinggemma]` makes the missing vectors, shows progress and can be stopped and continued. `urt library embed --off` turns it off and keeps the vectors. The choice is stored per workspace. The default stays off.
2. **On the Library screen:** a switch "Search by meaning (local, needs Ollama)", how many passages are ready, and a button to make the missing ones. New papers show as missing; nothing is embedded unasked.
3. **Use it** in Library search, Ask and the matrix when it is on. If Ollama is not running or vectors are missing, use word search and say so in one line. It never fails the request.
4. **Say how it searched:** the run log and the coverage line name the embedding model, or "words only".
5. **Measure it.** On the first corpus, write 20 queries that avoid the papers' own words, before you run anything. Compare word search with fused search: right paper first, right paper in the top 3, right passage in the top 5. Also run the 10 queries of `trial-wave2/scripts/run-search.ts`, which word search already gets right, to see whether fusing makes them worse.
6. **Time it** on 20,000 made-up chunks: one query, and the total embedding time estimated from a sample.

Tests use a fake embedder, never Ollama.

## Done when
- the switch works from the command and the screen, and turning it off gives exactly today's results;
- the report has the comparison, including any query that got worse, and a clear advice to keep the default off or change it;
- `pnpm test` and `pnpm typecheck` pass.

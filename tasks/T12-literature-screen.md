# T12: Literature search: the new sources on screen, related papers, and "add to library"

**Suggested tool:** Puku AI 2.8 or Codex (it runs commands; this is mostly screen work on an existing tool). Fallback: Claude Code Sonnet.
**Branch:** `task/T12` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/cli/web/tools/literature.js`, `packages/cli/src/routes/literature.ts`, `packages/cli/src/commands/literature.ts`;
- `packages/cli/src/mcp-tools/literature.ts` (new);
- `packages/core/src/literature.ts` (add only);
- `packages/core/src/sources/openalex.ts` (add only: references, cited-by and related works);
- their tests;
- `docs/tools/literature.md` (new or extend).

**Does not touch** `packages/core/src/library/**` (T10 and T11), `scholar.ts`, or any other tool's files.

## Why
T04 added Semantic Scholar, PubMed, Europe PMC, Unpaywall and a search log to the engine, but the screen still offers only OpenAlex and arXiv, and a found paper cannot go into the library. Elicit and ResearchRabbit win on "start from one good paper and find its neighbours"; this task gives us that.

## Read first
- `docs/tools/README.md`, `docs/tools/sources.md`, `docs/PLATFORM-PLAN.md` section 9: OpenAlex is the backbone, Semantic Scholar is optional and only with the user's own key, coverage is shown with each result, and "not found" is phrased as "not in the databases searched on <date>".
- `literature.ts` (`SOURCES`, `defaultSources`, `searchLiterature`, reading list), `sources/` (each adapter, `log.ts`, `merge.ts`, `semanticscholar.ts` recommendations, citations and references), `routes/literature.ts`, `web/tools/literature.js`, `commands/literature.ts`.
- `library/index.ts`: `openLibrary(workspace)` and `addWork` (use them as they are; do not edit the library).

## Do
1. **Sources on screen**: a source picker with OpenAlex, arXiv, PubMed, Europe PMC, and Semantic Scholar. Semantic Scholar is shown as "needs your free key" and disabled when no key is saved. Each result shows which sources found it, and each search shows its coverage line (sources, date, how many results each returned, any that failed and why).
2. **Search log**: the screen shows the search log of the workspace (`readSearchLog`) and can export it with `renderSearchLog`, for a methods section.
3. **Related papers** for one result. Add `getOpenAlexReferences`, `getOpenAlexCitedBy` and `getOpenAlexRelated` (`referenced_works`, `cites:` filter, `related_works`) in `sources/openalex.ts`, with the same `RequestOptions` and polite headers. With the user's Semantic Scholar key, recommendations and S2 citations (with contexts) are added and labelled as such. Results merge with `mergeWorks` and show why each appeared: "cited by X", "cites X", "related to X". Add a "snowball" action: the references and citations of several kept papers at once, ranked by how many of them point to each paper.
4. **Open access**: a badge for results with an open-access URL. When the user has set an Unpaywall email, a button checks the selected results with `enrichWithUnpaywall`.
5. **Add to library**: a button on a result and on the reading list adds works to the workspace library with `openLibrary(...).addWork`, with `source` set to the database it came from and `fetchedAt` set. Say how many were added and how many merged with works already there. Also in the command: `urt search --library 1,3`.
6. **MCP** (`mcp-tools/literature.ts`): `literature_search` (topic, sources) and `literature_related` (an id; references, citations or related).
7. **Tests**: the three OpenAlex functions with a mocked `fetcher` and hand-written JSON; the route for related papers; add to library (on a temporary workspace: added versus merged); the command's new flag. Existing literature tests pass unchanged.
8. `docs/tools/literature.md`: sources, related papers, and what leaves the computer (the search words, and the ids of the papers you expand).

## Done when
- `pnpm urt serve papers`: a search with PubMed and Europe PMC ticked works live, related papers of one result load, and a result goes into the library. Check it live once and write what you saw in the report;
- Semantic Scholar is never called without the user's key, unless the user picked it by name in the command;
- `pnpm test` and `pnpm typecheck` pass.

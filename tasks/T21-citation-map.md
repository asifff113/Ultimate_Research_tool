# T21: Citation map, and the graph layout other tools reuse

**Suggested tool:** Claude Code Sonnet. Fallback: Codex.
**Branch:** `task/T21` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/graph/` (new: a graph model and layout shared with T24), `packages/core/test/graph/` (new);
- `packages/core/src/citation-map/` (new), `packages/core/test/citation-map/` (new);
- `packages/cli/web/tools/citation-map.js`, `packages/cli/src/routes/citation-map.ts`, `packages/cli/src/commands/citation-map.ts` (all new);
- the `citation-map` entry in `tools.ts` (status `beta`), its `export *` lines in `packages/core/src/index.ts`;
- `docs/tools/citation-map.md` (new).

Shared test lists: add only your own names; the coordinator resolves conflicts.

## Why
ResearchRabbit and Connected Papers show maps, but not where the edges come from or what was left out. Ours is built from OpenAlex (CC0), states its coverage, and points to papers often cited together with yours that are not in your library yet.

## Decision already made
No graph dependency (no Cytoscape.js). The layout is computed in core (deterministic: fixed seed, same input gives the same positions) and the screen draws plain SVG. T24 (bibliometrics) reuses `core/src/graph/`, so keep its API small and documented.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Citation map, citation check, bibliometrics"; section 10 (graph view).
- `sources/openalex.ts` (`getOpenAlexReferences`, `getOpenAlexCitedBy`, `openAlexRef`), `scholar.ts` (polite requests, `fetcher`), `library/index.ts`.
- `diagram-layout.ts` and `svg.ts` for how the app lays out and draws today.

## Do
1. **Graph model** (`graph/`): nodes with id, label, group and weight; weighted edges; a force-directed layout (seeded, a fixed number of iterations, nodes kept apart) and a simple layered layout by year; clustering by connected components and a simple modularity method. Pure functions, tested.
2. **Map**: from 1-20 seed works (DOIs, library works, or a search), fetch references and citing works from OpenAlex, with a cap per seed (default 50 each) shown in the coverage line. Compute co-citation (two works cited together by the same paper) and bibliographic coupling (two works that share references), with counts.
3. **"Often cited together, not in your library"**: works with the highest co-citation with the seeds that are not in the library, with the count and the seeds they connect to.
4. **Timeline**: works by year, seeds marked.
5. **Cache** fetched lists under `<workspace>/library/citation-map/cache/` with `fetched_at`, so a re-open does not fetch again; a refresh button fetches again.
6. **Screen**: the graph (zoom, pan, click a node for its details and "add to library"), node size by citations or co-citation count, colour by cluster or year, filters, the list view of the same data, and export to CSV (nodes, edges) and SVG. **Command** `urt citation-map build|show|export`.
7. **Tests** with a mocked fetcher: co-citation and coupling counts on a hand-made graph; the cap; the "not in your library" list; the layout is the same twice and keeps nodes apart.
8. `docs/tools/citation-map.md`: where edges come from, the caps, the graph API for other tools, and what leaves the computer.

## Done when
- a seed gives a map with stated coverage, and the same input gives the same picture;
- the "not in your library" list is right on the tests;
- the screen works by hand against live OpenAlex; `pnpm test` and `pnpm typecheck` pass.

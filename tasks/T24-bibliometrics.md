# T24: Bibliometrics

**Suggested tool:** Puku AI 2.8 or Codex. Fallback: Claude Code Sonnet.
**Branch:** `task/T24` from `origin/dev` **after T21 is merged** (it reuses `core/src/graph/`), in its own worktree.
**Owns:**
- `packages/core/src/bibliometrics/` (new), `packages/core/test/bibliometrics/` (new);
- `packages/cli/web/tools/bibliometrics.js`, `packages/cli/src/routes/bibliometrics.ts`, `packages/cli/src/commands/bibliometrics.ts` (all new);
- the `bibliometrics` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/bibliometrics.md` (new).

Does not touch `core/src/graph/` (T21 owns it). If the graph API lacks something, write it in your own folder and say so in your report.

## Why
VOSviewer makes good maps but is a separate desktop program with its own file formats. Ours works on a search or the library, shows the counting method, and exports to formats VOSviewer and Gephi read.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "Citation map, citation check, bibliometrics".
- `docs/tools/citation-map.md` and `core/src/graph/` (T21: model, layout, clusters).
- `sources/openalex.ts`, `library/index.ts`.

## Do
1. **Inputs**: the library (or a collection or tag), or a saved search. For author identity and keywords, fetch OpenAlex records (authorships with author ids, concepts or topics, keywords) with a cap and a coverage line; cache them with `fetched_at`.
2. **Maps**: co-authorship (authors as nodes, papers in common as weights, OpenAlex author ids to tell people apart), keyword co-occurrence (author keywords where present, OpenAlex topics otherwise, with a user synonym list and a minimum count), and citations by year (a chart). Counting is full or fractional, chosen by the user and stated.
3. **Tables**: top authors, venues, keywords, institutions and countries, with counts.
4. **Export**: nodes and edges CSV, GraphML (Gephi), and the VOSviewer map and network text files; SVG of the map.
5. **Screen**: pick the input, the map type and thresholds; the map (reusing T21's layout), the tables, and export. **Command** `urt bibliometrics coauthors|keywords|by-year|export`.
6. **Tests** with a mocked fetcher and hand-made records: full and fractional counts; synonyms merge; thresholds; the export formats parse.
7. `docs/tools/bibliometrics.md`: counting methods, coverage, and what leaves the computer.

## Done when
- counts match hand counts; exports open in their target format (check one by hand if you can);
- `pnpm test` and `pnpm typecheck` pass.

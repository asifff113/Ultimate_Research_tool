# Citation map

Start from 1 to 20 papers (the **seeds**). The map shows what they cite, what cites them, how the papers tie together, a timeline, and a list of papers that are often cited together with yours but are not in your library yet. Unlike other map tools it says where every edge comes from and what was left out.

**What leaves your computer:** DOIs, PMIDs, arXiv ids, OpenAlex ids and, if you use "search", your search words, sent to `api.openalex.org` (and nothing else, with the client name `UltimateResearchTool/0.1`). Nothing is sent to any model: the tool needs none. If you set `OPENALEX_API_KEY` it is sent as OpenAlex asks. Showing a map you already built, changing the filters and exporting need no network at all. The data is from OpenAlex, which publishes it under CC0.

## Where the edges come from

Everything comes from OpenAlex's lists of references. For each seed the tool reads:

1. the seed's `referenced_works` (the ids it cites), and the details of the first **cap** of them;
2. the works that cite the seed (`cites:` filter), **most cited first, at most the cap**, together with the ids each of them cites.

The default cap is **50** references and **50** citing works per seed (at most 200). With few seeds a bigger cap is fine; with 20 seeds the default already reads up to 2,000 works. The coverage line at the top of every map says how many were read of how many exist, how many works the picture shows of those found, and that the counts are lower bounds.

Three kinds of edge are drawn between the works that are on the map:

| Edge | Meaning | Count |
|---|---|---|
| cites (grey line, from the citing work to the cited one) | A work's list holds the other | 1 |
| cited together (dashed, **co-citation**) | Some paper lists both works | How many of the papers read list both |
| share references (dotted, **bibliographic coupling**) | The two papers list the same references | How many references they share |

Co-citation and coupling are counted from the reference lists that were read: the seeds' own (complete) and those of the citing works read (complete for each of them). A paper that cites a seed but was not read, because it is past the cap, adds nothing. So the counts are **lower bounds**, and the same map built with a bigger cap can only show larger numbers. Ties of 1 are not drawn (a pair needs at least 2), and at most three times as many co-citation ties as works drawn (and the same for coupling) are kept, the strongest first; the coverage line says when ties were left out. The whole count behind the picture is in the CSV exports.

The map shows at most 120 works: the seeds, then the works linked to the most seeds (directly, by being cited together, by sharing references), then the most cited. Everything found is in the timeline and the list "not in your library".

## Often cited together, not in your library

For every work that is not a seed, the tool counts the papers read whose list holds **that work and at least one seed**. Works with a count of 2 or more that are not in your library are listed, highest first, with the number of papers, the seeds each was cited with (and how many papers per seed), and "Add to library". A work counts as being in your library when its DOI is in the library, or its title (three words or more) is the same after folding case, accents and punctuation. The works of this list have their details fetched in one request per 50 and cached.

## The picture

- **Layout**: network (a force-directed layout) or by year (layers from left to right). Both are computed on this computer by `core/src/graph/`; the page only draws them as plain SVG. The same input gives the same positions (fixed seed, fixed number of rounds), and no two works are closer than 34 units.
- **Size** by citations (OpenAlex's count) or by "cited together with seeds" (papers citing the work with a seed). **Colour** by cluster (greedy modularity on all the ties) or by year.
- Seeds have a black ring. A dashed outline means the work is in your library.
- Zoom with the wheel or the buttons, pan by dragging, click a work for its details, its links (DOI, OpenAlex) and **Add to library**. Filters: words, from and to year, minimum citations, and which works (all, cited by a seed, citing a seed, cited together, not in my library). Seeds always stay.
- Tabs: Graph, List (sortable table of the same works), Timeline (works found per year, seeds in black), Not in your library.
- Exports: nodes CSV, edges CSV, the "together" list as CSV, and the picture as SVG (with the layout, size and colour you chose).

## The cache

What was read for a seed is saved in `<workspace>/library/citation-map/cache/seed-<id>.json` with `fetched_at`; details of works cited together are in `works.json` there. Opening a map again, filtering and exporting use the cache and make no request. **Refresh from OpenAlex** reads the seeds again. A cache made with a smaller cap than you ask for is read again; one made with a bigger cap is cut down. The maps themselves (title, seeds, cap) are small files in `library/citation-map/maps/`; the picture is computed from the cache each time.

## Using it

**Screen** (Citation map): New map, give seeds as DOIs / ids, from an OpenAlex search (its top 5 results) or from your library (works with a DOI, PMID or arXiv id), choose the cap, and the page reads OpenAlex as its one job.

**Command:**

```
urt citation-map build --title "Spaced practice" --seeds 10.1037/0033-2909.132.3.354,W2741809807 --cap 50
urt citation-map build --title "From my library" --works 3,7,12
urt citation-map show spaced-practice            # coverage, the "not in your library" list, the timeline; offline
urt citation-map export spaced-practice --what nodes --out nodes.csv       # nodes | edges | together | svg
urt citation-map export spaced-practice --what svg --layout year --color year --out map.svg
urt citation-map list
```

`show` and `export` read the cache only; `show --refresh` fetches again.

## The graph code other tools reuse: `packages/core/src/graph/`

No dependency; pure functions that work offline. The bibliometrics tool uses it for co-authorship and keyword maps.

```ts
import { makeGraph, forceLayout, layeredLayout, modularityClusters, connectedComponents, modularity, adjacency, bounds } from "@urt/core";

const graph = makeGraph(
  [{ id: "a", label: "Ann 2020", group: "", weight: 12 }, ...],   // GraphNode: id, label, group (any string), weight (size)
  [{ source: "a", target: "b", weight: 3 }, ...],                  // GraphEdge: undirected, weight > 0
);
```

| Function | What it does |
|---|---|
| `makeGraph(nodes, edges)` | Validates: drops loops, unknown ends and non-positive weights, merges parallel edges by adding weights (either direction), sorts nodes by id and edges by pair, so the same input always gives the same graph |
| `forceLayout(graph, { seed, iterations, minDistance, width, height })` | Fruchterman-Reingold. Seeded start (default seed 1), 300 rounds, heavier edges pull harder, then nodes are pushed apart until every pair is at least `minDistance` (default 34) apart. Returns `Positions` (`{ [id]: { x, y } }`, top-left at 0,0, rounded to 2 decimals). Cost grows with the square of the node count: fine for a few hundred nodes |
| `layeredLayout(graph, node => year \| null, { layerGap, rowGap, perColumn, columnGap })` | Layers left to right by the number (the year); `null` goes in a last layer. Orders nodes inside a layer by the average height of their neighbours (4 sweeps); a crowded layer is split into columns |
| `modularityClusters(graph)` | Greedy modularity (the local-moving phase of Louvain), nodes taken in id order: deterministic. Returns `{ [id]: clusterNumber }`, 0 = biggest |
| `connectedComponents(graph)`, `componentOf(graph)` | Groups of ids (biggest first), and the group number of each node |
| `modularity(graph, groupOf)` | Newman's Q of a division |
| `adjacency(graph)`, `bounds(positions)`, `seededRandom(seed)` | Helpers |

Drawing is left to the tool: see `mapSvg` in `packages/core/src/citation-map/export.ts` (nodes as circles, edges as lines, `<title>` for hover) and `packages/cli/web/tools/citation-map.js` (zoom and pan by changing the SVG `viewBox`).

## Limits to know

- OpenAlex's reference lists are incomplete for some papers (books, old papers, some publishers), and citing works are ranked by citations, not relevance. A map is a view of what OpenAlex knows, not of the whole literature.
- A work is matched to your library by DOI or exact title only; a preprint and its journal version with different titles count as two works.
- Titles and authors come as OpenAlex gives them (up to six authors are kept).

# Bibliometrics

Maps of who writes with whom and which keywords go together, for your library (or a collection or tag of it) or for a search, with top tables (authors, venues, keywords, institutions, countries) and papers and citations by year. Unlike VOSviewer it works on your library, says which counting method it used and what is missing, and exports files that VOSviewer and Gephi read.

**What leaves your computer:** DOIs, PMIDs, arXiv ids and OpenAlex ids of the papers to read, or, if you run a search, your search words, sent to `api.openalex.org` (and nothing else, with the client name `UltimateResearchTool/0.1`). Titles, abstracts, notes and your own keywords are never sent. Nothing is sent to any model: the tool needs none. If you set `OPENALEX_API_KEY` it is sent as OpenAlex asks. Showing a map from papers already read, changing the settings, the tables and every export need no network at all. The data is from OpenAlex, which publishes it under CC0.

## Where the papers come from

- **Your library**: all of it, one collection (with its sub-collections), one tag, or chosen works (`--collection`, `--tag`, `--works 3,7,12`). A work needs a DOI, PMID, PMCID, arXiv id or OpenAlex id so OpenAlex can be asked about it; the others are listed by title ("N without an identifier") and left out.
- **A search**: the words go to OpenAlex, the best matches come back (at most the cap), and the search is saved under a name (`library/bibliometrics/searches/<id>.json`: the words, the ids it found, how many OpenAlex says match, when it was fetched). Opening a saved search again needs no request.

The **cap** is the most papers read (default 300, at most 1000). Papers past it are not read, and the coverage line says how many. Records are read 50 to a request.

## What is read, and the cache

For every paper OpenAlex gives: its authors with **OpenAlex author ids**, their institutions and countries, venue, year, citation count, **keywords**, **topics** and the **citations it received in each year** (`counts_by_year`). Each record is saved in `<workspace>/library/bibliometrics/cache/records.json` with `fetched_at`. Opening an analysis, changing settings and exporting use the cache. **Read from OpenAlex** reads only the papers not on this computer yet; **Refresh** reads them all again (command: `--refresh`; `--offline` never asks).

The **coverage line** above every result says how many papers were asked for, found, taken from the cache or fetched, when the oldest record was fetched, how many were not found, how many library works had no identifier, how many were past the cap, how many authors have no OpenAlex id, and where the keywords came from.

## Counting

You choose **full** or **fractional** counting, and every result says which was used. They are the two methods VOSviewer offers.

| | Full | Fractional |
|---|---|---|
| An author's count in a paper | 1 | 1/n for a paper with n authors |
| A tie between two authors, from one paper | 1 | 1/(n−1), so what one author's ties get from a paper adds up to 1 |
| A keyword's count in a paper | 1 | 1/k for a paper with k keywords |
| A tie between two keywords | 1 | 1/(k−1) |
| An institution or a country in a paper | 1 (once per paper, however many authors share it) | 1 divided between the distinct institutions (or countries) of the paper |
| A venue | 1 | 1 (a paper has one venue) |

A **paper count** is always a whole number of papers; it is shown next to the fractional count. A tie also carries the number of papers the two share.

## The maps

**Co-authorship.** People are nodes, papers written together are ties. A person is an **OpenAlex author id**: two people with the same name and different ids are two nodes. An author with no id is told apart by name alone (the coverage line counts them). OpenAlex sometimes splits one person into several ids or merges two; the map shows what it says. A single-author paper counts for its author and makes no tie. Papers with more than **25 authors** (changeable) make no ties and are left out of this map, as in VOSviewer; they still count in the tables. A paper with no author list counts nowhere.

**Keyword co-occurrence.** Keywords are nodes, papers that use two of them are ties. A paper's keywords come, by default, from the first of: the **authors' keywords** held in your library (from a BibTeX, RIS or Zotero import), **OpenAlex's keywords** for the paper, its **OpenAlex topics**. You can fix the source. Keywords of search results come from OpenAlex only; OpenAlex's keywords are assigned by OpenAlex, not written by the authors, and the coverage line says how many papers used which source. Spellings that differ only in case, accents or hyphens ("Machine-Learning", "machine learning") are one keyword. Beyond that, a **synonym list** merges words: one group a line,

```
machine learning = ML; machine-learning; machine learning methods
# lines starting with # are comments
COVID-19 = covid; sars-cov-2
```

The name before `=` is what the node is called. A keyword is not stemmed or translated; only what you list is merged.

**Thresholds** (all stated on the screen): the least number of papers for a node (default 1 for authors, 2 for keywords), the least tie weight, the most nodes (default 80, the biggest first; ties in the order of count, papers, id), and nodes with no tie left are not drawn (the count of those left out is shown). Colours are clusters found by greedy modularity on the ties (the shared graph toolkit `core/src/graph/`), size follows the count, and the layout is computed on this computer, so the same papers and settings give the same picture.

## Tables and years

Top authors, venues, keywords, institutions and countries, each with the count under the chosen counting, the number of papers and the total citations OpenAlex counts for those papers. Countries come from the authors' institutions (two-letter codes shown as names). Venues are matched ignoring case and punctuation.

**Papers and citations by year** shows two series: papers published per year, and citations received per year. The second is OpenAlex's yearly counts, which it keeps for about the **last ten years**, so earlier years show nothing for citations; the page says which years have counts and for how many papers.

## Exports

- **Nodes CSV** and **edges CSV** (labels, counts, cluster, positions; weights as counted).
- **GraphML** for Gephi: an undirected graph with node attributes `label`, `papers`, `weight`, `citations`, `cluster`, `x`, `y` and edge attributes `weight` and `papers`. In Gephi: File, Open, choose the file; the edge weight is read as it is.
- **VOSviewer** needs two text files. In VOSviewer choose Create, then "Create a map based on network data", then pick the **map file** and the **network file**. The map file is tab separated with a header (`id label x y cluster weight<Documents> weight<Citations>`); ids are the numbers 1 to n; positions are this tool's layout scaled to between −1 and 1, and clusters count from 1. The network file has no header: two ids and the tie strength on each line (decimals for fractional counting).
- **SVG** of the map and of the years chart, and **CSV** of every table and of the years.

The tests check that every file reads back (CSV, GraphML as well-formed XML with every node, edge and key declared, the two VOSviewer files with matching ids). They have not been opened in VOSviewer or Gephi themselves, only against their documented formats.

## Using it

**Screen** (Bibliometrics): choose the papers, the map, the counting and the thresholds, then **Show**; if some papers are not on this computer yet it says so, and **Read from OpenAlex** fetches them. Tabs: the map (zoom, pan, click a node for its ties), top tables, by year, export. "Search and save" runs a new search.

**Command:**

```
urt bibliometrics coauthors --collection "Sleep" --counting fractional --min-papers 2
urt bibliometrics keywords --search "spaced practice" --title "Spacing" --synonyms synonyms.txt
urt bibliometrics keywords --saved spacing --offline --keywords openalex
urt bibliometrics by-year --tag included --offline
urt bibliometrics export --what graphml --saved spacing --offline --out spacing.graphml
urt bibliometrics export --what vos-map --map keywords --saved spacing --offline --out map.txt
urt bibliometrics searches                  # saved searches; "searches delete <id>"
```

Without `--offline` the papers not read yet are fetched. Other flags: `--max-nodes`, `--min-link`, `--max-authors`, `--cap`, `--top`, `--refresh`. `--what` is `nodes`, `edges`, `graphml`, `vos-map`, `vos-network`, `svg`, `authors`, `venues`, `keywords`, `institutions`, `countries`, `years` or `years-svg`.

## For other tools

Everything is in `packages/core/src/bibliometrics/` and exported from `@urt/core`: `loadPapers` (papers and the coverage line), `coauthorMap`, `keywordMap`, `topTables`, `citationsByYear` (pure functions over papers), `analyseInput` and `bibExport` (what the screen, routes and command share), `parseSynonyms`, `runSearch`. The maps use `makeGraph`, `modularityClusters` and `forceLayout` from `core/src/graph/` unchanged.

## Limits to know

- OpenAlex's author ids and affiliations are algorithmic and sometimes wrong; an author id can hold two people or one person can have several ids. Institutions come as OpenAlex assigns them for the paper.
- A list of authors cut short by OpenAlex (a paper with hundreds of authors) is counted as listed.
- Citation counts and yearly counts are OpenAlex's, not Web of Science's or Scopus's; counts differ between databases.
- A work in your library is matched to OpenAlex by identifier only, never by title.

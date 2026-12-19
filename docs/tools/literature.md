# Literature search

Find papers, find the papers around one paper, keep a reading list, and put works into your library. The engine is `packages/core/src/literature.ts` and `packages/core/src/sources/`; the sources themselves are described in [sources.md](sources.md).

## Sources

The screen offers OpenAlex, arXiv, PubMed, Europe PMC and Semantic Scholar. OpenAlex and arXiv are ticked by default.

- **Semantic Scholar** is shown as "needs your free key" and cannot be ticked until you save your own key. The server also refuses it without a key. In the command it is used only when you name it: `urt search "topic" --source semanticscholar`.
- Each result says which databases found it. Open-access results carry a badge and a "Free copy" link. With an Unpaywall email saved, "Check free copies" looks up the DOIs of the ticked works.
- Each search shows its **coverage**: the databases searched, the date, how many results each returned, and any that failed and why. "Not found" means "not in the databases searched on that date", never "not in the literature". Results are titles and abstracts, not full text.
- The **search log** (`<papers folder>/literature/search-log.jsonl`) records every search and every related-papers lookup. The screen shows it and downloads it as a table for a methods section (`renderSearchLog`).

## Related papers and snowballing

Tick one result and choose **Related papers**: the papers it cites (shown as "cited by …"), the papers that cite it (shown as "cites …") and what OpenAlex lists as related (shown as "related to …"). Each result says why it appeared. They come from OpenAlex (`referenced_works`, the `cites:` filter, `related_works`), up to 40 per kind.

With your own Semantic Scholar key, the lookup also adds Semantic Scholar's recommendations and its citations and references, with the sentences around each citation. These are labelled "recommended by Semantic Scholar" and shown with the citing sentences; they are Semantic Scholar's text, shown on your screen and not stored anywhere but your workspace.

**Snowball**: tick two or more papers. Their references and citations are fetched together (up to 100 each) and ranked by how many of your papers point to each one. Related works and Semantic Scholar are not part of a snowball. The papers you started from are not listed as results.

## Add to library

"Add to library" (a result, the related list or the reading list) puts works into the workspace library with the database they came from as `source` and the time of the search as `fetchedAt`. It says how many were added and how many were already there. The command does the same for numbered results: `urt search --library 1,3`.

## From other AI assistants

`urt mcp` also offers `urt_literature_search` (topic, sources) and `urt_literature_related` (a DOI, arXiv id, PMID, PMCID or OpenAlex id; references, citations, related or all). Both send only what the user's assistant asks for, and both write to the search log.

## What leaves the computer

| Action | Sent to | What |
|---|---|---|
| Search | each database ticked | the search words (and your key for that database, if saved) |
| Related papers, snowball | OpenAlex | the ids (DOI, PMID, OpenAlex id) of the papers you expand |
| Related papers with a Semantic Scholar key | Semantic Scholar | the id of the paper, and your key |
| Check free copies | Unpaywall | each DOI, and your email |

Nothing else is sent: not your notes, not your library, not your manuscripts. Add to library and the search log stay on your computer.

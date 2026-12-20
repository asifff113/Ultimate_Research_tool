# Systematic review workflow

Create a review from a protocol. Complete each stage in order. The workflow stores the protocol, stage outputs and `review.log.jsonl` in `<workspace>/library/reviews/<id>/`. It uses the workspace library and opens the existing Screening, Extraction matrix and Risk of bias tools for their human decisions.

## Create and run a review

In the app, open **Systematic review**, choose **New review** and edit the protocol template. From the command line, pass the same JSON file:

```sh
urt review-workflow new --protocol protocol.json --workspace papers
urt review-workflow status <review-id> --workspace papers
urt review-workflow run search <review-id> --records results.json --workspace papers
urt review-workflow run dedup <review-id> --workspace papers
urt review-workflow export <review-id> --workspace papers
```

The protocol records the PICO question, inclusion and exclusion rules, planned search dates, and a list of database searches. Give every search an `id`, `name` and exact `query`. Several searches may use the same database. An optional `source` selects the built-in adapter (`openalex`, `arxiv`, `semanticscholar`, `pubmed` or `europepmc`). Online searches use the query you supply and return up to the per-search `limit` (1–50, default 50). Put any desired date limits in the exact database query. Import complete batches if the adapter limit is insufficient.

For an offline search, supply a JSON object keyed by the protocol search ids. Each value is that search's records before deduplication. An empty array records a search with zero hits. Use the same file with `--records`, paste it into the review screen, or save it as `search-input.json` in the review folder. Keep duplicate records in the batches so that the flow diagram can count them. Each record needs a `title`. Include `authors`, `year`, `abstract`, `doi`, `pmid`, `pmcid`, `arxiv` and `venue` when available.

Set one or two `reviewers`, the extraction `columns`, and a `riskOfBias` tool and outcome. In `analyses` give each synthesis an outcome and a `meta` specification. Map the Statistics input names to matrix column ids. For example, generic effects use `{"measure":"GEN","columns":{"yi":"effect","sei":"standard-error"}}`. If a study reports a normal confidence interval for the effect, an analysis can instead specify `"normalInterval":{"lower":"ci-lower","upper":"ci-upper","level":0.95}` alongside a `GEN` estimate. The workflow derives the standard error from the interval width and records the conversion in the analysis and draft. Give separate analyses to outcomes or effect measures that should not be pooled together.

## Stages

| Stage id | What to do | What leaves the computer |
| --- | --- | --- |
| `search` | Import raw search results or select **Search online** (`--online`). | With online search, each selected database receives its own query and normal request metadata. Any configured database credential goes only to its service. With imported batches, the workflow stays local. |
| `dedup` | Merge duplicates and store the unique records in the library. | Nothing. |
| `title-abstract` | Run to create a Screening project. Decide every record, settle conflicts, then run again to record the result. | Nothing for human screening. If you opt into a remote model in Screening, it receives each record's title, abstract and the criteria. |
| `retrieval` | Attach local files in Library and run to count readable full texts. To look up open copies, select **Fetch open full text** (`--online`). Use **Record missing full texts** (`--accept-missing`) to proceed once retrieval attempts are finished. | Online retrieval sends study identifiers to the applicable full-text services. If Unpaywall is configured, it receives the email it requires. Checking local attachments stays on the computer. |
| `full-text` | Run to carry the retrieved reports into the same Screening project. Decide every report and settle conflicts and maybes, then run again. | Nothing for human decisions. The optional Screening model uses the title, abstract and criteria. Read the full texts from the library before deciding. |
| `extraction` | Run to create the matrix, or use **Extract with model** (`--provider <id> --model <name>`). Complete the cells and check flagged values from tables and figures in the matrix before rerunning. | A remote extraction model receives the requested columns and selected evidence passages. Manual extraction and local models stay on the computer. |
| `risk-of-bias` | Open the assessments and finish them. For two reviewers with disagreements, rerun to create a consensus assessment, then finish it and document the resolution in its note. Rerun to record the results. | Human assessments stay local. If you opt into prefill in Risk of bias, a remote model receives the supplied question text and retrieved passages. |
| `statistics` | Run the planned syntheses on the included studies' matrix values. Read the method records for dropped rows and warnings. | Nothing. |
| `prisma` | Run to generate the diagram and inspect the balancing checks. The workflow derives all counts, including missing full texts and reasons for full-text exclusions. Each deduplicated library work counts as one report and one study when included. | Nothing. |
| `draft` | Choose the writing model and run. Open the generated paper in Writing or read its `out/draft.md`. The paper folder holds the included-study bibliography, extracted results, risk-of-bias results, statistical tables, forest plots and PRISMA chart. | A remote writing model receives the review notes, results-table content and reference information needed to draft the paper. A local writing model keeps these on the computer. |
| `checklist` | Run to locate PRISMA 2020 items in the draft and export the CSV. Check each indicated location before submission. Items the workflow cannot locate are marked `missing`. | Nothing. |

A stage can wait for an input, complete, or fail. Rerunning a stage makes downstream results out of date. Previous run folders and decision records remain available for audit, and current exports omit out-of-date graphics and checklists. Use **Restart screening** or `run title-abstract <review-id> --restart` when you need to redo title and abstract decisions after entering full-text screening. When no study is included there is no extraction or quantitative synthesis to run. A successful redo of the draft creates a new paper in the workspace so that edits to the earlier paper are preserved.

## Methods and decision history

`review.log.jsonl` records stage attempts, with tool, version, date, model and prompt identifiers, temperature when recorded, and counts. Screening records available kappa, stopping p value and calibration measures. Risk of bias records available reviewer agreement and links to model runs. Hashes identify prompts without adding their text to the review log. The linked tools retain their own provenance.

**Export** writes `methods.md` for the current stage chain, `supplement.csv` and `review.log.jsonl` for the run history, and `decisions.csv` for screening and risk-of-bias decisions, model votes, revisions and recorded conflict resolutions. It includes the current PRISMA counts and graphic and the checklist when available. The decision export is for the review's audit and contains reviewer decisions and quotations. Share it only after confirming that the content can be disclosed. A legacy risk-of-bias assessment can supply its existing answers but has no history for changes made before history was added.

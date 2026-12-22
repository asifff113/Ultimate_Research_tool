# Wave-2 tools with a real local model (T28)

A trial of four tools on the fictional corpus (`packages/core/test/fixtures/corpus/`) with a real local model: gemma4:12b through Ollama on an 8 GB GPU. Nothing was sent to any cloud provider. No API key was used.

Run on 2026-12-19 and 2026-12-20 (the local clock).

## Setup

- Model: `gemma4:12b` (Ollama image 4eb23ef187e2; gemma4, 11.9B parameters, Q4_K_M). The brief named `gemma4`, but the only installed tag is `gemma4:12b`.
- Embedding model: `embeddinggemma` was **not installed** on the trial machine. It was not pulled (the brief says to ask the owner first), so the "with embeddings" half of library search was not run.
- Workspace: a fresh library in the system temp folder, built by `scripts/setup-library.ts` from the 12 corpus papers. The library itself is not committed.
- Every model call goes through the `urt` command (`packages/cli/src/main.ts`) with `--provider ollama --model gemma4:12b`, at temperature 0.

## Re-running

From the repository root, with Ollama running and `gemma4:12b` installed:

```
node benchmarks/research/trial-wave2/scripts/setup-library.ts
node benchmarks/research/trial-wave2/scripts/run-ask.ts        # 30 questions, about 7 minutes
node benchmarks/research/trial-wave2/scripts/check-quotes.ts   # verifies every cited quote in the cited paper; no model
node benchmarks/research/trial-wave2/scripts/run-matrix.ts     # about 15 minutes; writes the score too
node benchmarks/research/trial-wave2/scripts/run-reader.ts     # 9 explanations and 3 comparisons
node benchmarks/research/trial-wave2/scripts/run-search.ts     # no model; BM25 only
```

Set `TRIAL_MODEL` to use another model and `TRIAL_WORKSPACE` to choose the workspace folder. Set `TRIAL_RESULTS` to `benchmarks/research/trial-wave2/results-T29` for the T29 rerun. Use a fresh workspace for each run.

## Results

| File | What it holds |
|---|---|
| `results/ask/summary.csv` | time, exit code, citations, sentences left out and why, and the run id, for each of the 30 questions |
| `results/ask/judgements.csv` | my judgement of each answer against `gold-questions.json`: correct, partial or wrong |
| `results/ask/quote-check.csv` | an independent check that each quote is verbatim in the paper it cites (`check-quotes.ts`) |
| `results/ask/q*.md` and `q*.txt` | each answer as the tool printed it and as a report |
| `results/matrix/` | the run output, the export (`matrix.csv`, `matrix.md`), the gold renamed for scoring, and `score.txt` (the scoring output) |
| `results/matrix/score.csv` | the score per column, copied from `score.txt` |
| `results/reader/` | the nine explanations and three comparisons, as Markdown, and the comparisons as CSV |
| `results/reader/reader-summary.csv` | my notes on each reader run |
| `results/search/search.csv` | the top five works for each of the ten questions |
| `results/search/search-summary.csv` | whether the right paper came first |
| `results/chain.log` | the log of the search, matrix and reader chain |

## Deviations from the brief, and why

1. **Model tag.** `gemma4:12b` instead of `gemma4`: it is the installed gemma4 tag.
2. **No embeddings.** `embeddinggemma` is missing; the owner must pull it (about 300 MB) before the hybrid half of search can run.
3. **Library built by API.** `urt library import` reads only `.bib`, `.ris` and `.json`, so the Markdown papers were added with `addWork` and `attachFile`, using the YAML header for title, authors, year, venue and DOI.
4. **Gold renamed.** `urt matrix score` matches gold columns by name, and the corpus gold uses `design`, `n` and so on. `gold-for-trial.csv` renames them to the preset column names and keys each row by the paper's title. The gold `ci` and `p` columns have no preset column, so they are not scored. The matrix's `Limitations` column has no gold, so it is not scored either.
5. **Judgements are mine.** The correct, partial and wrong labels in `judgements.csv` are my reading of each answer against the gold answer in the question file. The quote check is code.

## Findings

See `tasks/reports/T28.md` for the full report and the ranked list of problems.

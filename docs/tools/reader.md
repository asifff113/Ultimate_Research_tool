# Paper reader

Open a PDF, Markdown, text or LaTeX file and read it with the sources in view. Four actions, all with the same rule: **grounded or dropped**. No statement about a paper appears without a quote from that same paper, and every quote is checked against the paper's text.

| Action | What you get |
|---|---|
| Summarise | 6 to 10 sentences, each with its quote |
| Ask | an answer in 1 to 5 sentences with quotes, or "the paper does not seem to answer this" and the closest passages |
| Explain a passage | the passage explained at a level you choose, in two labelled parts (below) |
| Compare papers | a table of 2 to 5 papers, every cell quoting its own paper (below) |

## Explain a passage

Click a passage (or select words in it) and choose **Plain words**, **Student** or **Expert**.

- **What the paper says.** Sentences about this paper. Each has a quote that is really in the paper, and no number its passage lacks; a sentence that fails either test is dropped.
- **Background.** General explanation (what a technique or a term means), marked as *not from the paper*. It carries no numbers and nothing about this paper's data, method or results. A background sentence that does is moved to the first part and must quote the paper there, or it is dropped. Number words such as "forty" count as numbers.
- **Symbols.** When the passage holds math, each symbol is named with the quote that defines it, or marked **not defined in this paper**. Definitions can follow the equation in the next sentence or in a “where” clause. The reader includes only symbols present in the selected text.

Without a model, the passage is shown sentence by sentence and nothing else.

## Compare papers

Tick two to five papers: those you opened in the reader this session, or papers of your library. The default aspects are research question, data, method, main result and limitations; edit the list (one per line, up to eight).

- The table has one row per aspect and one column per paper. Each paper is read in its own model call, with only its own passages.
- A cell is kept only if its quote is in **that** paper and every number of the sentence is in the quoted passage. A quote that belongs to another paper of the table is refused as *wrong-work* (the cell says so on hover and below the "not found"); an invented quote or number is refused too. Cells that fail say **not found**. A kept cell can show **check: says more than its quote** when the evidence poorly supports its wording or the requested aspect.
- "Where they differ" is kept only where each point names cells of the table (from at least two papers) and has no number those cells lack.
- A paper of the library is checked by the grounding service ([grounding.md](grounding.md)), so a quote from any other work of the library is recognised as wrong-work, and the run is written to the run log (`library/runs.jsonl`). A work with no stored full text rests on its title and abstract, and the table says so. Papers opened as files are not logged.
- Export the table as Markdown or as CSV. In the CSV, a cell that starts like a formula gets a leading apostrophe, so a spreadsheet never runs model text.

Without a model, each cell is the sentence of the paper that best matches the aspect, quoted as it is, and there is no list of differences.

## Commands and MCP tools

```
urt read paper.pdf --explain P12 [--level plain|student|expert] [--no-model] [--out explanation.md]
urt read --compare a.pdf b.pdf [c.pdf ...] [--aspects "Data,Method"] [--out table.md] [--csv table.csv]
```

`urt mcp` has `urt_reader_explain` (file, passage, level) and `urt_reader_compare` (files, aspects). They read files only from inside the workspace folder and use **a local Ollama model only**: a remote provider cannot be chosen through them. Grounded runs use temperature 0.

## What leaves the computer

Files are read on this computer. With **no model**, nothing is sent anywhere. With a model, the passages shown to it go to that provider: for explain, the passage, its neighbours and the passages that best match it; for compare, the abstract and the best matching passages of each paper (up to about 12,000 characters each), then the cells of the table for the list of differences. A local model (Ollama and similar) keeps everything on this computer; the screen and the command say where a model runs before they send anything. The checks (quotes, numbers, wrong-work) are plain code and need no model.

The code is in `packages/core/src/reader-explain.ts` and `reader-compare.ts`; tests are in `packages/core/test/reader-explain.test.ts` and `reader-compare.test.ts`.

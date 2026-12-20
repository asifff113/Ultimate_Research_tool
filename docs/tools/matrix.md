# Extraction matrix

The same facts from every paper in one table. You choose the papers (rows) and the columns once; each cell holds a value, the exact words it was taken from, and where in the paper they are. If a paper does not say, the cell says "not found". Values read from tables and figures are flagged, because that is where models go wrong most.

**What leaves your computer:** for each paper and group of up to three columns, one request to the model you choose. It contains the paper's title, the best matching passages of that paper (up to about 12,000 characters, chosen by the library's own search on your computer) and the abstract, plus the column names and instructions. With a local model (Ollama, LM Studio …) nothing leaves this computer. With a cloud model those passages go to that provider; the screen and the command say so before the run. Nothing is sent to any website. Matrices are stored in your workspace, in `library/matrices/`.

## How a cell is checked

1. The model answers each column with `{ value, quote, passage }`, or "not found". It is run at temperature 0.
2. **The quote must be in that paper.** The cell is checked with the grounding service ([grounding.md](grounding.md)): the quote has to be found in the stored text of the paper (or its title and abstract), after folding quotes, dashes and hyphenation. A quote of a different paper is refused, too.
3. **The numbers must be in the passage.** Every number in the value must appear in the paragraph that holds the quote (`1,000` and `1000` match; `1,200` and `1,000` do not).
4. **The value must fit the column.** A number column needs a number. In a number-with-unit column, `six weeks` is stored as `6 weeks` and the quote keeps the original words. Yes/no needs yes or no. A list column needs one of the allowed values.

A cell that fails a step is not kept. It shows "not found (dropped: reason)", and what the model said is kept in the cell's details, marked as refused, so you can see it. It is never shown as a result.

## What the statuses mean

| Status | Meaning |
|---|---|
| extracted | The model gave a value and it passed every check. You still need to look at it |
| not found | The model found nothing in the passages it was shown. This says "not in your library", not "not in the literature" |
| dropped | The model gave a value, but it failed a check (or the model did not answer). The reason is shown |
| checked by you | You ticked it. A run never changes it |
| edited by you | You typed the value. A run never changes it. The model's quote is removed, because it no longer shows your value |

Every change is kept in the cell's history. "Give back to the model" removes a cell so the next run fills it again; that is the only way a cell of yours is handed back.

## The flag "check: from a table or figure"

A cell gets this flag when its quote or paragraph is a table or figure caption, names a table or figure ("Table 2", "Fig. 3"), sits under a table or figure heading, or is mostly numbers. Independent tests of similar tools found most of their errors in values taken from tables and figures. The flag does not mean the value is wrong: it means open the paper and look. It is decided by code, not by the model.

A cell can also show **check: says more than its quote** when the quoted passage poorly supports its wording or when a funding statement is used as a limitation. The Study design preset asks for the design of the paper being read. For a review, enter the type of review.

## Using it

**Screen** (Extraction matrix): New matrix, pick works (search, tag or collection), pick or edit columns (presets: study design, population, sample size, intervention, comparator, main outcome, effect size with CI, follow-up, funding, limitations stated by the authors), choose a model and run. A run goes one row at a time and saves after each row, so it can be stopped and started again: "Run" fills only what is missing (and retries calls that failed); "Run again" extracts every cell again except the ones you ticked or edited. Click a cell to see its quote in the paragraph it comes from, tick it, or type your own value. Filters: unchecked, flagged, not found. Export to CSV or Markdown.

**Command:**

```
urt matrix new --title "Spacing review" --tag include --columns design,n,"Blind:yes-no"
urt matrix run spacing-review --provider ollama --model gemma4:12b
urt matrix show spacing-review
urt matrix export spacing-review --out spacing.csv       (or --format md)
urt matrix score spacing-review gold.csv
```

`--columns` takes preset ids, or `Name:type` (`text`, `number`, `number-unit`, `yes-no`, `one-of`) with `Name:one-of:RCT|Cohort` for a list. Works are chosen with `--works 1,2,3`, `--tag`, `--collection` or `--all`.

**For other AI assistants:** the MCP tool `urt_matrix_get` lists the matrices or returns one with every value, quote, place and status. It is read only and runs no model.

## The CSV

One row per paper: `work_id, title, year, doi`, then for each column three columns: its value, its quote (`<name> (quote)`) and a check column (`<name> (check)`) with the status, the section, page and paragraph, and any flag. "Not found" cells say so in the value column. Cells that a spreadsheet would run as a formula get a leading apostrophe.

## Scoring: by error type, never one number

`urt matrix score <matrix> <gold.csv>` compares the matrix with a gold matrix cell by cell (code only, no model) and counts, per column:

| Count | Meaning |
|---|---|
| equal | the same value (formatting, order of words and `72%` against `72` do not matter) |
| more | holds the gold value and says more |
| partial | overlaps, but is missing part of the gold value |
| deviating | a different value |
| missed | "not found" where the gold has a value |
| invented | a value where the gold says "not found" |
| not found in both | the honest answer |
| not extracted yet | the cell has not been run |

The gold file is a CSV with a column that names the work (`work_id`, `id`, `work`, `doi`, `citekey` or `title`) and one column per matrix column, named like it. An empty cell or "not found" means the gold says not found. An exported matrix that you corrected by hand works as a gold file: its quote and check columns are ignored. A value you typed or ticked counts as it stands.

## Coverage and limits

- A paper without stored text can only be read from its abstract; the cell says so ("title or abstract; the full text was not used").
- Text is taken from whatever is stored for the paper. Each cell records the source and licence of its text, as recorded in the library (empty when none was recorded).
- Retrieval is by words, so a column should say what to look for in the words a paper would use (the presets do). When the words of a column match nothing, the model is shown the beginning of the paper and may answer "not found".
- Changing a column's instruction does not change cells already extracted; use "Run again".

## For developers

The engine is `packages/core/src/matrix/` (`extract.ts` runs it, `cells.ts` holds what a person does to a cell, `score.ts` the scoring); tests are in `packages/core/test/matrix/` and `packages/cli/test/matrix.test.ts`, with a fake model and hand-written papers. Every model call is written to the run log (`library/runs.jsonl`, tool `matrix`), and each cell carries the id of its run.

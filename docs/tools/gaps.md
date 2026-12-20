# Gap finder

Reads an [extraction matrix](matrix.md) and shows three things, each in its own list: where the matrix is thin, what the authors themselves say is missing, and papers that point different ways. Everything is computed from the matrix by code. A model is used only when you ask it to (see "What leaves your computer").

## What a gap means here, and what it does not

A gap here is a **cell of your grid that holds zero or one study of the papers in your matrix**. The wording is always "no study in your matrix of 12 papers has …", never "no study in the literature". The grid shows what your selection of papers covers. It does not show what has been studied. Before you write "this has not been studied", search for it yourself: the [literature search](literature.md) is the place.

Three things make a grid tell less than it seems:

- **Your selection.** A matrix of papers you chose has the holes of your choosing.
- **Unknown cells.** A paper whose value for an axis is "not found", dropped or not extracted yet is not put in any cell. Those papers are counted apart as "unknown" and listed. For each gap, the papers that might fill it (their unknown value could be the one missing) are shown too.
- **Wordings.** Free-text values only match when they match after folding case, accents, punctuation and plurals. Use the synonym list to say that "undergraduates" and "pupils" are both "students".

## The three lists

**1. Gaps shown by the grid (inferred from your matrix).** Pick two or three axes: matrix columns (population, design, outcome …) or the year of the work. Numbers and years can be put in bins (`year:5` gives 2020–2024). Only cells with status *extracted*, *checked by you* or *edited by you* count. The grid is a heat map; click a cell to see its papers. Cells with zero or one study are listed as candidate gaps, each with the papers on its row and on its column, so you can see why it is empty.

**2. Stated by the authors.** The limitations and future work the authors wrote, with the quote, the paper, section and page, grouped by theme (sample size, one place or group, self-reported measures, short follow-up, confounding, who took part, how things were measured, other). The themes are plain rules. The list is cut from the matrix's limitations column (the "limitations" preset): each item is a sentence of that cell's checked quote. A cell you typed is shown as your value, marked "typed by you", with no quote. If the matrix has no such column, you can ask a model to quote them; each quote is then checked against the paper's stored text and a quote that is not there is dropped (the same check as the matrix). This list is **never** mixed with the first one: nothing in it is inferred.

**3. Papers that point different ways.** For papers whose population and outcome are the same (after your synonym list), the sign of each effect is read from the matrix, and so is whether its confidence interval includes "no effect" (0, or 1 for odds, risk and hazard ratios). Two kinds of pair are shown, each with both quotes and what was compared:

- *opposite*: one effect is positive, the other negative;
- *effect and none*: one has an interval that excludes "no effect", the other includes it.

The rule reads numbers and words such as "lower" as written. It cannot see how a paper coded its groups (an "irregular versus regular" effect and a "regular versus irregular" one have opposite signs and say the same). Every pair is something to read in both papers.

## What leaves your computer

Nothing, for the grid, the stated list from a matrix column, and the contradictions: they are computed on this computer from the matrix file.

A model is used only in two places, each started by you:

- **Quote limitations** (when the matrix has no limitations column): for each paper, the passages of that paper that best match "limitations / future work" (up to about 8,000 characters) and its abstract, plus the instructions. With a local model (Ollama, LM Studio …) nothing leaves the computer; with a cloud model those passages go to that provider, and the screen and command say so first. Results are checked against the paper and kept in `library/gaps/`.
- **Suggest wordings** (synonyms): the distinct values of one column, as short texts. The suggestion is shown only; it counts when you accept it by pressing Apply.

Nothing is sent to any website. The matrix is never changed. Your choices (axes, synonyms, columns) are saved in `library/gaps/<matrix id>.json` in your workspace; model runs are written to the run log (`library/runs.jsonl`, tool `gaps`).

## Using it

**Screen** (Gap finder): choose a matrix, choose the axes and the synonym list, press Apply. Export the grid, the stated list or the contradictions as CSV (each on its own), or everything as one Markdown document with the three lists under separate headings.

**Command:**

```
urt gaps grid <matrix> --axes design,year:5 --synonyms "students=undergraduates|pupils"
urt gaps stated <matrix>              (add --quote --provider ollama to quote limitations when there is no column)
urt gaps contradictions <matrix> --synonyms "students=undergraduates;exam score=exam"
```

Each takes `--format csv|md` and `--out <file>`. Axes are matrix column ids or names, or `year`; `:5` bins numbers. Synonym groups are separated by `;`, written `name=wording|wording`. `--population`, `--outcome`, `--effect` and `--ci` name the columns for contradictions (found by name when left out).

## For developers

The engine is `packages/core/src/gaps/` (`grid.ts`, `stated.ts`, `contradictions.ts`, `normalise.ts`, `suggest.ts`, `export.ts`, `store.ts`); tests are in `packages/core/test/gaps/` (they use T17's fictional corpus and gold matrix, counted by hand) and `packages/cli/test/gaps.test.ts`.

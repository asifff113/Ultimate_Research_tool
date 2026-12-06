# Figures from your result tables

You do the research; the tool draws the plot from your numbers. **Code draws every chart. A model never draws one**, never writes SVG and never types a value into a figure. Each mark is a cell of one of your CSV tables in `results/`, so the figure and the table cannot disagree.

```powershell
pnpm urt figure examples/figure-demo          # infer or read the specs, validate, draw, write files
pnpm urt figure examples/figure-demo --list   # validate only; writes nothing
pnpm urt figure --profiles                    # journal sizes, and what is not confirmed
```

The demo in [`examples/figure-demo`](../examples/figure-demo) has one figure of each chart type (dot, strip, bar, line, heatmap, forest).

## What you get

`urt figure` writes into `out/`:

| File | What it is |
|---|---|
| `figures/<id>.svg` | The figure at its final physical size (width and height in mm, text 5–9 pt depending on the profile). |
| `figures/<id>_source_data.csv` | The values behind the figure (plus the mean and interval the code computed from replicates). Journals such as the Nature family ask for this. |
| `figures/<id>.tex` | The same figure as pgfplots (no Inkscape needed). |
| `figures/<id>.caption.md` | Caption and alt text. |
| `figures.html`, `figures.md` | All figures on one page, to read through. |

`urt export` (and the Write tab's export) puts the figures into the paper itself:

| Format | What the paper gets |
|---|---|
| HTML | The SVG inline, with its caption. |
| Markdown | A link to `out/figures/<id>.svg`, caption below, alt text in the image. |
| LaTeX | A `figure` environment with pgfplots, `Figure~\ref{fig:id}` in the text, and the pgfplots packages in the preamble (only when there are figures). |
| Word (.docx) | The figure as a picture (the SVG, with a 300 dpi PNG for versions of Word that cannot show SVG), then its caption. Alt text is set on the picture. If the PNG cannot be rendered, the caption and a line naming the SVG file are written instead. |

## Where the specs live

`figures.json` in the project folder, next to `urt.yaml`. It is a root file, not under `.urt/`, so it is committed with the paper. With no file yet, `urt figure` infers one spec per table and saves it. Edit the file to change anything; the rules below check it every time.

```json
{
  "figures": [
    {
      "id": "recall-by-dataset",
      "table": "grouped",
      "chart": "bar",
      "series": [
        { "column": "Baseline", "spread": "Baseline SD" },
        { "column": "Ours", "spread": "Ours SD" }
      ],
      "errorKind": "sd",
      "valueLabel": "Recall@20",
      "n": { "column": "n" },
      "significance": { "p": "p", "test": "Test", "correction": "Holm correction across the four datasets" },
      "title": "Recall@20 per dataset for the baseline and for our system."
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | Short name. Used in files and in `[fig:id]`. |
| `table` | The CSV in `results/` (file name without `.csv`). |
| `chart` | `dot`, `line`, `bar`, `heatmap` or `forest`. Nothing else. |
| `x` | Column for the categories or x values. Default: the row labels. |
| `series` | Columns to plot: `column`, optional `label`, and the table's own spread: `spread` (a half-width column), `low` and `high` (interval ends), or `inlineSpread` (values written as `0.82 ± 0.03`). |
| `replicates` | Columns that hold repeated runs; the code computes the mean and the interval. |
| `interval`, `errorKind`, `ciLevel` | `sd`, `sem` or `ci` (and its level). Required whenever error bars are drawn. |
| `n` | `{ "column": "n" }` or `{ "value": 5 }`: group size. |
| `unit`, `xLabel`, `valueLabel` | Axis text. The unit is read from a header such as `Latency (ms)` when not given. |
| `range`, `panel` | Value-axis range. Figures with the same `panel` are siblings and share one range. |
| `significance` | `{ p, test, correction? }`: columns holding the p-value and the test name. Stars are drawn only when both exist. |
| `reference`, `normalize` | Forest: the reference line (default 0). Heatmap: `"table"` (one scale) or `"column"`. |
| `title` | One sentence. Numbers must be `{{table.row.col}}` references. |
| `profile`, `width` | Journal profile and `single`, `double` or a number in mm. |
| `note` | An extra caption sentence. |
| `titleBy`, `chartBy`, `aiModel` | Set by the tool when a model took part; see Disclosure. |

## Citing a figure

Write `[fig:recall-by-dataset]` in your text. It becomes "Figure 3" in Markdown, HTML and Word and `Figure~\ref{fig:recall-by-dataset}` in LaTeX. The number is the figure's position in `figures.json` (1-based), after any method diagrams (see [DIAGRAMS.md](DIAGRAMS.md)), which are numbered first. A typed "Figure 3" or "Fig. 3" counts as a citation too. Each figure is placed after the paragraph that cites it; figures nobody cites go after the body (and are flagged, URT401).

## How the chart is chosen

Rules, in order, from the table alone (nothing is sent anywhere):

1. Columns with different units (`(ms)`, `%`) or sizes more than ten times apart become **separate figures**. There are no dual axes.
2. An estimate with low and high columns and an n column gives a **forest** plot.
3. Several "Run N" columns, or repeated row labels, give a **strip** plot: each replicate is an open circle, the group mean a filled marker, and the interval (Student t, 95 %) is computed by the tool.
4. Increasing numeric row labels (three or more rows) give a **line**.
5. Three or more comparable columns over three or more rows give a **heatmap**.
6. Otherwise a **dot** plot. Bars are never the default; you ask for them in `figures.json`.

Every default passes the validator.

## The validator

It runs before anything is drawn. An **error** means the figure is not drawn (`urt figure` exits with 1 and says why). Warnings and notes are drawn and reported.

| Rule | Severity | Finds |
|---|---|---|
| FIG001 | error | Table, column or value the figure needs is missing |
| FIG002 | error | A chart the tool does not draw: pie, 3-D, a second (dual) axis |
| FIG003 | error | Bars that do not start at zero |
| FIG004 | error | Error bars without a stated kind (SD, SEM or CI) |
| FIG005 | error | Error bars without the group size n |
| FIG006 | error | The table never says what its spread columns are (no column name or caption mentions SD/SEM/CI) |
| FIG007 | error | Sibling panels with different axis ranges |
| FIG008 | error | Significance marks without the test and p-value in the table |
| FIG009 | warning | Bars on a small sample (n below 5): show the points instead (Weissgerber et al., 2015) |
| FIG010 | error | Forest plot without an interval |
| FIG011 | warning | Heatmap over columns on different scales |
| FIG012 | warning | Line through fewer than three points |
| FIG013 | info | Bars of single values with no group size |
| FIG014 | error | Title with an invalid reference or a typed number |
| FIG015 | warning | More series than distinct marker shapes |
| FIG016 | warning | Title longer than the publisher allows |
| FIG017 | info | The publisher profile has fields not confirmed (check the journal site) |

`urt check --rules` lists them next to the text rules.

### Checks on the text

| Rule | Severity | Finds |
|---|---|---|
| URT401 | warning | A figure the text never cites |
| URT402 | info | A table the text never uses |
| URT403 | info | A paragraph that lists four or more values a figure already shows |
| URT404 | warning | A validator finding (FIG…), shown with the paper's other flags |

## Greyscale, colour and size

Series differ by marker shape, line dash and bar hatch as well as by colour, so a black-and-white print still reads. Colours come from one constant, `OKABE_ITO` in `packages/core/src/svg.ts`. **The hex values are written from memory and still need checking against Wong (2011, Nature Methods) before release**; the heatmap ramp (10 viridis stops) is approximate too. Figures are drawn at the final size in millimetres, so a 6 pt label is 6 pt on the page.

## Fonts and the PNG renderer

The PNG for Word is drawn by `@resvg/resvg-wasm` (pinned at 2.6.2, MPL-2.0, used unmodified, about 2.5 MB of WASM, no native build). resvg draws text only with the fonts it is given, so the tool bundles **Latin Modern Sans** (regular and bold, `packages/core/fonts`, GUST Font License: free to use and redistribute with the licence text, which sits beside the fonts and goes into the installer's third-party licences). The SVG names `'LM Sans 10'` first and Helvetica/Arial after it, so the PNG looks the same on every machine and the SVG still reads where Latin Modern is not installed. The desktop app stages the font and the WASM file next to its engine (`desktop/layout.ts`).

## Journal profiles

`urt figure --profiles` prints them. Each profile lists what was confirmed and what to check on the journal's site.

| Profile | Widths | Confirmed | Check the journal site |
|---|---|---|---|
| generic (default) | 90 / 180 mm | not a journal | – |
| nature | 89 / 183 mm | widths, text 5–7 pt | file types, resolution, 1.5-column width |
| elsevier | 90 / 140 / 190 mm | widths, 1000 dpi line art | text size, file types |
| ieee | 3.5 in / 7.16 in | widths | text size, file types, resolution |
| plos | 90 / 180 mm (not confirmed) | TIFF or EPS only, files named `Fig1`, `Fig2`…, title ≤ 15 words | column widths, text size |
| science, cell, springer | generic widths | nothing | everything |

**PLOS does not accept SVG.** The tool writes SVG and pgfplots; convert the SVG to EPS or TIFF before uploading. No converter is bundled. With the PLOS profile the files are already named `Fig1.svg`, `Fig2.svg`….

## Captions and alt text

The caption is assembled from the spec, never written by a model: what is plotted, the unit, what the marks and bars show (and "There are no error bars" when none), n per group, the test and the correction, and the source-data file. The alt text describes layout, axes and extremes for someone who cannot see the picture; it is checked to be different from the caption.

A model may write only the **title sentence** (`urt figure --ai`). It may not type a number: every number in it must be a `{{table.row.col}}` reference that resolves, so it is filled from your table. Titles that claim an effect ("significantly", "clearly") or break the rule are dropped and the rule-based title is kept.

## Disclosure

If a model chose the chart type or wrote the title, the export says so, in the place the publisher asks:

| Publisher | Where |
|---|---|
| Elsevier | the figure caption |
| PLOS | the figure legend |
| IEEE, ACM | the acknowledgements |
| others | the AI-use statement |

It names the model, and says "run locally" for a local one. Figures drawn by rules alone add nothing. The switch `disclosure:` in `urt.yaml` turns the whole statement off, as before.

## Model-assisted choice

`urt figure --ai` asks the model you configured for two things only: which chart type from the five (plus which columns), and the title. The answer is validated JSON; if it fails validation, names a column that does not exist, or the validator rejects the result, the rule-based spec is kept. A remote model is sent the first rows of the table; the command says so before it does.

## Not done

- **Word picture size.** The PNG is rendered at 300 dpi (`PNG_DPI` in `figure-png.ts`); journals that ask for 600 dpi line art need the SVG or a re-render. Word shows the SVG with its own fonts if it can, so text widths can differ slightly from the PNG.
- **PLOS TIFF/EPS** are not produced.
- **Panels** are separate figures that share a range (`panel`), not one multi-panel picture.
- **Log axes** are not supported.
- The SVG primitives (`svg.ts`) are chart-agnostic so the method (Graphviz) and CONSORT/PRISMA diagrams can use them later.

# Method and pipeline diagrams

You describe the method; the tool draws the picture. **Code draws every diagram. A model never draws one**, never writes SVG and never places a box. A model may only *propose the structure* (which steps, which arrows), and then every step and arrow has to cite a **method claim of your ledger**; whatever your notes never state is dropped before anything is drawn. You approve the arrows as plain text first.

```powershell
pnpm urt diagram examples/diagram-demo                    # check, draw, write files
pnpm urt diagram gallery examples/diagram-demo            # every theme, both directions, one page
pnpm urt diagram theme rag-pipeline illustrated LR examples/diagram-demo   # save the one you picked
pnpm urt diagram add flow.mmd                             # a Mermaid, text-form, JSON or YAML file
pnpm urt diagram propose                                  # a model proposes steps from the ledger; you approve
pnpm urt diagram icons retriever                          # the icon vocabulary, or the nearest icon to a word
pnpm urt diagram flow prisma --template                   # a PRISMA 2020 or CONSORT counts file to fill in
pnpm urt diagram flow prisma counts.yaml                  # the flow chart, with the sums checked first
```

The demo in [`examples/diagram-demo`](../examples/diagram-demo) has three pipelines: a simple linear one, a retrieval pipeline with a branch and a merge in three stages, and a training loop with frozen and trainable parts and a feedback arrow. [`examples/diagram-figures`](../examples/diagram-figures) has four that use the newer pieces below: a three-panel comparison, a token strip with stacked blocks and a mask matrix, a pipeline with a zoom-in callout, and a PRISMA 2020 flow chart. Twenty-five worked specs are in [`packages/core/assets/diagram-examples`](../packages/core/assets/diagram-examples): twenty are structures re-described from real paper figures (the source link is in each `note`), the rest were written for the newer pieces. The planner shows two or three of them to the model, chosen by how much they share with your method claims.

## What you get

`urt diagram` writes into `out/`:

| File | What it is |
|---|---|
| `figures/<id>.svg` | The diagram at its final physical size (width and height in mm). Plain shapes and text, so it can be edited in Inkscape or Illustrator. For HTML and Markdown. |
| `figures/<id>.png` | The same at 600 dpi, drawn with the bundled fonts. For Word and LaTeX. |
| `figures/<id>.tex` | A `figure` (or `figure*`) environment with `\includegraphics` of the PNG, the caption and `\label{fig:id}`. |
| `figures/<id>.caption.md` | Caption, alt text, size, column, direction, and the smallest text size. |
| `diagrams.html` | All diagrams on one page. |
| `diagrams-gallery.html` | From `urt diagram gallery`: the picker (below). |

`urt export` puts the diagrams into the paper: the SVG in HTML and Markdown, the 600 dpi PNG in Word (the fonts are bundled, so Word shows what you see) and in LaTeX (with `graphicx` in the preamble). **Diagrams are numbered before charts**, so `[fig:rag-pipeline]` becomes "Figure 2" and the first chart in `figures.json` follows the last diagram. Each is placed after the paragraph that cites it; a diagram nobody cites goes after the text and is flagged (URT401).

## Writing a diagram

A diagram is kept in `diagrams.json` in the project folder (a root file, like `figures.json`). Four ways to write one:

**1. From the ledger, with a model** (`urt diagram propose`). The model is told the method claims, the icon vocabulary, a few short rules (5 to 12 steps, one feedback loop, no result charts) and two or three worked examples chosen to resemble your claims, and returns steps and arrows, each with the claim ids that state it. The check then

- drops every step and arrow that cites no *method* claim of the ledger (an observation claim does not count), and says so;
- maps an icon the vocabulary does not have to the nearest one by keyword;
- cuts sub-labels to five words and removes unknown badges;
- drops arrows whose ends were dropped.

You then read the arrows as numbered plain text and answer *y* or *n* before anything is saved or drawn. The spec is marked `"structureBy": "model"`, and the venue's AI-use rules apply (below). If the model is remote, the method claims are sent to its provider, and the command says so first.

**2. By hand, as JSON or YAML.** The spec itself (next section). `urt diagram add spec.yaml`.

**3. The text form** (`urt diagram add flow.txt`, `urt diagram --text-form`):

```
title: Hybrid retrieval pipeline
theme: illustrated
stage prep: Data preparation [blue]
corpus: Paper corpus | PDF to plain text | shape=pages stage=prep claim=m1
chunk: Chunk and embed | 512-token chunks | stage=prep claim=m2
index: Index | | shape=database icon=database claim=m3
corpus -> chunk : split into pieces [claim=m2]
chunk -.-> index : optional
index ~> chunk : re-index
```

**4. Basic Mermaid** (`urt diagram add flow.mmd`): `flowchart LR` or `TD`, nodes `A[Label]` `A(Label)` `A[(Database)]` `A((Circle))` `A{Decision}` `A>Bubble]` `A[[Pages]]`, arrows `-->`, `---`, `-.->`, `==>` with `-->|label|` or `-- label -->`, chains, `A & B --> C`, and `subgraph id [Title] … end` (which becomes a stage). Styling lines (`style`, `classDef`, …) are ignored: the theme styles the diagram. Icons are matched from the labels. Imported Mermaid has no claims, so the checks list the steps that still need one.

## The spec

```json
{
  "diagrams": [
    {
      "id": "training-loop",
      "title": "Adapter training with a frozen encoder.",
      "theme": "illustrated",
      "direction": "auto",
      "stages": [{ "id": "model", "title": "Model", "color": "purple" }],
      "nodes": [
        { "id": "encoder", "label": "Pretrained encoder", "sub": "frozen backbone", "icon": "encoder",
          "shape": "card", "stage": "model", "badges": ["frozen"], "claimIds": ["m2"] }
      ],
      "edges": [
        { "from": "optimizer", "to": "adapter", "label": "weight update", "style": "feedback", "claimIds": ["m6"] }
      ]
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `nodes[].shape` | `card` (default), `pages` (a corpus), `database`, `model` (a card with a thin inner outline, no extras that could touch an arrow), `bubble` (text a model wrote), `thumbnail` (your own picture: `image`, a PNG, JPEG or SVG in the project folder), `box`, `circle` (a decision, a start, an end). |
| `nodes[].label`, `sub` | The label, and a few words under it (**five at most**; up to twelve when they are symbols or values, such as `k = 5, T = 0.7 and p = 0.9`). Both accept the rich-label markup below. |
| `nodes[].icon` | An id from the vocabulary (`urt diagram icons`). Any other word is matched by keyword. |
| `nodes[].badges` | `frozen` (snowflake), `trainable` (flame), `optional`, `new`. Each badge in use gets an entry in a legend drawn under the diagram. |
| `nodes[].color`, `key` | A colour that *carries meaning* (not just grouping), explained by `"key": [{"color": "blue", "text": "your model"}]` (DGM118). Colour names are roles: blue, green, orange, purple, rose, teal, grey; each theme chooses the actual shades. |
| `nodes[].claimIds`, `edges[].claimIds` | Ids of the ledger's **method** claims that state this step or connection. |
| `edges[].kind` | What the arrow means: `operation` (a forward step), `gradient` (the backward pass), `data` or `control`. Each has its own colour and line pattern, and the ones in use get an entry in the legend (reword with `arrowKey`). |
| `edges[].step`, `nodes[].step` | A step number on the arrow or the node's corner, so the reader can follow the order. |
| `edges[].style` | `solid` (data flow), `dashed` (optional or indirect), `feedback` (returns to an earlier step; dash-dot, drawn around the outside). |
| `stages` | Labelled, numbered panels. Stage colours only group; they are numbered and titled, so colour is never the only cue. A stage with `"parent": "<stage id>"` is drawn inside that stage; one with `"band": true` is a full-width phase band (PRISMA, CONSORT). |
| `direction` | `auto` (default), `LR` or `TB`. |
| `wrap` | `auto` (default), `none`, or 2–6 rows. |
| `width` | `auto` (default), `single`, `double`, or millimetres. |
| `profile` | The journal profile of [FIGURES.md](FIGURES.md) (Elsevier by default for 89/183 mm). |
| `theme` | `classic`, `clean`, `illustrated`, `3d`, `sketch`. |
| `structureBy`, `aiModel` | Who proposed the structure. Set by `propose`. |
| `align` | Groups of node ids that sit side by side. |

## Pieces from real paper figures

These come from a study of 61 published figures (their common shapes, and what a small model can be asked to propose). All of them are plain SVG shapes and text in every theme, and none needs a new dependency.

| Piece | How |
|---|---|
| **Multi-panel figure** | `"panels": [{ "id", "title", "nodes", "edges", … }]` instead of `nodes`. Each panel is laid out on its own and placed in a grid at the **same scale**, lettered (a), (b), (c). `"grid": {"cols": 3, "letters": true}` (left out: one to three columns are tried and the largest text wins); `rowLabels` and `colLabels` are headings shared by the rows and columns; one legend covers the figure. |
| **Zoom-in callout** | `"zoom": [{"panel": "overview", "node": "rerank", "to": "detail"}]` draws a dashed region around the node and two lines out to the panel that shows it expanded. |
| **Text and code cards** | `"shape": "text"` with `"body"`: a real sentence, with `{{highlighted spans\|rose}}`. `"shape": "code"`: lines of code with coloured tokens in a window frame. |
| **Chat** | `"shape": "chat"` with `"turns": [{"who": "user", "text": "…"}, {"who": "assistant", …}]`: alternating bubbles (`system` is a grey note). |
| **Token strip** | `"shape": "tokens"`, `"items": ["The", "cat", "{{sat\|rose}}"]`. |
| **Stacked blocks** | `"shape": "stack"`, `"items": ["Self-attention", "Feed-forward"]`, `"repeat": "×L"` (a bracket and the multiplier). On other nodes `repeat` draws a ghost copy and a tag. |
| **Card stack** | `"shape": "cards"`, `"count": 8`: N copies, such as experts, with "×N". |
| **Matrix or mask** | `"shape": "matrix"`, `"grid": {"rows": 6, "cols": 6, "pattern": "causal"}` (patterns: full, causal, diagonal, checker, blocks, random) or explicit `cells`. |
| **Cuboid** | `"shape": "cuboid"`: a tensor, with its shape in `sub`. |
| **Thumbnail upgrades** | `"shape": "thumbnail"` also takes `grid` (a mosaic of rows × columns), `overlay` (a `box` or `mask` over the picture, as fractions of its size), `callouts` (letters on the picture) and `"frame": "screenshot"`. |
| **Counts in nodes** | `"n": 1030` draws "*n* = 1,030" inside the node. |
| **Decision, join, more** | `"shape": "diamond"` (a yes/no decision), `"join"` (a small circle: OR, AND), `"dots"` ("…"). |
| **Hero node** | `"size": "hero"`: the one block that is the point, drawn about 1.3 times larger. Use it once. |
| **Arrow classes** | `edges[].kind` (above). |

### Rich labels

Labels, notes, items and edge labels may use a little markup, drawn with SVG `tspan` (no extra font): `X_v` and `X_{vision}` (subscript), `W^2` and `W^{-1}` (superscript), `*x*` (italic, for a symbol; the opening `*` follows a space), `{{word|blue}}` (a colour role; `{{word}}` alone is bold) and `\_` `\^` `\*` `\{` for the literal character. Markup that does not close is plain text. The bundled fonts have no maths symbols (∈ ∂ ≤ …): DGM119 reports one before it is drawn as a blank; write `in`, `d`, `<=` instead.

## Flow charts: PRISMA 2020 and CONSORT

```powershell
pnpm urt diagram flow prisma --template > counts.yaml     # numbers that add up; replace them with yours
pnpm urt diagram flow prisma counts.yaml                  # check the sums, save prisma-flow in diagrams.json, draw it
pnpm urt diagram flow consort counts.yaml --claim m3      # the method claim the boxes cite (default: the ledger's first)
```

The preset supplies the phase bands (Identification, Screening, Included), the side boxes for exclusions, the decision and the arrows; you supply the counts (JSON or YAML). For PRISMA 2020, the databases-and-registers path is always drawn; adding `otherSources` (with optional `otherSought`, `otherNotRetrieved`, `otherAssessed`, `otherExcluded`) draws the second version's other-methods path into the same inclusion box. **The sums are checked before anything is drawn** (DGM120): records identified minus records removed is records screened; screened minus excluded is reports sought; sought minus not retrieved is assessed; assessed minus excluded is included (with every reason added up, across both paths when `otherSources` is given); for CONSORT, assessed minus excluded is randomised, the arms' allocated numbers add up to the number randomised, received plus not received is allocated, and allocated minus lost minus excluded from analysis is analysed. A sum that does not hold is reported with the figure it should have been; the chart is still drawn so you can see it. **The box labels (DGM121) follow the wording of the published PRISMA 2020 (new reviews, both versions) and CONSORT 2025 (Figure 1) templates; still compare them with the published figures before submission, as templates are revised from time to time.** In PRISMA 2020, `*` asks you to report counts for each database or register separately if practicable, and `**` asks how many records were excluded by a human versus automation tools, if any were used. In CONSORT 2025, the template's `(give reasons)` prompts are left out of finished charts. The numbers in the bundled examples are invented.

## Layout

Graphviz (`@hpcc-js/wasm-graphviz`, pinned, compiled to WebAssembly) is used only for positions: stages are clusters, node sizes are measured from the bundled fonts, and the splines come from its JSON output. Our own code draws everything. Wrapping, the connectors between rows, and feedback loops are routed by our own code.

The tool tries both directions and one to three rows, in the single and the double column of the profile, and keeps the arrangement whose text is largest at the figure's width: one row before a column before stages as rows before anything folded; stages are not cut across rows when a wider column avoids it. Panels stacked on top of each other get one width, with their contents centred. Layouts where a feedback arrow crosses a forward arrow are passed over when a tidy one exists. A stage is kept whole when any arrangement allows it; one folded onto two rows gets a plain "(continued)" label on its second piece, shortened or moved when an arrow needs the room. Connectors that meet one side of a node get separate points along it, and a connector whose route would run through an unrelated node goes round by a side channel. Text stops growing at the profile's largest size. If you set `direction` or `wrap`, that is used. Linear pipelines, stages in panels, branch and merge, two-stream (encoder/decoder, teacher/student) with `align`, feedback loops, long pipelines wrapped onto a second row, and inputs and outputs as thumbnails, page stacks and data icons are all covered by the demos and tests.

## Themes and the gallery

| Theme | Look | Notes |
|---|---|---|
| `classic` | Black and white boxes, Latin Modern Roman, dashed panels | Prints in black and white; fills are distinct greys. |
| `clean` | Flat rounded cards, Inter, soft panel tints | The default. |
| `illustrated` | Soft shadows, coloured sticker icons in discs, pill headings | Follows the approved mockup (kept as `packages/core/test/fixtures/pipeline-illustrated-mockup.svg`). |
| `3d` | The same, with 3D pictures for icons | The 3D pictures exist for 43 of the icons (a small pack); the others fall back to stickers. |
| `sketch` | Hand-drawn lines with a seeded wobble, Patrick Hand | The same picture every time. Drawn with our own code; rough.js is not needed. |

`urt diagram gallery` draws your diagram in every theme and both directions at the size it will have in the paper, on one page (`out/diagrams-gallery.html`). A menu previews it in greyscale and as protanopia, deuteranopia and tritanopia. Each picture has a button that copies `urt diagram theme <id> <theme> <LR|TB>`, which saves the theme and direction in the spec. The default theme is `clean` until you pick.

**Colour proofing.** Each theme is checked for text contrast on its cards and for role pairs that look alike for colour-blind readers (Machado simulations, ΔE) and in greyscale (`paletteReport`). Because stage colours only group, a finding matters only where a colour carries meaning, so DGM110 is raised for **node colours with a `key`**, not for stage tints.

## Checks

Before drawing (and in `urt check`, rule URT405):

| Rule | Severity | Finds |
|---|---|---|
| DGM100 | error | `diagrams.json` or an entry that cannot be read |
| DGM101 | error | An arrow to a step that does not exist |
| DGM102 | error | Two steps with the same id |
| DGM103 | warning | A step in a stage that does not exist |
| DGM104 | warning | A step that cites no ledger claim (a note while there is no ledger) |
| DGM105 | warning | An arrow that cites no ledger claim (a note while there is no ledger) |
| DGM106 | warning | A claim id that is not in the ledger, or is not a method claim |
| DGM107 | error | Overlapping nodes or labels |
| DGM108 | warning | Text under 6 pt at the figure's width |
| DGM109 | info | A feedback arrow, or one that joins a branch or merge, without a label |
| DGM110 | warning | Meaningful colours that look alike for colour-blind readers or in greyscale |
| DGM112 | error | A thumbnail whose picture is missing |
| DGM113 | info | An icon that is not in the vocabulary (the nearest is drawn) |
| DGM114 | info | More than seven steps in a row, or more than four colours |
| DGM116 | warning | A step no arrow touches |
| DGM117 | warning | A loop of ordinary arrows (mark the returning one `feedback`) |
| DGM118 | warning | A colour used for meaning without an entry in `key` |
| DGM119 | warning | A character the theme's bundled font lacks (it would be drawn blank) |
| DGM120 | warning | Counts in a flow chart that do not add up (the sum it should have been is given) |
| DGM121 | info | Flow-chart box labels to compare with the published figure |

A diagram with an error is not drawn into the paper; the rest are.

## Captions, alt text and the AI-use disclosure

The caption and the alt text are built from the checked graph (stages, steps in order, connections, badges); no model writes them. Your `title` is the first sentence, or a plain sentence is built from the steps.

When a model proposed the structure, the venue's rule for figures applies, as for model-assisted charts ([FIGURES.md](FIGURES.md)): Elsevier gets a sentence in the caption, PLOS in the figure legend, IEEE and ACM in the acknowledgements, and other venues in the AI-use statement. The sentence says the steps and connections were proposed with the named model from the authors' notes, that the authors checked them, and that the diagram was drawn by code. Researcher-written diagrams get nothing. `disclosure: false` in `urt.yaml` turns the sentences off, as for every other part of the statement.

## Icons, fonts and licences

The vocabulary has 169 icons, each with keywords (`urt diagram icons`). Nothing is a runtime dependency: the icon bodies and pictures are copied files, regenerated by `node scripts/build-icons.ts` (downloads only the named pictures) and `node scripts/build-fonts.ts`.

| What | Licence | Size |
|---|---|---|
| Fluent Emoji (Microsoft), flat vector bodies (stickers) | MIT | in `icons.json`, 363 KB with the outlines |
| Fluent Emoji, 3D pictures at 128 px, 43 icons | MIT | 608 KB |
| Lucide, outline bodies (some from Feather) | ISC (Feather MIT) | in `icons.json` |
| Inter Regular and Bold | SIL OFL 1.1 | 66 KB each |
| Patrick Hand | SIL OFL 1.1 | 30 KB |
| Latin Modern Roman Regular and Bold | GUST Font License | 109 KB each |
| `@hpcc-js/wasm-graphviz` (Graphviz inside is EPL-1.0) | Apache-2.0 | npm package, bundled into the desktop app |

The files and licence texts are in `packages/core/assets` and `packages/core/fonts`; [`assets/NOTICES.md`](../packages/core/assets/NOTICES.md) lists them, and the desktop app's `THIRD_PARTY_LICENSES.txt` includes them.

# Ultimate Research Tool

**You do the research. It writes the paper.**

Paste your notes, results and references — or a draft you already have — and get a properly structured paper in the genre and field you choose. Every number is tied to your data, every citation comes from your own references, and it runs on your computer with a local model or any AI provider you connect.

> Status: early (v0.1). Writing quality depends heavily on the model you use — see the benchmark below.

## A toolbox for research

The app is a set of tools that share the same models and the same learning. The home screen (`urt serve`) shows one card per tool, and one click opens the full tool.

| Tool | Status |
|---|---|
| **Writing**: your research in, a finished paper out | ready |
| **Reviewer simulation**: the objections reviewers are likely to raise, before they do | ready |
| **Response to reviewers**: every comment numbered, answered, tracked and turned into the letter | ready |
| **Literature search**: OpenAlex and arXiv, grouped by theme, a reading list, one click into `refs.bib` | ready |
| **Paper reader**: PDF summaries and answers where every sentence quotes its passage | ready |

Shared by every tool:
- **Models**: any AI you connect.
- **Learning**: the app keeps improving from real papers and from your decisions; see [docs/LEARNING.md](docs/LEARNING.md).

Adding a tool means adding an entry in `packages/core/src/tools.ts` and its screen in the web page.

## Reviewer simulation

Open a paper from your workspace or paste one (web page, or `urt review <paper folder | file>`; PDF, Markdown, text and LaTeX work). You get the likely objections, major ones first, each with the exact sentences that invite it and a suggested fix.

- **Without any model** it looks for: statements with no source and claims with no data behind them, missing limitations, absolute and causal wording an observational design cannot carry, priority claims, improvements with no baseline, differences with no test or spread, "significant" with no p-value, small samples, a method too short to reproduce, comparisons without numbers, and an abstract that disagrees with the paper.
- **With a model** (any provider; `--no-model` switches it off) the rest is added. The model must point at sentences by their id; objections that point nowhere or bring in numbers the paper does not contain are dropped.

The review is saved with the paper (`out/review.md`). A model that only reviews is not listed in the paper's AI-use statement.

## Response to reviewers

Paste the reviews as you received them, for a paper in your workspace or a pasted one (web page, or `urt respond <paper> reviews.txt`).

- Reviews are split into numbered points per reviewer (R1.1, R1.2, …, editor comments too) without a model, and each point is tied to the sentences it is about. You can edit a point or join two that were split apart.
- For each point you choose: change the paper, rebut, or answer; write the change and the reply, and mark it done. When a tied sentence of the paper changes, the point says so.
- A model can draft the unanswered replies. Drafts that bring in numbers found in neither the paper nor the comment are rejected, and a reply never claims a change was made: that is yours to mark.
- The letter (`.docx` and `.md`) quotes every comment and answers it. Until every point is done it is headed as a draft, and unfinished changes show as pending.

```bash
pnpm urt respond papers/my-paper reviews.txt          # split and match
pnpm urt respond papers/my-paper --draft              # draft open replies with the paper's model
pnpm urt respond papers/my-paper --done R1.1,R2.3 --letter
```

## Literature search

Search a topic, or the claims of one of your papers (those without a source first), in the web page or with `urt search`.

- Results from **OpenAlex** and **arXiv** are merged (one entry per work), marked if retracted, and grouped by theme: by their topics without a model, or named by a model if you ask.
- Keep works on a **reading list** with notes, and add chosen ones to a paper's `refs.bib` as BibTeX. Works already there are skipped.
- Only the search words are sent (to `api.openalex.org` and `export.arxiv.org`, as `UltimateResearchTool/0.1`). OpenAlex gives a small daily allowance without a key, shared by your network; a free key of your own raises it (`urt keys set openalex`, or save it on the search screen).

```bash
pnpm urt search "remote work burnout teachers"
pnpm urt search papers/my-paper --claims
pnpm urt search --add 1,4 --to papers/my-paper
```

## Paper reader

Open a PDF (or Markdown, text, LaTeX) in the web page, or `urt read paper.pdf`.

- **Summary**: every sentence comes with the quote and the passage (section and page) it comes from. The quote is checked against the paper's text, and sentences that cannot be traced, or carry a number their passage does not have, are dropped.
- **Questions**: answered from the passages that match, again with checked quotes. If the paper does not answer, it says so and shows the closest passages.
- Without a model (`--no-model`) you get the paper's own key sentences and best-matching passages. The file is read on your computer; a remote model, if you choose one, receives passages of it. Scanned PDFs need OCR first.

## Keeps improving

- **Learn from real papers:** `urt learn <folder> --field <id>`, or **Learning** in the web page. It keeps example paragraphs per section and the word frequencies of real writing in your field. The writer follows those examples, and the checker stops flagging words your field really uses.
- **Learn from your decisions:** every **Keep original** on a rewritten paragraph is saved.
- **Train anywhere, use here:** import knowledge packs built elsewhere, export training data (`urt learn --export`) to fine-tune a model anywhere, connect it in Models, and compare with `urt bench`.

## Writing: two ways to use it

**1. Write from my research.** Paste everything in one box: what you studied, what you did, your results (tables pasted from Excel or Word, or sentences with numbers), what you think it means, and your references (BibTeX or a plain list). The tool sorts it into notes, tables and references, builds the list of claims the paper makes, and writes the whole paper.

**2. Improve an existing draft.** Paste a paper you already have — for example one written with ChatGPT or another AI. Every paragraph is rewritten into clear, specific academic prose in the genre's style (and your own voice, if you add a sample of your writing). Every number, p-value, citation and formula is **locked**: it is swapped out before the model sees the paragraph and put back afterwards, and a rewrite that loses or invents one is rejected. A Changes view shows before and after side by side.

Both end with the same checks and exports.

## What makes it different

- **Numbers by reference.** When writing from research, the model never types a result: it writes `{{table.row.column}}` and the tool fills in the value from your data. Differences and relative changes are computed, not guessed. Hover any number in the report to see its source.
- **Nothing lost, nothing mislabelled.** Every sentence of your notes that describes what was done reaches the Methods. Statistics written as `d = 0.48` or `p < .001` are read by the tool, not guessed by the model, and design details (sample size, scale ranges) never turn into "results". The checks catch `n =` before something that is not a count, a statistic under another one's name, "significant" next to a p-value that says otherwise, and arithmetic across different measures.
- **Citations by key.** The model can only cite references you provided. A claim that needs a missing source is marked `[citation needed]`. References are never invented.
- **Genres that really differ.** Each genre has its own sections and target lengths, writing style, what the claim list focuses on, and genre-specific checks:

  | Genre | Sections | Special |
  |---|---|---|
  | Research article | Introduction · Methods · Results · Discussion · Conclusion | results tied to data |
  | Conference paper | + Related Work · Method · Experimental Setup | expects a contributions statement |
  | Short paper | Introduction · Methods · Results · Discussion | one finding, no padding |
  | Review article | Introduction · Scope · Current Evidence · Open Problems · Future Directions | flags uncited claims about the literature |
  | Systematic review | PRISMA-style Methods and Results | flags uncited claims and personal opinion |
  | Thesis chapter | + Background · Chapter Summary, longer sections | expects signposting to the rest of the thesis |
  | Case report | Introduction · Case Presentation · Discussion · Conclusion | flags details that could identify a person |
  | Position paper | Introduction · The Argument · Objections and Responses · Recommendations | flags over-hedging |
  | Technical report | Summary first · Approach · Findings · Recommendations | bottom line first |
  | Research proposal | Background · Aims · Approach · Expected Outcomes and Risks | flags planned work written in the past tense |
- **Fields.** General, CS & engineering, life sciences, social sciences, physical sciences, humanities.
- **Checks reviewers would make**: numbers typed by hand, missing citations, vague comparisons ("significantly improves" with no number), stacked hedges, priority claims ("the first…"), sentences repeated across sections, generic openers, filler words.
- **Consistency across the whole paper** (no model needed): the abstract against the results, one way of writing each quantity, abbreviations defined once and then used, one spelling per term. All rules are listed in [docs/CHECKS.md](docs/CHECKS.md).
- **A specificity coach** (no model needed). Every comparison without a number ("improves", "higher than", "outperforms", "significantly") is looked up in your tables. When the sentence names the measure and what is compared, the coach offers the values as `{{table.row.column}}` links, one click (or `urt check --attach`) to add. When it cannot tell, or your table shows the opposite, it asks you instead. Claims without evidence get the same treatment before anything is written.
- **Figures from your result tables** (`urt figure`): dot, strip, line, grouped bar, heatmap and forest plots, drawn by code (never by a model) at the journal's column width, with captions, alt text and source data. A validator refuses bars that hide the data, error bars without SD/SEM/CI and n, and stars without a test and p-value. See [docs/FIGURES.md](docs/FIGURES.md).
- **Method and pipeline diagrams** (`urt diagram`): boxes and arrows drawn by code in five themes (classic, clean, illustrated, 3D, sketch), sized for one or two journal columns, with SVG and 600 dpi PNG, captions and alt text. Every box and arrow must cite a method claim of your ledger; a model may only propose the steps, and you approve the arrows first. Write one as JSON, YAML, a small text form or basic Mermaid. See [docs/DIAGRAMS.md](docs/DIAGRAMS.md).
- **Exports** to Word (.docx), LaTeX (.tex + refs.bib), Markdown and an HTML report. An [AI-use statement](#ai-use-statement-for-your-publisher) in your publisher's wording is included by default and can be switched off per paper.

## AI-use statement for your publisher

Choose a publisher in a paper's Settings (or `venue:` in `urt.yaml`, or `--venue`) and the export uses its wording and puts the statement where it asks:

| `venue` | Where | Policy page checked |
|---|---|---|
| `elsevier` | its own declaration immediately before the references | 2026-11-30 (policy June 2026) |
| `springer-nature` | "AI Use Declaration" before the references | 2026-11-30 |
| `taylor-francis` | disclosure statement before the references | 2026-11-30 |
| `ieee` · `wiley` · `acl` · `plos` · `icmje` | in the acknowledgments (ICMJE also gets a cover-letter sentence) | 2026-11-30 |

Any venue name that mentions a publisher selects it ("IEEE Access"); other venues get the general statement. Each policy is a skill file in `packages/core/skills/venues/` with the source URL, the date it was checked and its main rules, shown beside the statement. Only policies read from the publisher's own page are included; add yours in `<project>/skills/venues/`. Policies change: read the linked page before you submit.

## Reference hygiene

`urt refs <dir>` (or **References** in a paper's Check tab) checks `refs.bib`:

- on this computer: duplicates, incomplete entries, malformed DOIs, and volume or pages typed into the journal field;
- at Crossref, when you ask: missing DOIs and fields, DOIs that belong to another paper, and **retractions**, corrections and expressions of concern. A paper that cites a retracted work gets an error in its checks.

A lookup sends each reference's DOI, or its title with first author and year, to `api.crossref.org`, with the client name `UltimateResearchTool/0.1` and nothing else; `--offline` sends nothing. Proposed changes are listed first and applied only when you confirm (`--apply`); existing fields are never overwritten by Crossref, and the old file is kept in `.urt/`.

## Install on Windows

The installer gives you the app in its own window, with nothing else to install: no Node.js, no pnpm, no terminal. Run `Ultimate-Research-Tool-Setup-<version>.exe`; your papers are kept in `Documents\Ultimate Research Tool`. AI models are not included, so connect one under **Models**. The installer is not signed, so Windows warns before running a downloaded copy.

No release is published yet: build the installer from this folder (with Node.js and pnpm) with `pnpm desktop`, and find it in `dist/desktop/installer/`. Details: [docs/DESKTOP.md](docs/DESKTOP.md).

## Quick start

From the source folder. Requires Node.js 22.18+ and pnpm.

```bash
pnpm install
pnpm urt serve papers        # open http://localhost:4477 — paste and go
```

The page runs only on your computer: the server answers only to `localhost` and refuses requests that other websites try to send to it.

On Windows you can also double-click **`Ultimate Research Tool.cmd`** (after `pnpm install`), or run `pnpm urt app --shortcut` for a desktop icon: the app opens in its own window. See [docs/DESKTOP.md](docs/DESKTOP.md).

Try the samples: paste `examples/paste-notes-sample.md` into **Write from my research**, or `examples/ai-draft-sample.md` into **Improve an existing draft**.

From the command line:

```bash
pnpm urt quick examples/paste-notes-sample.md --genre research-article --field social-sciences
pnpm urt revise examples/ai-draft-sample.md --genre short-paper
pnpm urt write examples/hybrid-retrieval      # a full project folder (see below)
```

## Models: connect anything

31 providers, in five groups (`urt providers` lists them with their status):

| Group | Providers |
|---|---|
| Use a subscription you already have | Claude Pro/Max (via Claude Code), ChatGPT Plus/Pro (via Codex CLI), Google account (via Gemini CLI), GitHub account (GitHub Models) |
| Run on this computer (free, private) | Ollama, LM Studio, Jan, llama.cpp server, vLLM |
| Cloud AI with an API key | Anthropic (Claude), OpenAI, Google Gemini, Mistral, DeepSeek, xAI (Grok), Cohere, Perplexity, Qwen, Moonshot (Kimi), Zhipu (GLM), Azure OpenAI, Amazon Bedrock |
| One key, many models | OpenRouter, Groq, Together AI, Fireworks, Cerebras, Hugging Face, NVIDIA NIM |
| Anything else | Any OpenAI-compatible server, or any command-line AI tool |

Add keys in the web page (**Models**) or with `urt keys set <provider>`. They are stored only on your computer (`~/.urt/keys.json`) or read from environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …), and sent only to their own provider.

**Using a subscription instead of a key:** install the vendor's official command-line tool and sign in once: `claude` (Claude Code, for Claude Pro/Max), `codex` (Codex CLI, for ChatGPT Plus/Pro) or `gemini` (Gemini CLI, for a Google account). Then pick it as the provider. Each request goes through that tool, run in an empty temporary folder so it can't touch your files; usage counts against your plan and the vendor's terms apply. Any other AI tool that reads a prompt on standard input works too (provider `command`, set `model.command`).

### Which model writes papers best? (`urt bench`)

Our own benchmark runs three short tasks that mirror real use and scores them without asking another AI to judge:

1. **Claims** — turn notes and a results table into a valid claim list (structured output, no invented references).
2. **Draft** — write a Results paragraph: every number linked to the data, none typed by hand, few style problems.
3. **Revise** — improve an AI-sounding paragraph: locked numbers and citations kept, AI patterns reduced.

Score out of 100 = reliability (50) + writing quality (30) + speed (20).

```bash
pnpm urt bench --provider ollama --model gemma4:12b
pnpm urt bench --list
```

The **Models** page shows the project's results (`benchmarks/leaderboard.json`) next to your own. See [benchmarks/](benchmarks/) for the current table.

**Local models:** prefer models without a thinking mode for drafting — thinking-only models can spend their whole output budget reasoning. Local models write one paragraph per request (steadier); hosted models write whole sections (better flow). Override with `model.draftUnit`.

## Use it from other AI assistants

`urt mcp` is a small [MCP](https://modelcontextprotocol.io) server with tools to write, revise, check and export papers, limited to your papers folder and to local models unless you set up another. Setup for Claude Code, Claude Desktop and others: [docs/MCP.md](docs/MCP.md).

```bash
claude mcp add research -- node /path/to/ultimate-research-tool/packages/cli/src/main.ts mcp --workspace /path/to/papers
```

## A paper project

Each paper is a plain folder (the web page keeps them in `papers/`):

```
my-paper/
  urt.yaml        title, genre, field, model, mode (write | revise), disclosure
  notes.md        your notes (write mode)
  results/*.csv   one table per file (write mode)
  refs.bib        your references (write mode)
  original.md     your draft (revise mode)
  samples/        optional: your own writing, for voice
  skills/         optional: your own genres and fields (see below)
  .urt/           generated: claims, outline, draft, revisions, log of what was sent where
  out/            paper.docx, paper.tex, refs.bib, paper.md, report.html
```

## Skills: add your own genres and fields

Genres, fields and publisher AI policies are Markdown files with a short YAML header — see `packages/core/skills/`. Copy one into `<project>/skills/genres/` (or `fields/`), change the sections, target lengths and style rules, and set `genre:` in `urt.yaml`. A project's own skills override the built-in ones with the same id.

## Commands

| Command | What it does |
|---|---|
| `urt app [--shortcut]` | The app in its own window; make a desktop shortcut |
| `urt serve [folder]` | The web page: new paper from a paste, your papers, models and benchmark |
| `urt quick <file>` / `urt revise <file>` | One-shot: paste file in, finished paper out (`--genre --field --venue --title --provider --model --samples --out`) |
| `urt init [dir]` | Create an empty project to fill in by hand |
| `urt write [dir]` | Claims → outline → sections → abstract → check → export (`--fresh` to start over) |
| `urt ledger` / `outline` / `draft [--section id]` | Run one step; edit `.urt/ledger.json` in between |
| `urt check [--attach] [--rules]` / `urt export --format docx,tex` | Check again (and add the values the coach found, or list the rules) / export again |
| `urt review <paper> [--no-model]` | Likely reviewer objections, tied to sentences |
| `urt respond <paper> [reviews-file]` | Point-by-point response: split, track, draft, write the letter |
| `urt search <topic>` · `<paper> --claims` | Search OpenAlex and arXiv; `--keep` to the reading list, `--add … --to` a paper |
| `urt read <file.pdf> [--ask "…"]` | Grounded summary of a paper, or an answer with quoted passages |
| `urt refs <dir> [--offline] [--apply]` | Check references, look up DOIs and retractions at Crossref, apply changes after confirming |
| `urt venues` | Publisher AI-use policies, with source and date checked |
| `urt genres` · `urt providers` · `urt keys set <provider>` | Genres and fields · providers and key status · save a key |
| `urt models [dir]` · `urt bench` | Test the configured model · benchmark a model |
| `urt tools` | List the tools in the app |
| `urt mcp [--workspace <folder>]` | MCP server for other AI assistants |
| `urt learn <folder> --field <id>` · `--list` · `--import <pack.json>` · `--export <file.jsonl>` | Learn from real papers · see what was learned · bring in a pack built elsewhere · export training data |

## Development

```bash
pnpm test        # unit tests (no model needed)
pnpm typecheck
pnpm desktop     # the Windows installer (downloads the packaging tools the first time)
```

`packages/core` is the engine (tables, references, writer, reviser, importer, checks, exports, the research tools, model adapters, benchmark, skills); `packages/cli` is the command line, the local web page and the MCP server; `desktop` is the Windows app and its installer, a pnpm project of its own. Plan and roadmap: [docs/vision-and-writing-module.md](docs/vision-and-writing-module.md).

## License

Apache-2.0

# Ultimate Research Tool

**You do the research. It writes the paper.**

Give it your notes, your result tables, and your references. It writes a properly structured paper in your field's conventions, with **every number linked to your data** and **every citation taken from your own library**. It runs on your computer with a local model (Ollama) or with your own API key.

> Status: early (v0.0.1). The writing pipeline works end to end; quality depends heavily on the model you use.

## Why it's different

- **Numbers by reference.** The model never types a result. It writes `{{main.ours.accuracy}}`, and the tool fills in the value from your CSV. Differences and relative changes (`{{a - b}}`, `{{pct(a, b)}}`) are computed, not guessed. Hover any number in the report to see the cell it came from.
- **Citations by key.** The model can only cite entries in your `refs.bib`. A claim that needs a source it doesn't have becomes `[citation needed]`. References are never invented.
- **Your thinking stays in charge.** The paper is written from a *claim ledger*: a list of the claims your notes and data support, which you can edit before anything is written.
- **Any field.** Field packs cover conventions for general, CS/engineering, life sciences, social sciences, and physical sciences. Paper types: research article (IMRaD), conference paper, short paper.
- **Checks reviewers would make.** It flags typed numbers that aren't in your data, missing citations, vague comparisons ("significantly improves" with no number), stacked hedges, generic openers, and filler.
- **Exports** to Word (.docx), LaTeX (.tex + refs.bib), Markdown, and an HTML report, with an AI-use statement included.

## Quick start

Requires Node.js 22.18+ and pnpm.

```bash
pnpm install
pnpm urt write examples/hybrid-retrieval     # write the example paper
pnpm urt serve examples/hybrid-retrieval     # open http://localhost:4477
```

Your own paper:

```bash
pnpm urt init my-paper --title "My paper" --field life-sciences
# fill in my-paper/notes.md, add results/*.csv and refs.bib
pnpm urt write my-paper
```

## A paper project

```
my-paper/
  urt.yaml        title, authors, field, paper type, model
  notes.md        what you did, found, and think it means (bullet points are fine)
  results/*.csv   one table per file; first row = headers, first column = row labels
  refs.bib        your references (export from Zotero, Mendeley, Google Scholar)
  samples/        optional: 2–5 pieces of your own writing, for voice
  .urt/           generated: ledger.json (editable), outline.json, draft.json, log.jsonl
  out/            paper.docx, paper.tex, refs.bib, paper.md, report.html
```

## Commands

| Command | What it does |
|---|---|
| `urt init [dir]` | Create a project with guidance files |
| `urt write [dir]` | Ledger → outline → sections → abstract → check → export (`--fresh` to start over) |
| `urt ledger` / `outline` / `draft [--section id]` | Run one step; edit `.urt/ledger.json` in between |
| `urt check [dir]` | Run the checks on the current draft |
| `urt export [dir] --format docx,tex` | Export again after edits |
| `urt serve [dir]` | Local web page: edit notes and claims, rewrite sections, download files |
| `urt models [dir]` | Test the configured model |
| `urt fields` | List field packs and paper types |

## Models

Set `model` in `urt.yaml`:

```yaml
model:
  provider: ollama          # ollama | anthropic | openai | gemini | openrouter | openai-compatible
  name: gemma4-coder:latest # e.g. claude-opus-5-5 for anthropic
  # baseUrl: http://localhost:1234/v1   # for openai-compatible servers such as LM Studio or vLLM
  # contextTokens: 16384    # ollama: context window to load the model with
```

API keys are read from environment variables: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`. They are never written to disk by the tool. Every model call is recorded in `.urt/log.jsonl` (which provider, how many characters were sent), and the web page shows it under *Export → What was sent where*.

**Choosing a local model.** Small local models (7–8B) produce usable first drafts but can miss details; larger local or hosted models write noticeably better papers. Prefer models **without a thinking mode** for drafting: thinking-only models (e.g. some Qwen3 variants) can spend their whole output budget reasoning before writing anything. Local models write one paragraph per request (steadier on small models); hosted models write whole sections (better flow). Override with `model.draftUnit: section | paragraph`. If your GPU is busy or small, lower `model.contextTokens` or pick a smaller model.

## Development

```bash
pnpm test        # unit tests (no model needed)
pnpm typecheck
```

Code layout: `packages/core` (engine: tables, references, writer, checks, exports, model adapters) and `packages/cli` (command line + local web page). Plan and roadmap: [docs/vision-and-writing-module.md](docs/vision-and-writing-module.md).

## License

Apache-2.0

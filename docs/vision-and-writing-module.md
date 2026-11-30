# Ultimate Research Tool: Plan v0.3

*Updated 2026-11-29. v0.1 is preserved in `ai-review/paste-this.md`. The reasoning behind the changes is in `ai-review/synthesis.md` (merged feedback from 15 AIs).*

**New in v0.3 (all built):**
- **Paste box.** One box, chatbot-style: paste notes, results, tables and references, get a full paper. The pasted text is sorted into notes, tables and references automatically. Values a model pulls out of sentences must appear verbatim in the paste.
- **Improve an existing draft.** Paste a paper written elsewhere (e.g. with another AI). It is rewritten paragraph by paragraph in the genre's style and the author's voice, with numbers, p-values, citations and formulas locked, plus a before/after view.
- **Genres as skills.** Ten genres and six fields are Markdown files with a YAML header. Projects can add their own; this is the basis for more skills later.
- **Any model.** 13 providers: local (Ollama, LM Studio), API keys (Anthropic, OpenAI, Gemini, Mistral, DeepSeek, xAI, Groq, Together, Azure), OpenRouter, and any OpenAI-compatible server. Keys are stored only on the user's computer.
- **Our benchmark (`urt bench`).** Three deterministic paper-writing tasks scored 0–100, with a project leaderboard plus each user's own results.
- **Fewer repeats.** Each section knows which claims earlier sections already made, and a check flags near-duplicate sentences.

---

## 1. The idea

**You do the research. The tool writes the paper.**

A researcher's time should go to thinking, planning, and running the work, not to weeks of writing. You give the tool your notes, results tables, figures, and references. It writes a properly structured paper in your field's conventions, with **every number traced to your data** and **every citation taken from your own library**.

Later modules (literature search, reading, analysis, reviewer simulation, reviewer responses) build on the same core. The long-term goal is apps for Windows, macOS, Linux, Android, and iOS.

## 2. Decisions so far

| Topic | Decision |
|---|---|
| Positioning | "You research, it writes." AI writing is a legitimate tool. Disclosure statements are generated automatically where a venue requires them. |
| Platforms | Desktop first. Mobile later, for reading and notes, not paper writing. |
| Fields | **Not limited to CS.** Field conventions (section structure, tense, hedging norms, reporting checklists) are data packs, so any field can be added. The first packs are general, CS/engineering, life sciences/biomed, and social sciences. |
| Formats | Write once internally, export to **Markdown, LaTeX, and Word (.docx)**. |
| Surfaces | **CLI + a local web page** (opens in your browser, runs on your machine). Both use the same engine. An MCP/agent connector comes later as a thin wrapper. |
| Build order | **The writer first** (notes + results → verified draft). The pre-submission check comes right after; it shares the same foundation. |
| Models | Anthropic (native) + any OpenAI-compatible endpoint: OpenAI, Gemini, OpenRouter, Ollama, LM Studio, vLLM. Keys stay on your machine. |
| Licence | Open source: Apache-2.0. |

## 3. How the writer works

```
your notes  ─┐
results/*.csv┼──► claim ledger ──► outline ──► sections ──► check ──► export (.md / .tex / .docx)
refs.bib    ─┤    (you can edit)                              │
past papers ─┘    (voice examples)                            └──► report: every number → its source cell
```

1. **Intake.** The tool reads `notes.md`, the tables in `results/`, `refs.bib`, and optionally your past papers in `samples/`.
2. **Claim ledger.** The tool lists what the paper will claim. Each claim gets:
   - a type: background, method, observation, interpretation, or limitation;
   - its evidence: the table cells or citation keys it rests on.

   You can edit the ledger before anything is written. This is where your thinking lives.
3. **Outline.** Section and paragraph plan for the paper type and field (IMRaD by default).
4. **Sections.** Prose is written from the ledger. Two rules make it trustworthy:
   - **Numbers by reference.** The model never types a result number. It writes a reference such as `{{accuracy.ours.test}}`, and the tool fills in the value from your table. A typo or invented number can't happen. Any stray number that doesn't come from your data is flagged.
   - **Citations by key.** The model may only cite keys that exist in your `refs.bib`. Missing evidence becomes `[citation needed]` and is never invented.
5. **Check.** Unlinked numbers, unknown citations, claims stronger than their evidence, and things reviewers notice: vague claims ("significantly improves" with no number), stacked hedges, generic openers, filler summaries. Every flag explains itself and shows a before/after.
6. **Export.** `.md`, `.tex`, and `.docx`, plus an AI-use disclosure statement and an HTML report where you can click any number to see its source cell.

**Voice:** when you add past papers, the tool uses your own passages from the same section type as examples, plus a style card you can edit. Later it learns from the edits you accept and reject.

## 4. Project folder

```
my-paper/
  urt.yaml        title, field, paper type, venue, model settings
  notes.md        what you did, what you found, what you think it means
  results/        one CSV per table (first column = row labels)
  refs.bib        your references
  samples/        optional: your past writing, for voice
  .urt/           generated: ledger, outline, drafts, action log
  out/            paper.md, paper.tex, paper.docx, report.html
```

## 5. Roadmap

**Built as of 2026-11-30:** the specificity coach, disclosure per venue (sourced and dated), the manuscript-wide consistency check, reference hygiene (DOIs and retractions), reviewer simulation, the response-to-reviewers workbench, literature search, the paper reader, the MCP connector and a dependency-free Windows launcher. Still open from the table below: testing with real researchers, the anonymisation scan beyond case reports, first-language drafting, a packaged installer and the mobile reading companion.

| Phase | What | Done when |
|---|---|---|
| **0: Foundation** *(now)* | Project format, table/bib parsing, numbers-by-reference, model layer, CLI, local web page, basic checks, exports | A sample project goes from notes to a .docx/.tex draft with every number verified, using a local model |
| **1: Writer quality** | Field packs, voice from samples, specificity coach (asks "by how much?" and fills it in from your data), better outline per paper type, disclosure per venue (sourced and dated) | Real researchers in 2+ fields get a usable first draft of Methods + Results |
| **2: Full paper + check** | Intro/Discussion/Related work from your library, manuscript-wide consistency check, reference hygiene (DOI, retractions), anonymisation scan | A full paper draft passes its own check |
| **3: Review loop** | "What will reviewers attack?" from the ledger, response-to-reviewers workbench | Used on a real revision |
| **Later** | Literature search, reading/PDFs, first-language drafting → English, desktop app, MCP connector, mobile reading companion | n/a |

**Engineering rules:**
- Deterministic checks need no model.
- Structured model output is validated and retried.
- An eval set of seeded-error papers measures precision per check.
- There is no silent cloud fallback, and the tool always shows which provider saw which text.

## 6. Still open
- Pricing, if any. Park until there are users.
- Which venues get policy packs first.
- Who the first testers are (any field).

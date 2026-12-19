# Platform plan: a toolbox of research tools

*v1.0, 2026-12-18, approved by the owner. It merges the existing roadmap ([vision-and-writing-module.md](vision-and-writing-module.md)) with ChatGPT's platform plan ([ai-review/responses/2026-12-18-chatgpt-platform.md](ai-review/responses/2026-12-18-chatgpt-platform.md)). Work is handed out as briefs in [../tasks/](../tasks/README.md).*

## 1. The bet

Every competitor owns one slice: Elicit extraction tables, Consensus yes/no answers, ResearchRabbit and Connected Papers citation maps, Scite whether citing papers agree, NotebookLM and SciSpace chat over PDFs, Rayyan and ASReview screening, Zotero the library, VOSviewer bibliometric maps, Julius statistics, Paperpal writing help.

We build **each of those as its own tool**: a card on the home screen, its own screen, its own `urt` command and MCP entry, usable alone with nothing else set up. A user who only wants a citation map never meets the writer.

What none of them has, and we will: **the tools share one library and one rule.** The rule is **"grounded or dropped"**: any sentence that cannot show its quote and page is removed. Because they share the library, any tool's output can feed another. A matrix becomes a forest plot. Screening counts become a PRISMA chart. Evidence becomes a cited paragraph in the writer. The **systematic review workflow** chains them from question to submitted paper.

Tagline stays: **"You do the research. It writes the paper."**

## 2. Where we stand against them

| Capability | Us today | Gap to close |
|---|---|---|
| Search | OpenAlex + arXiv, merged, retractions, themes | Semantic Scholar, PubMed/Europe PMC, Unpaywall; a saved search log |
| Library | reading list + `refs.bib` per paper | a real library: PDFs, full text, tags, collections, Zotero import |
| Read one paper | summary and Q&A with checked quotes and pages | explain a passage, compare papers; two-column and scanned PDFs untested |
| Writing, figures, diagrams, PRISMA, review loop | **ahead of all of them** | claim-strength lint, venue gate |
| Privacy and cost | local, any model, open source | already unique |
| Everything else in the table below | none | each is a new tool |

## 3. What we take from ChatGPT's plan, and what we change

**Take:** the open APIs, claims with passage and page, the matrix with custom columns, gaps that separate "reported by the authors" from "inferred", the reproducible search log, and its main advice: make discovery, evidence and review excellent before adding more.

**Change:**
- **Keep our stack.** No Next.js, FastAPI, PostgreSQL or LangGraph. We have a working TypeScript engine, a local web page, a CLI, MCP and an Electron installer; a rewrite would cost months and gain nothing a researcher sees.
- **Storage:** `node:sqlite`, built into Node 24, so no new dependency. One `library.db` per workspace.
- **Search inside the library:** BM25 in TypeScript first (offline, no dependency). Embeddings are optional, from the model the user already connected (Ollama `nomic-embed-text` or `bge-m3`, Gemini, OpenAI), stored in SQLite and compared by brute force; fine up to about 200,000 chunks.
- **PDF parsing:** keep `unpdf`. Prefer publisher XML where it exists (Europe PMC and PMC full-text XML for open-access papers, arXiv HTML). GROBID and Docling become optional adapters later, because they need Java or Python and break "nothing else to install".
- **Scite at global scale: no.** We do it per library: Semantic Scholar gives citing sentences ("contexts") and intents for free; the user's model classifies them and they are checked against open full text.

**Add:** two models as two independent reviewers in screening and extraction, with disagreements shown and Cohen's kappa; and a benchmark against public datasets and competitors' free tiers (section 7), so "better" is a number.

## 4. The tools

Each is a separate tool with its own folder, screen, command and tests (layout in section 6). Status: ✓ exists, ◐ extend, ○ new.

| Tool | Like | What it does | Needs |
|---|---|---|---|
| ◐ **Literature search** | Semantic Scholar, Google Scholar | + Semantic Scholar, PubMed, Europe PMC; recommendations from seed papers; every search saved (query, source, date, filters, counts) | sources |
| ○ **Library** | Zotero | PDFs, full text, tags, collections, notes; import Zotero (BibTeX, RIS, CSL-JSON, Zotero's local API); open-access full text fetched when allowed; export BibTeX/RIS/CSV | library |
| ◐ **Paper reader** | SciSpace | + explain a selected passage, compare two papers side by side, figures and tables listed | grounding |
| ○ **Ask your library** | NotebookLM | questions over many papers; every sentence cites paper, quote and page; says when the library does not answer | library, index, grounding |
| ○ **Extraction matrix** | Elicit | preset and custom columns; each cell has value, quote, page, confidence and a "verified" tick; CSV export | library, grounding |
| ○ **Evidence answer** | Consensus | a question → search → per-paper direction of finding → yes / no / mixed meter weighted by design and size, retractions flagged | sources, grounding |
| ○ **Screening** | Rayyan, ASReview | criteria → model votes with the quoted reason → the user decides; active-learning order; stopping rule; two-reviewer mode with kappa; PRISMA counts | library |
| ○ **Citation map** | ResearchRabbit, Connected Papers | seeds → references and citations → co-citation and coupling graph, timeline, "often co-cited but not in your library" | sources |
| ○ **Citation check** | Scite | for library papers: citing sentences labelled supports, contrasts or mentions; for drafts: does the cited source support this sentence? | sources, library, grounding |
| ○ **Gap finder** | — | coverage grid (population × method × outcome × region × year) from a matrix; author-stated limitations and future work listed apart from inferred gaps; contradictions | matrix |
| ○ **Statistics** | Julius | descriptives and common tests on CSVs with assumption checks; meta-analysis (random effects, heterogeneity, funnel plot); results land in `results/` for the writer | — |
| ○ **Bibliometrics** | VOSviewer | co-authorship, keyword co-occurrence and citation-by-year maps for a search or library | sources |
| ✓ **Writing** | Paperpal, Jenni | as today, plus claim-strength lint and venue gate | — |
| ✓ **Reviewer simulation**, **Response to reviewers** | — | as today | — |
| ○ **Systematic review workflow** | Covidence | chains search → screening → full-text screening → matrix → risk of bias (RoB 2, ROBINS-I, NOS as skill files) → statistics → PRISMA chart → writer → PRISMA 2020 checklist | all of the above |

**Shared services** (not tools, used by tools):

| Service | Where | What |
|---|---|---|
| sources | `packages/core/src/sources/` | one adapter per database, one `Work` type, polite requests (`scholar.ts`), merge and dedup |
| library | `packages/core/src/library/` | `library.db`, files, full text, chunks |
| index | `packages/core/src/library/` | BM25, optional embeddings |
| grounding | `packages/core/src/grounding.ts` | quote must be found, number must be in its passage; moved out of `reader.ts` |
| models, learning | existing | as today |

## 5. Phases

| Phase | Tools and services | Done when |
|---|---|---|
| **A, foundation** | tool plug-in layout, sources, library, claim-strength lint, figure study 2 | a Zotero library of 200 papers imports; open-access full text is fetched; searches are logged |
| **B, library brain** | Ask your library, extraction matrix, reader extensions, venue gate | 20 papers → matrix with checked quotes → the writer drafts Related Work from it |
| **C, evidence** | screening, evidence answer, statistics with meta-analysis | a SYNERGY review screened; a question answered with a meter |
| **D, maps** | citation map, citation check, gap finder, bibliometrics | a seed paper gives a map; a draft's citations are checked |
| **E, flagship** | systematic review workflow | one real topic runs end to end to a draft with PRISMA, forest plot and checklist |

## 6. How a tool is laid out

So tools can be built in parallel by different agents without touching each other's files:

```
packages/core/src/<tool>/        engine (index.ts exports the tool's functions)
packages/core/test/<tool>/       tests (network mocked with a fetcher, as literature.test.ts does)
packages/cli/src/routes/<tool>.ts    /api/<tool>/* routes
packages/cli/src/commands/<tool>.ts  the `urt <tool>` command
packages/cli/web/tools/<tool>.js     its screen
packages/core/src/tools.ts       one entry (the only shared file a new tool edits)
docs/tools/<tool>.md             what it does, what leaves the computer
```

Task T09 creates this layout and moves the existing tools into it.

## 7. How we prove "better"

`benchmarks/research/`, run like `urt bench`, scored without a model as judge where possible:

| Test | Data | Measure |
|---|---|---|
| Screening | SYNERGY dataset (open, labelled systematic reviews from the ASReview team) | work saved at 95% recall, against ASReview's published numbers |
| Extraction | 30 open-access papers × 10 fields, checked by hand | cell accuracy, share of cells whose quote is real |
| Grounding | every answer the tools give | share of sentences with a valid quote; invented citations 0 by construction |
| Evidence answer | 25 questions with a Cochrane verdict | agreement with the Cochrane conclusion |
| Search recall | included studies of 10 published systematic reviews | share our search finds |
| Side by side | the same 10 tasks in each competitor's free tier | a scored table in `docs/competitors/` |

## 8. The team

The owner has Claude Pro, ChatGPT Pro, Antigravity Pro, Puku AI, Gemini (one Pro, several Plus accounts) and local Ollama. Claude Pro has the tightest limits, so Claude thinks and reviews, and bulk work goes elsewhere.

| Who | Use for |
|---|---|
| **Claude Code, Opus** (coordinator chat) | plans, briefs, data models, reviews, merges |
| **Claude Code, Sonnet** sessions | services where the data model is delicate (library, grounding), the workflow tool |
| **Puku AI 2.8** | the main workhorse: tools built from briefs, screens, tests |
| **Puku AI 2.7** | smaller chores: adapters, fixtures, docs |
| **Puku's Opus 4.8** | hard modules when Claude Pro is at its limit |
| **Antigravity** (Gemini, browser agent) | browser work: figure study, competitor side-by-side, the hand-checked extraction gold set |
| **Codex** (ChatGPT Pro) | self-contained lint and math modules; **an independent review of every branch before merge** |
| **ChatGPT / Gemini deep research** | research reports: API terms, screening algorithms, meta-analysis methods, risk-of-bias tools |
| **Gemini Plus accounts** | overflow for long reading; switch accounts at a quota limit |
| **Local Ollama** | the app's offline path and its tests |

How work is handed out, reviewed and merged: [../tasks/README.md](../tasks/README.md). Current tasks: [../tasks/BOARD.md](../tasks/BOARD.md).

## 9. Design rules from the evidence

From the T08 research report (2026-12-18, kept locally in `reports/`) and the ML figure study (T02). Every brief for these tools must follow them.

**All tools**
- Every record and stored passage carries `source`, `fetched_at`, `license` and `license_url`. Full text is quoted only where a licence is recorded; otherwise the answer says it rests on the abstract.
- "Not found" is always a valid answer, and is phrased as "not in your library" or "not in the databases searched on <date>", never as "not in the literature".
- The repository holds no third-party text: test fixtures are written by hand.
- Each tool states its coverage with each result: which databases, which date, abstract or full text.

**Screening**
- Never auto-exclude. Active-learning order, and a human screens every record.
- A "you can stop" message comes only from a statistical stopping test (target recall and confidence), shown with the residual risk. "N irrelevant in a row" counters are shown as warnings with no guarantee: in a 2026 comparison of 15 stopping methods over 81 reviews they averaged about 35% recall.
- A model is a second reviewer: "include if either reviewer includes", unsure means include, temperature 0, a quote for every include, calibration on 100-300 labelled records, and a visible sample of every model exclusion.

**Extraction matrix**
- Every cell has a quote and location, or "not found".
- Figures and tables are flagged for human extraction; independent tests of Elicit found most of its errors there.
- Results are scored by error type (equal, more, partially equal, deviating), never as a single accuracy number.

**Evidence answer**
- Show per-paper verdicts with quotes, the published classification rule, and the papers dropped and why. Never a single yes/no number.
- Retracted papers are flagged. Find the API field that supplies retraction status before building.
- Benchmark on MedEvidence (284 Cochrane-derived questions; the best published model reaches 62%).

**Ask your library**
- The measured failure is attribution drift, not invented facts: every sentence is checked against its stored quote.
- A run log makes every answer reproducible.

**Citation map, citation check, bibliometrics**
- OpenAlex (CC0) is the backbone. Semantic Scholar contexts and intents are an optional, attributed layer used with the user's own key.
- The citation check shows the citing sentence, the label rule, and precision and recall per class. Users can correct labels.

**Statistics and meta-analysis**
- REML by default; DL, PM, ML, SJ and HE offered. The CI method is explicit (Wald, HKSJ, modified HKSJ), and HKSJ is never applied to one study.
- The mean-difference variance form is named in the API.
- Tests are pinned to the BCG vaccine data (REML, to 1e-4) and the stroke-unit example. The prediction-interval degrees of freedom (k-1 or k-2) is an option until settled.
- Every converted statistic records its method (Wan, Shi, Luo for medians and IQRs).
- Funnel plots and Egger-type tests need at least 10 studies.

**Risk of bias**
- Code applies the published algorithm. The model only pre-fills answers, with quotes, and a human confirms (in one study, model agreement with Cochrane authors on RoB 2 was kappa 0.22).
- The question text of RoB 2 and ROBINS is CC BY-NC-ND, so it cannot ship inside an Apache-2.0 repository without permission. Ship the structure and algorithm with a replaceable question file, ship CASP as a separately licensed package, and link out to NOS, QUADAS-2, JBI and AMSTAR 2 until their terms are confirmed.

**Systematic review workflow**
- Log tool, version, date, stage, model, prompt, temperature and validation numbers, and export them as a methods paragraph.
- Keep and export the full decision history, including conflicts and how they were resolved.

**Diagrams** (T02, ten ranked gaps in `research_notes/diagram-study-2/ml/FINDINGS.md`): the top three are attaching an edge to one token or tensor cell, two towers running in opposite directions inside one graph, and grid spans with nodes locked across panels.

## 10. Open questions

- What Puku AI can do: open a local folder and run commands, or only chat? Until known, its briefs also name a fallback.
- Unpaywall asks for an email with each request: the user enters their own in settings, like the OpenAlex key.
- Graph view (decided 2026-12-20): no dependency. Layout is computed in `packages/core/src/graph/` (T21) and drawn as plain SVG; bibliometrics reuses it.

# Task board

Updated by the coordinator. Status: **ready** (can start now), **waiting** (needs another task first), **running**, **review**, **merged**.

**Who holds a task right now is not on this board:** run `node scripts/task.ts list`. A task is started only by claiming it (see [README](README.md)); a second claim fails.

## Wave 1

| Task | What | Needs | Suggested tool | Fallback | Files it owns | Status |
|---|---|---|---|---|---|---|
| T01 | Settle the base: `master` = `3c7132b`, `dev` created | git | coordinator | — | git | merged |
| [T02](T02-figure-study-ml.md) | Finish figure study 2, ML part | browser that shows figures, runs commands | Antigravity (browser) | Claude Sonnet + browser | `research_notes/diagram-study-2/ml/` (untracked, main folder) | approved: Codex, 110 figures, 100 specs |
| [T03](T03-figure-study-sci.md) | Finish figure study 2, science part + CONSORT/PRISMA labels | browser that shows figures, runs commands | Antigravity, second account | Claude Sonnet + browser | `research_notes/diagram-study-2/sci/` (untracked, main folder) | approved: Codex, 90 figures, 81 specs, CONSORT and PRISMA label files |
| [T04](T04-sources.md) | Sources service: Semantic Scholar, PubMed, Europe PMC, Unpaywall, search log | runs commands, strong model | Puku AI 2.8 (can run commands, confirmed) | Codex | `packages/core/src/sources/`, `literature.ts`, `scholar.ts`, their tests | merged: Puku Opus 4.8, reviewed live |
| [T05](T05-library.md) | Library service on `node:sqlite` + Zotero/BibTeX/RIS/CSL import | runs commands, strong model | Claude Sonnet | Puku Opus 4.8 | `packages/core/src/library/`, its tests | merged: Claude Sonnet, with soft delete and licence records |
| [T06](T06-claim-strength-lint.md) | Claim-strength and statistics lint | runs commands, strong model | Codex | Puku AI 2.8 | `check.ts`, `style.ts`, new `claims-lint.ts`, `docs/CHECKS.md`, tests | merged (Codex, finished by Claude Sonnet; URT501-URT504) |
| [T07](T07-competitor-teardown.md) | Competitor side-by-side on free tiers | browser; the owner signs in | Antigravity or ChatGPT agent | Gemini | `docs/competitors/` | ready |
| [T08](T08-research-report.md) | Research report: eval datasets, screening, meta-analysis, risk of bias, API terms | deep research (no commands) | ChatGPT Pro deep research | Gemini deep research | `reports/` (untracked) | approved: Claude Sonnet; findings in PLATFORM-PLAN section 9 |
| [T09](T09-tool-layout.md) | Tool plug-in layout: one folder per tool in the CLI and web page | runs commands, strong model | Codex | Claude Sonnet | `packages/cli/**`, `tools.ts`, `docs/tools/` | merged (Claude Sonnet; also copies the whole web folder into the desktop app) |

T04, T05, T06 and T09 own different files and can run at the same time. New tool screens wait for T09.

## Wave 2

| Task | What | Needs | Suggested tool | Fallback | Files it owns | Status |
|---|---|---|---|---|---|---|
| [T10](T10-grounding-and-search.md) | Grounding service; chunks, FTS5/BM25 search over the library; optional local embeddings; run log | T05 (merged) | Claude Sonnet or Codex | Puku Opus 4.8 | `core/src/grounding/`, `library/search.ts`, one migration, moves out of `reader.ts` | merged (Claude Sonnet; FTS5 search, groundClaims, run log, local Ollama embeddings) |
| [T11](T11-library-tool.md) | Library tool: screen, command, MCP; fetch open full text | T05, T09 (merged) | Codex or Claude Sonnet | Puku AI 2.8 | `library` files in `cli/`, `library/fetch.ts`, `docs/tools/library.md` | merged (Claude Sonnet; screen, command, MCP, open full-text fetch) |
| [T12](T12-literature-screen.md) | Literature: new sources on screen, related papers and snowball, add to library | T04, T09 (merged) | Puku AI 2.8 or Codex | Claude Sonnet | `literature` files in `cli/`, `literature.ts`, `sources/openalex.ts` (add only) | merged (Claude Sonnet; checked live: PubMed, Europe PMC, related papers) |
| [T13](T13-ask-library.md) | Ask your library: every sentence grounded, drift dropped | T10 | Claude Sonnet | Codex | `core/src/ask-library/`, `ask-library` files in `cli/` | merged (Claude Sonnet; own files quotable, fetched files need a licence) |
| [T14](T14-extraction-matrix.md) | Extraction matrix: quoted cells, table/figure flags, scoring by error type | T10 (T17 helps) | Codex or Claude Sonnet | Puku Opus 4.8 | `core/src/matrix/`, `matrix` files in `cli/` | merged (Claude Sonnet) |
| [T15](T15-venue-gate.md) | Venue profiles and the pre-submission gate | T06 | Codex or Puku AI 2.8 | Claude Sonnet | `gate.ts`, venue schema fields, `skills/venues/`, `urt gate` | merged (Claude Sonnet; NeurIPS, ICML, Nature, PLOS ONE, ARR limits; BMJ, JAMA, PNAS not read: bot check) |
| [T16](T16-reader-explain-compare.md) | Reader: explain a passage, compare papers | T10 | Claude Sonnet or Codex | Puku Opus 4.8 | `reader-explain.ts`, `reader-compare.ts`, `reader` files in `cli/` | merged (Claude Sonnet) |
| [T17](T17-test-corpus.md) | Hand-written fictional test corpus with gold matrix and questions | nothing | Puku DeepSeek Flash (light) | Gemini, Antigravity | `core/test/fixtures/corpus/` | merged (Claude Haiku; 12 papers, gold matrix, 30 questions) |

Wave 2 is merged (2026-12-19). None of the new tools has been tried with a real model yet: every check by hand used a stub model.

## Wave 3

| Task | What | Needs | Suggested tool | Fallback | Files it owns | Status |
|---|---|---|---|---|---|---|
| [T18](T18-screening.md) | Screening: active-learning order, statistical stopping test, model as second reviewer, kappa, PRISMA counts | library (merged) | Claude Sonnet | Codex | `core/src/screening/`, `screening` files in `cli/` | merged (Claude Sonnet; naive Bayes order, Callaghan and Müller-Hansen stop test; no SYNERGY run yet) |
| [T19](T19-statistics.md) | Statistics and meta-analysis, pinned to published values (BCG to 1e-4) | nothing | Claude Sonnet or Codex | Puku Opus 4.8 | `core/src/statistics/`, `statistics` files in `cli/` | merged (Claude Sonnet; BCG REML matches metafor to 1e-4; PI df k-2 by default, open) |
| [T20](T20-evidence-answer.md) | Evidence answer: per-paper verdicts with quotes, published rule, retractions | sources, grounding (merged) | Codex or Claude Sonnet | Puku AI 2.8 | `core/src/evidence/`, `evidence` files in `cli/` | merged (Claude Sonnet; weights, 5-paper minimum and 70% rule are its own choices) |
| [T21](T21-citation-map.md) | Citation map from OpenAlex, and the shared graph layout | sources (merged) | Claude Sonnet | Codex | `core/src/graph/`, `core/src/citation-map/`, `citation-map` files in `cli/` | merged (Claude Sonnet; not yet tried against live OpenAlex) |
| [T22](T22-citation-check.md) | Citation check: does the cited source support the sentence? Citing statements with error rates | library, grounding (merged) | Codex or Claude Sonnet | Puku Opus 4.8 | `core/src/citation-check/`, `citation-check` files in `cli/` | merged (Claude Sonnet; 33-pair invented gold set) |
| [T23](T23-gap-finder.md) | Gap finder: coverage grid from a matrix, author-stated limits apart | matrix (merged) | Puku AI 2.8 or Codex | Claude Sonnet | `core/src/gaps/`, `gaps` files in `cli/` | merged (Claude Sonnet) |
| [T24](T24-bibliometrics.md) | Bibliometrics: co-authorship, keywords, citations by year; VOSviewer and Gephi export | T21 | Puku AI 2.8 or Codex | Claude Sonnet | `core/src/bibliometrics/`, `bibliometrics` files in `cli/` | merged (Claude Sonnet; exports not yet opened in VOSviewer or Gephi) |
| [T25](T25-risk-of-bias.md) | Risk of bias: RoB 2 and ROBINS-I structure and algorithm, model pre-fills, human confirms | grounding (merged) | Claude Sonnet or Codex | Puku Opus 4.8 | `core/src/risk-of-bias/`, `skills/risk-of-bias/`, `risk-of-bias` files in `cli/` | merged (Claude Sonnet; RoB 2 checked against the printed tables; ROBINS-I by eye, domain 5 manual) |
| [T26](T26-review-workflow.md) | Systematic review workflow to a draft with PRISMA, forest plot and checklist | T18, T19, T25 | Codex (ChatGPT) | Claude Sonnet | `core/src/review-workflow/`, `review-workflow` files in `cli/` | merged (Codex); risk-of-bias assessments now keep a change history |
| [T27](T27-flow-labels.md) | PRISMA 2020 and CONSORT 2025 box labels from figure study 2 | T03 (approved) | Puku AI 2.7 or Claude Haiku | Codex | `diagram-flow.ts` and its tests | merged (Claude Haiku; both PRISMA versions; bundled examples still show the old wording) |
| [T28](T28-real-model-trial.md) | Try the wave-2 tools with a real local model (gemma4, embeddinggemma) | Ollama on the owner's machine | Claude Haiku or Puku AI 2.7 | Codex | `benchmarks/research/trial-wave2/` | merged (Claude Haiku; gemma4:12b; embeddings not run, embeddinggemma not installed) |
| [T29](T29-trial-fixes.md) | Fixes from the real-model trial: multi-paper answers, durations in words, overclaim flag, label numbers, symbol check | T28 (merged) | Codex (ChatGPT) | Antigravity Claude Sonnet | `ask-library/`, `matrix/`, `grounding/`, `reader-explain.ts` | merged (Codex); q24 answered, q22 still not; follow-up misses 9→5 of 12, sample-size misses 3→0 |
| [T30](T30-flow-examples.md) | Bundled PRISMA and CONSORT examples and docs to the new labels | T27 (merged) | Antigravity light model (Hydrogen, Helium, Flash) | Puku AI 2.7 | diagram example files, `docs/DIAGRAMS.md` | merged (Antigravity Gemini Helium; footnote moved into the generator) |

Wave 3 is fully merged (2026-12-22); 761 tests pass. All wave-3 tools add their own names to the shared test lists in `packages/cli/test/layout.test.ts` and `mcp.test.ts`; the coordinator resolves the conflicts at merge. The graph view is decided: no dependency, layout in core (`core/src/graph/`, T21), plain SVG on screen.

## Wave 4: prove it on real data

| Task | What | Needs | Suggested tool | Fallback | Files it owns | Status |
|---|---|---|---|---|---|---|
| [T31](T31-trial-fixes-2.md) | Second round of trial fixes: questions over several papers, follow-up periods, symbols | Ollama for the re-run | Codex (ChatGPT) | Claude Sonnet | `ask-library/`, `matrix/`, `reader-explain.ts`, `grounding/` numbers and quotes | ready |
| [T32](T32-heldout-corpus.md) | A second fictional corpus, used only to check finished work | nothing; not the agent of T31 | Antigravity light model | Puku DeepSeek Flash, Claude Haiku | `core/test/fixtures/corpus-heldout/` | ready |
| [T33](T33-meaning-search.md) | Search by meaning: turn on the local embeddings, use them in Ask and the matrix, measure | T31; the owner pulls `embeddinggemma` | Claude Sonnet | Codex | `library/search.ts`, `grounding/embed.ts`, `library` files in `cli/` | waiting |
| [T34](T34-screening-benchmark.md) | Screening measured on SYNERGY+, and the stopping test's promise checked | the owner's yes to the download | Codex (ChatGPT) | Claude Sonnet | `benchmarks/research/screening/`, screening `rank.ts` and `simulate.ts` | ready |
| [T35](T35-live-openalex.md) | Citation map and bibliometrics against the real OpenAlex | network | Claude Sonnet | Codex, Puku AI 2.8 | `citation-map/`, `bibliometrics/`, their files in `cli/` | ready |
| [T36](T36-evidence-benchmark.md) | Evidence answer measured on MedEvidence; are the weights worth it? | Ollama; the owner's yes to the download | Codex (ChatGPT) | Claude Sonnet | `evidence/`, `benchmarks/research/evidence/` | ready |
| [T37](T37-new-user-walkthrough.md) | Walk through every screen as a new user; report, change no code | browser; Ollama | Antigravity (browser) | Claude Sonnet with a browser | `docs/walkthrough/` | ready |
| [T38](T38-statistics-additions.md) | Wilcoxon signed-rank, comparisons after ANOVA, corrections for many tests | nothing | Codex (ChatGPT) | Claude Sonnet | `statistics/`, `statistics` files in `cli/` | ready |
| [T39](T39-real-review.md) | One real review from question to draft, compared with a published one | T31, T35, T37; the owner's topic and decisions | Claude Sonnet with the owner | Codex | `docs/first-review/`, small fixes in `review-workflow/` | waiting |

The ready tasks own different files and can run at the same time, but T31, T36 and T37 share one graphics card through Ollama: run their model parts one after another. Before merging T31 the coordinator runs it on the T32 corpus. T07 (wave 1) is still ready and needs the owner to sign in.

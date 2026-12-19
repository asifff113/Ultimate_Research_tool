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

T10, T11, T12 and T17 own different files and can run at the same time. T06 and T10 are merged. T11-T17 were started on 2026-12-19 and paused at a usage limit; each has work committed on its branch. Continue in the existing worktree, as [TAKEOVER.md](TAKEOVER.md) says. T13, T14 and T16 each own their own files.

## Wave 3 and later

Screening, evidence answer, statistics and meta-analysis, citation map, citation check, gap finder, bibliometrics, then the systematic review workflow.

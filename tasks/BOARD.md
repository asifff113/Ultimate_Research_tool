# Task board

Updated by the coordinator. Status: **ready** (can start now), **waiting** (needs another task first), **running**, **review**, **merged**.

**Who holds a task right now is not on this board:** run `node scripts/task.ts list`. A task is started only by claiming it (see [README](README.md)); a second claim fails.

## Wave 1

| Task | What | Suggested tool | Fallback | Files it owns | Status |
|---|---|---|---|---|---|
| T01 | Settle the base: `master` = `3c7132b`, `dev` created | coordinator | — | git | merged |
| [T02](T02-figure-study-ml.md) | Finish figure study 2, ML part | Antigravity (browser) | Claude Sonnet + browser | `research_notes/diagram-study-2/ml/` (untracked, main folder) | ready |
| [T03](T03-figure-study-sci.md) | Finish figure study 2, science part + CONSORT/PRISMA labels | Antigravity, second account | Claude Sonnet + browser | `research_notes/diagram-study-2/sci/` (untracked, main folder) | ready |
| [T04](T04-sources.md) | Sources service: Semantic Scholar, PubMed, Europe PMC, Unpaywall, search log | Puku AI 2.8 (can run commands, confirmed) | Codex | `packages/core/src/sources/`, `literature.ts`, `scholar.ts`, their tests | ready |
| [T05](T05-library.md) | Library service on `node:sqlite` + Zotero/BibTeX/RIS/CSL import | Claude Sonnet | Puku Opus 4.8 | `packages/core/src/library/`, its tests | review: done by Claude Sonnet on `claude/nervous-wescoff-7822a7`; do not start again |
| [T06](T06-claim-strength-lint.md) | Claim-strength and statistics lint | Codex | Puku AI 2.8 | `check.ts`, `style.ts`, new `claims-lint.ts`, `docs/CHECKS.md`, tests | ready |
| [T07](T07-competitor-teardown.md) | Competitor side-by-side on free tiers | Antigravity or ChatGPT agent | Gemini | `docs/competitors/` | ready |
| [T08](T08-research-report.md) | Research report: eval datasets, screening, meta-analysis, risk of bias, API terms | ChatGPT Pro deep research | Gemini deep research | `reports/` (untracked) | ready |
| [T09](T09-tool-layout.md) | Tool plug-in layout: one folder per tool in the CLI and web page | Codex | Claude Sonnet | `packages/cli/**`, `tools.ts`, `docs/tools/` | ready |

T04, T05, T06 and T09 own different files and can run at the same time. New tool screens wait for T09.

## Wave 2 (briefs written when wave 1 merges)

| Task | What | Needs |
|---|---|---|
| T10 | Grounding service out of `reader.ts`; chunking and BM25 index; optional embeddings | T05 |
| T11 | Library tool: screen, command, MCP | T05, T09 |
| T12 | Literature search: new sources in the screen, recommendations | T04, T09 |
| T13 | Ask your library tool | T10, T11 |
| T14 | Extraction matrix tool | T10, T11 |
| T15 | Venue profile and pre-submission gate (writing) | T06 |
| T16 | Reader: explain a passage, compare two papers | T10 |

## Wave 3 and later

Screening, evidence answer, statistics and meta-analysis, citation map, citation check, gap finder, bibliometrics, then the systematic review workflow.

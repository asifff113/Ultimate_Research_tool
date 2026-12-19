# T27: PRISMA and CONSORT labels from figure study 2

**Suggested tool:** Puku AI 2.7 or Claude Code Haiku. Fallback: Codex.
**Branch:** `task/T27` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/src/diagram-flow.ts` and its tests (`packages/core/test/diagram-flow*.test.ts` or wherever its tests live).

## Why
The flow charts the app draws should use the exact box wording of the PRISMA 2020 and CONSORT 2025 templates, so reviewers see what they expect. Figure study 2 (T03) transcribed both templates and listed where ours differs.

## Read first
- `D:\projects\ultimate research tool\research_notes\diagram-study-2\sci\PRISMA-2020-labels.md` and `CONSORT-2025-labels.md` (untracked, main folder only: read them by that full path; do not copy them into the repository).
- `research_notes\diagram-study-2\sci\FINDINGS.md` for anything else it says about flow charts.
- `packages/core/src/diagram-flow.ts` (`PrismaCounts`, `ConsortCounts`, `prismaSpec`, the consort spec, `checkPrisma`, `checkConsort`).

## Do
1. Change box labels, side bands and phase headings to the templates' wording, for PRISMA 2020 (both versions: databases and registers only, and with other sources) and CONSORT 2025 (two groups).
2. Add any count the templates have and `PrismaCounts` or `ConsortCounts` lacks, as an optional field so existing callers keep working (for example records marked ineligible by automation tools, reports not retrieved).
3. Keep `checkPrisma` and `checkConsort` in step: totals that must add up, and new fields included.
4. Update the tests and snapshots; add one test per new field.
5. In your report, list each label you changed, old and new.

## Done when
- every box label matches the transcription; existing callers still compile;
- `pnpm test` and `pnpm typecheck` pass.

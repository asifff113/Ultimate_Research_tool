# T26: Systematic review workflow

**Suggested tool:** Claude Code Sonnet. Fallback: Codex.
**Branch:** `task/T26` from `origin/dev` **after T18, T19 and T25 are merged** (T20 to T24 help but are not needed), in its own worktree.
**Owns:**
- `packages/core/src/review-workflow/` (new), `packages/core/test/review-workflow/` (new);
- `packages/cli/web/tools/review-workflow.js`, `packages/cli/src/routes/review-workflow.ts`, `packages/cli/src/commands/review-workflow.ts` (all new);
- the `review-workflow` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/review-workflow.md` (new).

Does not change the other tools' folders. If a tool lacks an API the workflow needs, add the smallest export it can and list it in your report, or ask the coordinator.

## Why
Covidence runs a review from screening to extraction, but stops before the analysis and the paper. Ours chains every step to a draft with a PRISMA flow chart, a forest plot and a filled PRISMA 2020 checklist, and logs every tool, model and decision so the methods section writes itself.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Systematic review workflow"; section 5 (phase E done-when).
- `docs/tools/*.md` for literature, library, screening, matrix, risk-of-bias, statistics; `diagram-flow.ts` (`PrismaCounts`, `prismaSpec`); `writer.ts` and `project.ts` (how a paper project is made and drafted).

## Do
1. **A review** is a folder with a protocol (question in PICO form, criteria, databases, dates, planned analyses), and stages: search → dedup → title/abstract screening → full-text retrieval → full-text screening → extraction matrix → risk of bias → statistics → PRISMA chart → draft → checklist. Each stage shows its state and what it is waiting for; a stage can be redone, and later stages are marked out of date.
2. **Each stage calls the tool that owns it**, through its core API; the workflow holds no copy of their logic.
3. **Log** (`review.log.jsonl`): tool, version, date, stage, model, prompt id, temperature and validation numbers (kappa, stopping test, calibration). Export it as a methods paragraph and as a table for a supplement.
4. **Decision history**: export every screening and risk-of-bias decision, conflicts and how they were resolved, as CSV.
5. **PRISMA**: counts flow from the stages into `PrismaCounts` and the flow chart, with no manual typing; numbers that do not add up are flagged.
6. **Draft**: create a paper project from the review (results tables, forest plot, PRISMA chart, references from the included studies) and hand it to the writer; then fill a PRISMA 2020 checklist with where each item is met in the draft, or "missing".
7. **Screen**: a stage list with status and counts, each stage opening its tool. **Command** `urt review-workflow new|status|run <stage>|export`.
8. **Tests**: an end-to-end run on T17's fictional corpus with fake models: counts add up, the log has an entry per stage, the PRISMA counts match the decisions, out-of-date marking works.
9. `docs/tools/review-workflow.md`: the stages, the log, and what leaves the computer at each.

## Done when
- the fictional corpus runs end to end to a draft with a PRISMA chart, a forest plot and a checklist;
- the log exports as a methods paragraph;
- `pnpm test` and `pnpm typecheck` pass.

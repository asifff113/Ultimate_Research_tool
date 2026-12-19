# T18: Screening

**Suggested tool:** Claude Code Sonnet. Fallback: Codex.
**Branch:** `task/T18` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/screening/` (new), `packages/core/test/screening/` (new);
- `packages/cli/web/tools/screening.js`, `packages/cli/src/routes/screening.ts`, `packages/cli/src/commands/screening.ts`, `packages/cli/src/mcp-tools/screening.ts` (all new);
- the `screening` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/screening.md` (new).

Shared test lists (`packages/cli/test/layout.test.ts`, `mcp.test.ts`): add only your own names. Conflicts there are expected; the coordinator resolves them.

## Why
Rayyan and ASReview save reviewers weeks, but ASReview's "stop after N irrelevant in a row" rule averaged about 35% recall in a 2026 comparison of 15 stopping methods. Ours orders records by active learning, never excludes on its own, and says "you can stop" only from a statistical test with the residual risk shown.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Screening"; section 7 (SYNERGY, work saved at 95% recall).
- `packages/core/src/library/index.ts` (`listWorks`, collections, tags), `llm.ts`, `grounding/` (`groundClaims`, run log).
- `packages/core/src/diagram-flow.ts`: `PrismaCounts` (your counts must fit it).
- `docs/tools/README.md` (the tool layout), and an existing tool such as `matrix` for the pattern.

## Do
1. **A screening project**: a set of records (from the library by collection or tag, or a CSV/RIS file), criteria (inclusion and exclusion, each a short sentence), a stage (`title-abstract` or `full-text`), and one or two human reviewers. Store it as `<workspace>/library/screening/<id>.json` with a zod schema. Do not add tables to the library database.
2. **Decisions**: include, exclude (with one of the criteria as the reason), or maybe. Every decision records reviewer, time, stage and the order in which the record was shown. The full history is kept, never overwritten. Maybe counts as include for the next stage.
3. **Active-learning order**, no new dependency: TF-IDF (unigrams and bigrams) and a simple classifier written here (logistic regression or naive Bayes), retrained after every few decisions; the first records come from a random sample with a fixed seed. Records with no decision are shown highest-score first. Nothing is excluded without a human decision.
4. **Stopping**: implement a statistical stopping test with a target recall and confidence (the hypergeometric test of Callaghan and Müller-Hansen, Systematic Reviews 2020, is the reference; read the paper and cite it in the docs). Show "you can stop: recall ≥ 95% with 95% confidence" only when the test passes, with the estimated number of relevant records still unseen. "N irrelevant in a row" may be shown only as a warning that gives no guarantee.
5. **Model as second reviewer** (optional, off by default): temperature 0, one call per record, returns include, exclude or unsure with a quote from the title or abstract that supports it; a quote that is not in the record drops the vote to unsure. Rule: include if either reviewer includes, unsure means include. Show a random sample of the records the model would exclude so the human can check them. Calibration: on the first 100 human decisions, show the model's agreement (sensitivity, specificity) before it is used.
6. **Two human reviewers**: blind mode, conflicts listed for resolution, Cohen's kappa and percentage agreement.
7. **PRISMA counts** for the stages: records screened, excluded, full texts assessed, excluded with reasons (counted per reason), included. Output a `PrismaCounts` object the flow-chart code accepts.
8. **Simulation** for benchmarking: `urt screening simulate <labelled.csv>` replays a labelled dataset (columns title, abstract, label) through the active-learning order and reports work saved at 95% recall (WSS@95) and the point at which the stopping test fires. The SYNERGY datasets are downloaded by the user; none goes into the repository.
9. **Screen**: one record at a time (title, abstract, highlighted criteria words), keys for include, exclude, maybe; progress, the stopping status, conflicts, and the PRISMA counts. **Command** `urt screening new|next|decide|status|simulate|export`. **MCP** `screening_status` (read only).
10. **Tests** with hand-written records and a fake model: order changes after decisions; nothing excluded without a human; the stopping test against a worked example from the paper; kappa against a hand-computed value; the model's invented quote becomes unsure; PRISMA counts; history kept; WSS@95 on a small synthetic labelled set.
11. `docs/tools/screening.md`: the order, the stopping rule and its guarantee, what the model sees, and what leaves the computer.

## Done when
- no record is ever excluded without a human decision;
- the stop message comes only from the test, with the residual risk;
- kappa and PRISMA counts are right on the tests;
- the screen works by hand with a stub or local model; `pnpm test` and `pnpm typecheck` pass.

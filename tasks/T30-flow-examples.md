# T30: Bring the bundled flow-chart examples up to the new labels

**Suggested tool:** Antigravity with a light model (Gemini Flash, Hydrogen or Helium). Fallback: Puku AI 2.7.
**Branch:** `task/T30` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/assets/diagram-examples/15-trial-participant-flow.json`, `24-prisma-2020-flow.json`, `25-consort-flow.json`;
- `examples/diagram-figures/diagrams.json`;
- `docs/DIAGRAMS.md` (only the flow-chart parts);
- any test that checks those files.

## Why
T27 changed the PRISMA 2020 and CONSORT 2025 box labels in `packages/core/src/diagram-flow.ts`, but the bundled examples and the docs still show the old wording.

## Read first
- `tasks/reports/T27.md`: every label it changed, old and new.
- `packages/core/src/diagram-flow.ts` (`prismaSpec`, `consortSpec`, `FLOW_TEMPLATES`) and how the example files are made (search the repo for the file names; regenerate them with the code if a script exists, rather than editing by hand).

## Do
1. Regenerate (or, if there is no generator, update) the three example files so their labels match what `prismaSpec` and `consortSpec` now produce. Do not use the words "(give reasons)" in finished charts: T27 left them out on purpose.
2. Update `examples/diagram-figures/diagrams.json` and the flow-chart sections of `docs/DIAGRAMS.md` the same way.
3. Add the PRISMA template's footnotes for the `*` and `**` markers to the PRISMA chart's caption or note in the examples (in your own words, short: what `*` and `**` ask the author to report).
4. Draw each example once (`pnpm urt diagram …`) and check there is no error and no new warning besides the known DGM108 on the two-path PRISMA example.

## Done when
- no file in the repository still shows the old labels (grep for "Did not meet inclusion criteria", "Marked ineligible by automation tools", "Did not receive it");
- `pnpm test` and `pnpm typecheck` pass.

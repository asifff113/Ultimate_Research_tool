# T25: Risk of bias

**Suggested tool:** Claude Code Sonnet or Codex. Fallback: Puku Opus 4.8.
**Branch:** `task/T25` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/risk-of-bias/` (new), `packages/core/test/risk-of-bias/` (new);
- `packages/core/skills/risk-of-bias/` (new: structure files only, see below);
- `packages/cli/web/tools/risk-of-bias.js`, `packages/cli/src/routes/risk-of-bias.ts`, `packages/cli/src/commands/risk-of-bias.ts` (all new);
- a new `risk-of-bias` entry in `tools.ts` (status `beta`, after `screening`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/risk-of-bias.md` (new).

Shared test lists: add only your own names; the coordinator resolves conflicts.

## Why
Risk-of-bias judgements decide how much a review trusts each study, and in one study a model agreed with Cochrane authors on RoB 2 with a kappa of only 0.22. So code applies the published algorithm, the model only pre-fills answers with quotes, and a human confirms every one.

## Licence rule (read before writing anything)
The question text of RoB 2 and ROBINS-I is CC BY-NC-ND and cannot ship in this Apache-2.0 repository. Ship:
- the **structure** (domains, signalling-question ids, allowed answers Y/PY/PN/N/NI/NA) and the **algorithm** (how answers map to a domain judgement and an overall judgement), written in our own words with a link to the source;
- a **replaceable question file**: the user downloads the official text and points the tool at it; without it, the screen shows question ids and a link to the official guidance.
Link out to NOS, QUADAS-2, JBI and AMSTAR 2; do not copy them. Say all this in the docs.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "Risk of bias".
- `grounding/` (`groundClaims`), `library/` (`search` scoped to one work), `matrix/` (pattern for a per-work, per-question table with user edits that a re-run never overwrites).
- `packages/core/skills/venues/` for how skill files are laid out.

## Do
1. **Tool files**: `skills/risk-of-bias/rob2.json` and `robins-i.json` with domains, question ids, answer options and the decision rules as data; a zod schema; the algorithm in code that reads them. Test the algorithm on every path of each domain's published decision table (written as tests by hand).
2. **Assessment**: per study and outcome, answers to each signalling question with a quote and location, the domain judgements and overall judgement computed by the algorithm, and a free-text note. Stored as `<workspace>/library/risk-of-bias/<id>.json`.
3. **Pre-fill** (optional): the model suggests an answer with a quote, at temperature 0; a quote not found in the work drops the suggestion. Suggestions are shown as suggestions until a human confirms each; a judgement counts only when every answer in it is confirmed. A re-run never overwrites a confirmed answer.
4. **Two reviewers**: blind mode, disagreements listed, kappa per domain.
5. **Outputs**: a traffic-light table and a summary bar chart (SVG), CSV export, and a methods sentence naming the tool and version used.
6. **Screen**: pick works and a tool, answer per question (official text shown if the user supplied the file), see judgements update. **Command** `urt risk-of-bias new|show|export`.
7. **Tests**: every decision path; confirmed answers survive a re-run; an invented quote drops the suggestion; kappa.
8. `docs/tools/risk-of-bias.md`: the licence situation, how to supply the question file, and what leaves the computer.

## Done when
- no third-party question text is in the repository;
- every decision path is tested; a judgement needs confirmed answers;
- `pnpm test` and `pnpm typecheck` pass.

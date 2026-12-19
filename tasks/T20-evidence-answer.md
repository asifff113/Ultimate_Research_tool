# T20: Evidence answer

**Suggested tool:** Codex or Claude Code Sonnet. Fallback: Puku AI 2.8.
**Branch:** `task/T20` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/evidence/` (new), `packages/core/test/evidence/` (new);
- `packages/cli/web/tools/evidence.js`, `packages/cli/src/routes/evidence.ts`, `packages/cli/src/commands/evidence.ts`, `packages/cli/src/mcp-tools/evidence.ts` (all new);
- the `evidence` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/evidence.md` (new).
- `packages/cli/test/layout.test.ts`: it uses `/api/evidence/state` as its example of a planned tool. Move that check to another tool still `planned` (for example `review-workflow`).

Shared test lists: add only your own names; the coordinator resolves conflicts.

## Why
Consensus answers "does X work?" with a meter, but hides how papers were classified and which were left out. Ours shows each paper's verdict with its quote, the rule that turned verdicts into the summary, and the papers dropped and why. Never a single yes/no number on its own.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Evidence answer".
- `packages/core/src/literature.ts` and `sources/` (search, merge, `Work.retracted`), `refcheck.ts` (Crossref retraction check), `grounding/` (`groundClaims`, run log), `llm.ts`.

## Do
1. **Question in, search out**: turn the question into queries (show them, let the user edit them), search the chosen sources through `literature.ts`, merge, and keep the search log.
2. **Per-paper verdict** at temperature 0, from the title and abstract (or full text from the library where a licence is recorded): `supports`, `opposes`, `mixed`, `no finding`, or `not relevant`, with a quote that must be found in the text (`groundClaims`); a verdict whose quote is not found is dropped with the reason. Record design (meta-analysis, RCT, cohort, case-control, cross-sectional, case report, other) and sample size, each with its quote or "not stated".
3. **Retractions**: flag retracted works. Find which field supplies it (OpenAlex `is_retracted`, Crossref via `refcheck.ts`), say which in the docs, and leave retracted papers out of the summary, listed apart.
4. **Summary rule**, published in the docs and on screen: weights by design and size (state the weights), and a summary of yes, no or mixed only when enough papers pass; otherwise "too few studies". Show counts per verdict next to it, never the weighted score alone. Coverage line: databases, date, abstract or full text.
5. **Screen**: question, editable queries, the summary with counts, a table of papers (verdict, quote, design, n, year, retracted flag), the dropped list with reasons. Add to library. **Command** `urt evidence ask`. **MCP** `evidence_ask`.
6. **Benchmark hook**: `urt evidence bench <questions.jsonl>` that compares the summary with a given verdict per question. MedEvidence is not copied into the repository; the user points the command at a local copy. Test it with three hand-written questions.
7. **Tests** with a mocked fetcher and a fake model: ungrounded verdicts dropped; retracted papers excluded from the summary; the rule on hand-made cases; "too few studies".
8. `docs/tools/evidence.md`: the rule, the weights, the retraction source, and what leaves the computer.

## Done when
- every verdict shown has a real quote;
- the rule is visible and tested; retracted papers are flagged and left out;
- the screen works by hand with a stub or local model; `pnpm test` and `pnpm typecheck` pass.

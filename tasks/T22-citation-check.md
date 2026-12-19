# T22: Citation check

**Suggested tool:** Codex or Claude Code Sonnet. Fallback: Puku Opus 4.8.
**Branch:** `task/T22` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/core/src/citation-check/` (new), `packages/core/test/citation-check/` (new);
- `packages/cli/web/tools/citation-check.js`, `packages/cli/src/routes/citation-check.ts`, `packages/cli/src/commands/citation-check.ts`, `packages/cli/src/mcp-tools/citation-check.ts` (all new);
- the `citation-check` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/citation-check.md` (new).

Shared test lists: add only your own names; the coordinator resolves conflicts.

## Why
Scite labels citing sentences as supporting, contrasting or mentioning, but does not show its error rates, and nothing checks a draft's own citations against the sources. Ours does both, shows the rule and the error rates, and lets the user correct labels.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Citation map, citation check, bibliometrics".
- `sources/semanticscholar.ts` (`getSemanticScholarCitations`: contexts and intents, needs the user's key), `library/` (`search`, `documentsOf`), `grounding/`, `paper.ts` (how a draft's sections and `[@key]` citations are read), `check.ts` (flags).

## Do
1. **Draft check** (the main part): for each sentence in the user's draft that cites `[@key]`, find the cited work in the library, retrieve its best passages (`Library.search({ workIds })`), and label the pair at temperature 0: `supported` (with the quote from the source), `not supported` (the source says something else; quote it), `partly`, or `cannot check` (no text in the library, or no licence to quote full text: then the abstract is used and the result says so). A label whose quote is not found in the source becomes `cannot check (dropped: <reason>)`. Show it as flags next to the existing checks, without changing `check.ts`: a separate report the screen and command read.
2. **Citing statements** for a library work: with the user's Semantic Scholar key, fetch citing contexts and label each `supports`, `contrasts` or `mentions`. Use S2's intents as one input and a rule or model for the rest; state the rule. Attribute Semantic Scholar on screen. Without a key, say what is missing; never scrape.
3. **Corrections**: the user can change any label; corrections are stored (`<workspace>/library/citation-check/labels.jsonl`) and never overwritten by a re-run.
4. **Error rates**: `urt citation-check score <gold.jsonl>` reports precision and recall per class. Write a hand-made gold set of about 30 sentence and passage pairs in the test fixtures (fictional text only).
5. **Screen**: pick a project draft; each cited sentence with its label, the source quote side by side, and a correct-this button; a library work's citing statements with counts per label. **Command** `urt citation-check draft|work|score`. **MCP** `citation_check_draft` (read only).
6. **Tests** with a fake model and a temporary library: supported, not supported and cannot-check cases; an invented quote dropped; corrections survive a re-run; per-class precision and recall on the gold set.
7. `docs/tools/citation-check.md`: the labels and the rule, the error rates from the gold set, Semantic Scholar's terms, and what leaves the computer.

## Done when
- every label shown has a real quote from the source, or says it cannot check and why;
- corrections persist; per-class precision and recall are reported;
- the screen works by hand with a stub or local model; `pnpm test` and `pnpm typecheck` pass.

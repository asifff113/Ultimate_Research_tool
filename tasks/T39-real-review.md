# T39: One real review, from question to draft

**Suggested tool:** Claude Code Sonnet, working beside the owner. Fallback: Codex.
**Branch:** `task/T39` from `origin/dev`, in its own worktree. **Start after T31, T35 and T37 are merged** and the blocking findings of T37 are fixed.
**Needs from the owner:** a topic; the screening, extraction and risk-of-bias decisions (they are a person's job); which model to use.
**Owns:** `docs/first-review/` (new). Small bug fixes in `packages/core/src/review-workflow/` and its `cli/` files, with tests. Report bugs in other tools; do not fix them here.

## Why
The plan calls the platform finished when one real topic runs end to end to a draft with PRISMA, a forest plot and the checklist. So far only invented papers and fake models have gone through it.

## Choose the topic with the owner
It should give about 100 to 300 records and 5 to 15 included studies, have open-access full texts and one numeric outcome that can be pooled, and have a published review with a meta-analysis to compare with. Offer three candidates with their record counts and let the owner choose. Do not look at the published review's included studies until step 4.

## Do
1. Write the protocol with the owner, and fix it before the search.
2. Run the 11 stages on the screen, as a user would. Keep a diary: time per stage, model time, clicks that felt wasted, anything that had to be done outside the tool.
3. The owner decides every record, cell and judgement. You prepare and explain; you never decide for them or mark something as checked. A stage may be done over several days.
4. **Compare with the published review:** which included studies did we find, miss or exclude, and why? How do the pooled estimate and its interval differ, and what explains it? A difference is a finding, not something to tune away.
5. Check 20 sentences of the draft by hand against their sources: supported, overstated or wrong.

## Keep out of the repository
Paper texts, abstracts, PDFs, the library, the owner's name and folder paths. Commit only the protocol, counts, DOIs, our own numbers, the PRISMA chart, the forest plot and the diary. Ask the owner before committing the draft.

## Done when
- `docs/first-review/README.md` tells the story with the numbers above, including what went wrong;
- the draft, chart, plot and checklist exist, and `urt check` on the draft has no errors;
- the report ranks the ten problems that cost the most time;
- `pnpm test` and `pnpm typecheck` pass.

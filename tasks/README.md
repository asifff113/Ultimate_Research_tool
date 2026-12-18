# Tasks: how work is handed out

The plan is [../docs/PLATFORM-PLAN.md](../docs/PLATFORM-PLAN.md). The coordinator (the main Claude Code chat) writes one brief per task. Any AI tool can do a task: Claude Code, Puku AI, Codex, Antigravity, Gemini CLI.

## Starting a task

Give any AI tool opened in this repository the prompt in [PROMPT.md](PROMPT.md). It reads these rules and the board, picks a task, claims it and does it.

**Picking a task.** Take one task whose status on [BOARD.md](BOARD.md) is **ready**, whose "Needs" you can meet (a browser, running commands, a strong model) and, if possible, one suggested for your tool. Run `node scripts/task.ts list` first and skip claimed tasks. If no ready task fits you, say so and stop: do not invent work.

## One agent per task

A task belongs to exactly one agent at a time. The lock is the claim script, not the board:

```
node scripts/task.ts claim T04 --agent "Puku AI 2.8"
node scripts/task.ts list
node scripts/task.ts release T04
```

`claim` takes a lock that every worktree on this computer shares, then creates branch `task/T04` from `origin/dev` and the worktree `../urt-wt/T04`. If the task is already claimed it fails and says by whom: **then stop, do no work on it, and tell the owner.** Only the owner or the coordinator releases a claim (for example when an agent hit its usage limit and another must take over; the new agent continues in the same worktree).

- **One task at a time.** Finish, hand it over with `done`, then stop. Start another only when the owner asks.
- **No parallel copies of yourself on one task.** If your tool has a multi-agent or multitask mode, use one agent per task. Splitting one task across sub-agents is allowed only when the brief lists disjoint files for each part.
- **Tasks without git** (a deep-research prompt in a browser, a browser agent writing notes): the owner claims them on the agent's behalf, with the same command, before pasting the brief.

## Rules for the agent doing a task

1. **Claim first, then work only in the worktree the claim created**, never in the main folder: two tools switching branches in one folder break each other. Run `pnpm install` there once. If your tool only edits files inside the folder it has open, stop after the claim and ask the owner to open the worktree folder in it; never copy files back and forth through the main folder, and never write files there with shell commands to get around the tool.
   Exception: research tasks that only write untracked notes (the brief says so) still claim, then work in the main folder and use no other git commands.
2. **Touch only the files your brief lists.** Other tasks run at the same time on other files. If you must change a file outside your list, stop and say so in your report.
3. **No new dependencies** and no API keys without the owner's approval. If you need one, stop and ask in your report.
4. **Nothing invented.** Every tool follows "grounded or dropped": model output that cannot show its quote in the source text, or carries a number its passage does not have, is removed. References come only from real records.
5. **Deterministic checks need no model.** Anything that can be computed is computed, and works offline.
6. **Network:** only when the user asks, through `packages/core/src/scholar.ts` (polite, retried, `UltimateResearchTool/0.1` as client name). Tests never touch the network: pass a `fetcher` as `packages/core/test/literature.test.ts` does.
7. **Privacy:** no personal details (names, emails, paths with user names) in code, tests, docs, commits or requests to outside services.
8. **Commits:** on your task branch only. Plain messages saying what changed and why. **No AI attribution of any kind**: no `Co-Authored-By` lines, no "Generated with" lines. Do not push, merge or rebase other branches.
9. **No third-party text in the repository.** Test fixtures and examples are written by hand, never copied abstracts or papers. Tools follow the design rules in `docs/PLATFORM-PLAN.md` section 9.
10. **Style:** match the code around you: TypeScript run directly by Node 24 (no build step), zod for data shapes, small pure functions, comments only where the reason is not obvious. Plain English in user-facing text and docs.
11. **Done when:** `pnpm test` and `pnpm typecheck` pass in your worktree, the brief's own "Done when" list is met, and your report is written.

## The report

Write `tasks/reports/T<nn>.md` on your branch and commit it last:

```
# T<nn> report
Agent and model: (e.g. Puku AI 2.8)
Branch: task/T<nn>, last commit <hash>
## Done
## Not done, and why
## Decisions I made that the coordinator should check
## Questions for the owner
## How to try it (commands)
```

Then hand it over:

```
node scripts/task.ts done T04            # code tasks: checks your commits, report and a clean worktree
node scripts/task.ts done T02 --notes    # tasks that only write untracked notes
```

and tell the owner it is ready for review. The coordinator (or Codex as a second reviewer) reads the branch, asks for fixes or merges it into `dev`. `dev` goes to `master` when the owner says so.

## Files

- [BOARD.md](BOARD.md): every task, its tool, branch and status.
- `T<nn>-<slug>.md`: the briefs.
- `reports/`: reports from finished tasks.

# Tasks: how work is handed out

The plan is [../docs/PLATFORM-PLAN.md](../docs/PLATFORM-PLAN.md). The coordinator (the main Claude Code chat) writes one brief per task. Any AI tool can do a task: Claude Code, Puku AI, Codex, Antigravity, Gemini CLI.

## Starting a task

Open the AI tool in this repository's folder and send one line:

> Read tasks/README.md and tasks/T04-sources.md, then do T04.

## Rules for the agent doing a task

1. **Work in your own worktree, never in the main folder.** Two tools switching branches in one folder break each other. From the main folder:
   ```
   git fetch origin
   git worktree add ../urt-wt/T04 -b task/T04 origin/dev
   cd ../urt-wt/T04
   pnpm install
   ```
   Exception: research tasks that only write untracked notes (the brief says so) work in the main folder and use no git commands.
2. **Touch only the files your brief lists.** Other tasks run at the same time on other files. If you must change a file outside your list, stop and say so in your report.
3. **No new dependencies** and no API keys without the owner's approval. If you need one, stop and ask in your report.
4. **Nothing invented.** Every tool follows "grounded or dropped": model output that cannot show its quote in the source text, or carries a number its passage does not have, is removed. References come only from real records.
5. **Deterministic checks need no model.** Anything that can be computed is computed, and works offline.
6. **Network:** only when the user asks, through `packages/core/src/scholar.ts` (polite, retried, `UltimateResearchTool/0.1` as client name). Tests never touch the network: pass a `fetcher` as `packages/core/test/literature.test.ts` does.
7. **Privacy:** no personal details (names, emails, paths with user names) in code, tests, docs, commits or requests to outside services.
8. **Commits:** on your task branch only. Plain messages saying what changed and why. **No AI attribution of any kind**: no `Co-Authored-By` lines, no "Generated with" lines. Do not push, merge or rebase other branches.
9. **Style:** match the code around you: TypeScript run directly by Node 24 (no build step), zod for data shapes, small pure functions, comments only where the reason is not obvious. Plain English in user-facing text and docs.
10. **Done when:** `pnpm test` and `pnpm typecheck` pass in your worktree, the brief's own "Done when" list is met, and your report is written.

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

Then tell the owner the task is finished. The coordinator (or Codex as a second reviewer) reads the branch, asks for fixes or merges it into `dev`. `dev` goes to `master` when the owner says so.

## Files

- [BOARD.md](BOARD.md): every task, its tool, branch and status.
- `T<nn>-<slug>.md`: the briefs.
- `reports/`: reports from finished tasks.

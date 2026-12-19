# The prompt to give each AI

Open the AI tool in this repository's folder, replace `<NAME>` with the tool and model (for example `Puku AI 2.8`, `Puku Opus 4.8`, `Codex GPT-5`, `Antigravity Gemini 3 Pro`), and paste:

```
You are one of several AI agents building this repository, each on a different task. Your agent name is "<NAME>".
1. Read tasks/README.md, then tasks/BOARD.md, then run: node scripts/task.ts list
2. Pick ONE task that is "ready", that nobody has claimed, and whose "Needs" you can meet. Claim it:
   node scripts/task.ts claim <ID> --agent "<NAME>"
   If the claim fails, pick another. If no task fits you, tell me and stop.
3. Read that task's brief and do exactly what it says, only in the worktree the claim created, touching only the files it lists. If your tool cannot edit files in that worktree folder, stop and ask me to open that folder for you.
4. Finish as the README says: tests and typecheck pass, report written, work committed (no AI attribution lines), then:
   node scripts/task.ts done <ID>
   Then stop and tell me the task is ready for review.
If something is unclear, or you need a new dependency, an API key or a file outside your list, stop and ask me instead of guessing.
```

## Taking over a task (an agent hit its usage limit)

The owner runs `node scripts/task.ts release <ID>`, then gives the new agent:

```
Your agent name is "<NAME>". Read tasks/README.md. Take over task <ID>: claim it with
node scripts/task.ts claim <ID> --agent "<NAME>", read its brief, then read what the previous agent already
did in the worktree (git log, git status, the code) and continue from there. Finish as the README says.
```

## Tools without commands (ChatGPT or Gemini in the browser)

The owner claims for them (`node scripts/task.ts claim T08 --agent "ChatGPT deep research"`), pastes the brief's prompt, saves the answer where the brief says, then runs `node scripts/task.ts done T08 --notes` after writing `tasks/reports/T08.md` (a few lines: who did it, where the result is).

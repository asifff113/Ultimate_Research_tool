# T37: Walk through every screen as a new user

**Suggested tool:** Antigravity (browser). Fallback: Claude Code Sonnet with the browser pane.
**Branch:** `task/T37` from `origin/dev`, in its own worktree.
**Owns:** `docs/walkthrough/` (new). **Find and report; change no code.**

## Why
Seventeen tools were built by different agents, each looking only at its own screen. Nobody has used them one after another. A tool that works but confuses people loses to Elicit.

## Set up
Start the app from your worktree (`pnpm urt --help` shows how) with a new, empty workspace in a temp folder. Use local Ollama (`gemma4:12b`) where a model is needed. No cloud provider, no keys, no sign-ins.

## Do
1. **First five minutes.** Open the app knowing nothing. Write down, in order, what you did not understand. What would you click first? Can you tell what each card is for?
2. **One continuous job.** Make a small library from the fictional papers in `packages/core/test/fixtures/corpus/` (use made-up `.bib` entries and attach the files on screen). Then ask it a question, build a matrix, look for gaps, screen 20 records, run a small meta-analysis from a CSV, and start a systematic review. At each step: could the result of one tool be used in the next without retyping?
3. **Every screen**, at 1280 and 375 pixels wide, in light and dark: the empty state, a wrong input, a long job, reload in the middle of a job, Back, keyboard only, and what is said when no model is running.
4. **Words.** List labels and messages that need a specialist to understand, and places where two tools use different words for the same thing.
5. **Trust.** Wherever text could leave the computer, does the screen say so before it happens?

## Write
`docs/walkthrough/README.md`: a table of findings, worst first, with the screen, the steps, what happened, what you expected, and a size (small, medium, large). Mark each one:
- **blocks**: the job cannot be finished;
- **misleads**: the user would believe something wrong;
- **slows**: confusing, but there is a way;
- **polish**.

End with the ten fixes you would do first. Add screenshots only where words are not enough: small PNG files, with no personal names or folder paths in view.

## Done when
- all 17 tools have been opened and used, or the report says why not;
- each "blocks" and "misleads" finding was seen twice;
- the report says what you did not test.

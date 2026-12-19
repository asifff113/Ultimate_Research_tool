# T28: Try the wave-2 tools with a real local model

**Suggested tool:** Claude Code Haiku or Puku AI 2.7 (needs to run commands on the owner's machine). Fallback: Codex.
**Branch:** `task/T28` from `origin/dev`, in its own worktree.
**Owns:** `benchmarks/research/trial-wave2/` (new: scripts and results), `tasks/reports/T28.md`. Fixes to other files only if they are one-line bugs found by the trial; anything bigger goes in the report for the coordinator.

## Why
Every check of the wave-2 tools used a stub model. Before building on them we need to know how they behave with a real small model on the owner's 8 GB GPU.

## Read first
- `docs/tools/ask-library.md`, `matrix.md`, `reader.md`, `grounding.md`, `library.md`.
- `packages/core/test/fixtures/corpus/` (T17: 12 fictional papers, a gold matrix, 30 questions with answers).
- `packages/core/src/llm.ts`: how an Ollama model is chosen.

## Do
1. Check Ollama is running (`ollama list`). Use `gemma4` for text (it works on this GPU; `qwen3-vl` does not) and `embeddinggemma` for embeddings. If a model is missing, stop and ask the owner to pull it; do not pull large models yourself.
2. In a temporary workspace, add T17's corpus to a library. Run, with the real model:
   - **Ask your library** on all 30 questions: count answers whose cited quotes are all real, sentences dropped, "not in your library" when it should and should not have said so, and agreement with the expected answer (judged by you against the question file, written down per question).
   - **Extraction matrix** with the preset columns on all 12 papers, then `urt matrix score` against the gold matrix: report the counts by error type per column.
   - **Reader** explain (three levels) on three passages and compare on three pairs: note anything wrong.
   - **Library search** with and without embeddings on ten of the questions: does the right paper come first?
3. Record time per call, the model and its version, and any crash or error message.
4. Write the results as Markdown and CSV in `benchmarks/research/trial-wave2/`, and the scripts you used so the trial can be re-run.
5. In the report: what works, what fails and why, and the three changes that would help most.

## Done when
- the trial ran on all four tools with the real model, and the numbers are committed with the scripts;
- the report names the biggest problems.

# T36: How often is the evidence answer right?

**Suggested tool:** Codex (ChatGPT). Fallback: Claude Code Sonnet.
**Branch:** `task/T36` from `origin/dev`, in its own worktree.
**Needs:** Ollama with `gemma4:12b`; the owner's yes to one download (ask first, naming the source, the files and their size).
**Owns:** `packages/core/src/evidence/`, `packages/core/test/evidence/`, the `evidence` command in `packages/cli/`, `benchmarks/research/evidence/` (new), `docs/tools/evidence.md`.

## Why
The weights, the 5-paper minimum and the 70% rule in `rule.ts` were choices, not findings. We do not know how often the per-paper verdicts or the summary are right.

## The data
MedEvidence: 284 questions from 100 Cochrane reviews, with 329 source articles (`github.com/zy-f/med-evidence`, `huggingface.co/datasets/clcp/med-evidence`). The best published model got 62.4%.
- **Its dataset licence was not stated** when we last looked. Read the page again. Unless it allows sharing, keep the data on this computer and commit only question ids and scores: no question text, no abstracts.
- Its labels are higher / lower / no difference / uncertain / insufficient data. Ours are yes / no / mixed / too few studies. Write the mapping down **before** the first run, and leave out questions that do not map. Say how many.

## Do
1. **A fixed-papers mode.** The benchmark names the papers for each question, but `bench` runs its own search. Add an optional `papers` list (PMIDs or DOIs) per question, so that reading is tested apart from searching. Without the list, `bench` works as today.
2. **Pick 60 questions** at random with a recorded seed, spread over the labels. Split them into 30 to look at while working and 30 for the final score.
3. **Score two things apart:**
   - *reading:* is each paper's verdict right? Judge 40 papers by hand from the abstract, before seeing the tool's verdict;
   - *summary:* does the answer match the review? Report a table per label, and "too few studies" on its own.
4. **Try the rule, without new model calls:** recompute the summaries with all weights equal, with a minimum of 3 and of 5 papers, and with 60%, 70% and 80%. If simple counting does as well as the weights, say so.
5. **Recommend**, do not decide: leave the values in `rule.ts` as they are and give the owner the table.
6. Many questions rest on one to three papers, so the 5-paper minimum may refuse most of them. Report that plainly; it is a finding.

## Done when
- `benchmarks/research/evidence/README.md` has the tables, the mapping, the seed, the model and one command to repeat it;
- the report says what our number can and cannot be compared with (the published 62.4% used other models and, in part, full text);
- `pnpm test` and `pnpm typecheck` pass without the data present.

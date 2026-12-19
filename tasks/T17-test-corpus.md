# T17: A hand-written test corpus with gold answers

**Suggested tool:** Puku AI with DeepSeek Flash, or any model that can write files and run one command. This is a lighter task. Fallback: Gemini, Antigravity.
**Branch:** `task/T17` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/test/fixtures/corpus/` (new), and nothing else.

## Why
Ask your library (T13), the extraction matrix (T14), the reader's compare (T16) and later screening all need test papers with known right answers. The repository may hold **no third-party text** (PLATFORM-PLAN section 9), so we write our own: short, clearly fictional papers whose facts we control.

## Do
1. **Twelve fictional papers**, `paper-01.md` to `paper-12.md`. Each is 600-1200 words, with a YAML header (`title`, `authors` (invented names), `year`, `venue: "Fictional Journal of Test Studies"`, `doi: 10.0000/fictional.NN`, `design`), and the sections Abstract, Introduction, Methods, Results, Discussion, Limitations.
   - The first line of the body says: *"This paper is fictional, written for software tests."*
   - Topics: one field throughout (for example, sleep and exam performance in students), so the papers can be compared. Mix the designs: 3 randomised trials, 4 cohort studies, 2 cross-sectional studies, 1 qualitative study, 1 systematic review, 1 simulation.
   - Each paper has: a sample size, a population, an intervention or exposure, a comparator where it fits, a main outcome, an effect size with a 95% CI and p-value, a follow-up time, and a funding statement.
   - **Traps on purpose** (list them in `README.md`):
     - two papers report a result only in a Markdown table, not in the text;
     - one paper never states its sample size;
     - two papers share an author and a similar title (dedupe tests);
     - one paper contradicts another's main result;
     - one paper states a limitation only in the Discussion;
     - one paper has an equation with symbols, one of them undefined.
2. **`gold-matrix.csv`**: one row per paper, with columns `paper, design, population, n, intervention, comparator, outcome, effect, ci, p, follow_up, funding`. For every value also give `<column>_quote`, the exact words from the paper. Write `not found` where the paper does not say it.
3. **`gold-questions.json`**: 30 questions about the corpus:
   - 20 answerable, each with the papers and exact quotes that answer it;
   - 5 answerable only by combining two papers;
   - 5 the corpus **cannot** answer (the expected answer is "not in your library").
4. **`check.ts`** (in the corpus folder, run with `node packages/core/test/fixtures/corpus/check.ts`): it checks that every quote in the gold files appears verbatim in its paper, that every `not found` really is absent (the key number does not appear in the paper), that the headers parse, and that the word counts are in range. It prints `all good` or each problem.
5. `README.md` in the folder: what the corpus is for, the traps, and "fictional; free to use under the repository's licence".

## Rules
- Invent everything: names, numbers, institutions. Do not paraphrase real papers. Real-sounding statistics are fine.
- Do not edit any other file: the tasks that use the corpus will wire it into their tests.

## Done when
- `node packages/core/test/fixtures/corpus/check.ts` prints `all good`;
- `pnpm test` and `pnpm typecheck` still pass (nothing else changed);
- the report lists the traps and any gold answer you were unsure about.

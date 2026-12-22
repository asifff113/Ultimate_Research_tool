# T32: A second test corpus, kept apart from the fixes

**Suggested tool:** a light model that can write files and run one command (Antigravity Hydrogen or Helium, Puku DeepSeek Flash, Claude Haiku). Not the agent that does T31.
**Branch:** `task/T32` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/test/fixtures/corpus-heldout/` (new), and nothing else.

## Why
Every fix so far was tested on the same 12 papers and 30 questions that showed the problem. A tool can pass those and still fail on new papers. This corpus is only for the final check, so its scores mean something.

## Read first
`tasks/T17-test-corpus.md` (the same job, done once) and the first corpus in `packages/core/test/fixtures/corpus/` for the file formats. Match the formats exactly, so the existing scripts can read both.

## Do
1. **Ten fictional papers** (`paper-01.md` to `paper-10.md`, 600-1200 words) on a **different field** from the first corpus: for example, cover crops and soil water on farms. Same YAML header and sections, with DOIs `10.0000/fictional.heldout.NN`. The first line says the paper is fictional and written for software tests.
2. Mix the designs, and write the way real papers vary:
   - durations as digits, as words, and as a period with no number ("one growing season");
   - sample sizes in different units (plots, farms, respondents);
   - two results given only in a table;
   - two papers with equations, one with a symbol that is never defined;
   - a pair that disagrees, a pair that shares an author, one paper with no funding statement;
   - one limitation stated outside the Limitations section.
3. **`gold-matrix.csv`**: the same columns as the first corpus, with quotes, and `not found` where the paper does not say.
4. **`gold-questions.json`**: 30 questions: 12 on one paper, 12 that need two or more papers, 6 the corpus cannot answer. Word the 12 multi-paper questions in many ways: totals, comparisons, "which of these", "do they agree", shared authors, a question that names no paper. Do not copy sentence shapes from the first corpus.
5. **`check.ts`**: the same checks as the first corpus has. It prints `all good` or each problem.
6. **`README.md`**: what it is for, the traps, and this rule: *used only to check finished work; never tune a prompt or a pattern on it*.

## Rules
Invent everything. No third-party text and no paraphrase of a real paper.

## Done when
- `node packages/core/test/fixtures/corpus-heldout/check.ts` prints `all good`;
- `pnpm test` and `pnpm typecheck` still pass;
- the report lists the gold answers you were unsure about.

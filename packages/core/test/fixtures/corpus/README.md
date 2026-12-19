# Fictional test corpus

Twelve short papers with known right answers, for testing the library tools: ask your library, the extraction matrix, the paper compare and, later, screening.

Everything in this folder is invented: the authors, institutions, funders, numbers and results. No paper here is a paraphrase of a real one. The field is one topic throughout (sleep and exam performance in students), so the papers can be compared.

Fictional; free to use under the repository's licence (Apache-2.0).

## What is here

- `paper-01.md` to `paper-12.md`: the papers. Each has a YAML header (`title`, `authors`, `year`, `venue`, `doi`, `design`), a first body line saying it is fictional, and the sections Abstract, Introduction, Methods, Results, Discussion and Limitations. Each body is 600 to 1,200 words.
- `gold-matrix.csv`: one row per paper with the extraction values (design, population, n, intervention, comparator, outcome, effect, ci, p, follow_up, funding). Each value has a `<column>_quote` column with the exact words from the paper. `not found` means the paper does not say it.
- `gold-questions.json`: 30 questions. 20 are answerable from one paper, 5 need two papers, and 5 the corpus cannot answer (expected answer: `not in your library`).
- `check.ts`: checks the whole corpus. Run it from the repository root with `node packages/core/test/fixtures/corpus/check.ts`. It prints `all good`, or one line per problem.

## Designs

| Design | Papers |
|---|---|
| randomised trial | 01, 02, 03 |
| cohort study | 04, 05, 06, 07 |
| cross-sectional study | 08, 09 |
| qualitative study | 10 |
| systematic review | 11 |
| simulation | 12 |

## Traps on purpose

- **Results only in a table:** paper-05 (the adjusted difference for bedtime after midnight) and paper-09 (the odds ratios for screen use) give their main estimates only in a Markdown table. The text points to the table and does not repeat the numbers.
- **No sample size:** paper-07 never states how many students it followed. `n` is `not found`, and question q29 has no answer in the library.
- **Two papers with a shared author and a similar title:** paper-04 and paper-06 are both by Ilse Varga and both titled "Bedtime Regularity and Exam Results", with different subtitles. They are different studies with different samples. A dedupe test should keep them apart.
- **A contradiction:** paper-01 reports a gain of 4.2 points in exam score; paper-02 reports 0.3 points with a confidence interval that includes zero. paper-02's Discussion says so directly.
- **A limitation only in the Discussion:** in paper-08, the fact that bedtimes were self-reported and not checked against devices is raised only in the Discussion. The Limitations section covers the single-university sample and voluntary response. (Methods does say the bedtime was self-reported, but never treats that as a limitation.)
- **An equation with an undefined symbol:** paper-12 uses `k` in its model equation and never says what it is. The matching question (q27) is unanswerable.
- **Missing funding:** paper-02 and paper-09 have no funding statement. paper-12 has no p-value and no funder. Their cells are `not found`.
- **Qualitative and simulated designs:** paper-10 and paper-12 do not give the statistics a trial gives. Their effect, CI and p cells are `not found` (paper-10) or only partly present (paper-12).

## Limits of the checks

`check.ts` verifies that:

- every gold quote appears word for word in its paper;
- every number in a gold value also appears in its quote;
- every `not found` cell is genuinely absent: the paper body must not contain the kind of statement that would answer it (for example, no confidence interval for `ci`);
- each header parses and has the required fields, the design counts match the mix above, each body is 600 to 1,200 words, and the sections are in order;
- the question file has 30 questions in the right types, and each quote is verbatim in a paper it names.

It does not check whether the gold answers are right. That is the job of a human reading the papers, and the report lists the answers I was less sure of.

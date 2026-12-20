# Evidence answer

Ask a question about an effect or a link ("Does spaced practice improve recall in school students?"). The tool searches, reads each paper's title and abstract (or full text you hold under a licence), and shows for each paper **which way it points, with the words that show it**. A summary of yes, no or mixed is given only when enough papers have a direction, and it never stands alone: the counts, the rule and the papers left out are on the same screen.

**What leaves your computer:**
- **Search words** (the searches you see and can edit) go to the databases you tick: OpenAlex, PubMed and Europe PMC by default. Nothing else is sent to them.
- **Titles and abstracts** of the papers found go to the model you choose, one request per paper (plus, if you press "Ask the model for more searches", your question). With a local model (Ollama, LM Studio …) nothing leaves this computer. With a cloud model the screen and the command say so before the run.
- **DOIs** go to api.crossref.org only if you tick "Also ask Crossref about retraction notices".
- Answers are stored in your workspace, in `library/evidence/`, with the search log beside them. Every model call is written to the run log (`library/runs.jsonl`, tool `evidence`).

## How a verdict is checked

For each paper the model answers `{ verdict, finding, quote, design, sample size }` at temperature 0. The verdict is one of:

| Verdict | Meaning |
|---|---|
| supports | the paper reports that the effect or link the question asks about was found |
| opposes | it reports that it was not found, or the opposite |
| mixed | the paper itself reports mixed results (some outcomes yes, some no) |
| no finding | it is on the topic but reports no result on the question (a plan, a description, an opinion) |
| not relevant | it is not about the question |

Then code, not the model, checks it with the grounding service ([grounding.md](grounding.md)):

1. **The quote must be in the paper** (its title and abstract, or the licensed full text in your library), after folding quotes, dashes and hyphenation.
2. **Every number of the finding must be in the quoted paragraph.**
3. A **design** (meta-analysis, RCT, cohort, case-control, cross-sectional, case report, other) and a **sample size** each need their own quote. If the quote is not found, the screen says "not stated" and the verdict stands.

A verdict that fails step 1 or 2 is **dropped**: the paper is listed under "Left out, and why" with the reason and what the model said, and it is never counted. A paper with no abstract, and papers beyond the number you chose to read (30 by default), are listed there too as "not read".

## The summary rule

This is the rule, as it is shown on the screen and tested in `packages/core/test/evidence/rule.test.ts`:

1. Only papers whose verdict has a quote found in the paper, and that are not retracted, are counted. Retracted papers are listed apart.
2. A paper counts when its verdict is **supports**, **opposes** or **mixed**. "No finding" and "not relevant" papers are listed but carry no direction.
3. Each counted paper has a weight: **design weight × size weight**.

| Design | Weight | | Sample size | Weight |
|---|---|---|---|---|
| meta-analysis | 4 | | 1000 or more | 1.25 |
| RCT | 3 | | 100 to 999 | 1 |
| cohort | 2 | | 30 to 99 | 0.75 |
| case-control | 1.5 | | fewer than 30 | 0.5 |
| cross-sectional | 1 | | not stated | 0.5 |
| other | 0.5 | | | |
| case report | 0.25 | | | |

A design that is not stated, or whose quote was not found, weighs as "other".

4. With **fewer than 5** counted papers the answer is **"too few studies"**, however clear they are.
5. Otherwise: **yes** when the papers that support hold at least **70%** of the counted weight, **no** when the papers that oppose do, and **mixed** in every other case (papers that report mixed results count toward the total and toward neither side).

The weights are choices, not measurements: they are written in `rule.ts` (`DESIGN_WEIGHTS`, `SIZE_STEPS`, `MIN_STUDIES`, `AGREEMENT`) in one place so they can be argued with. The counts of each verdict (support, oppose, mixed, no finding, not relevant, dropped, retracted) are always shown next to the answer. The weighted shares are shown only under it, with a sentence saying they are not a result on their own.

## Retractions

Two places can say a paper is retracted:

1. **The search record.** OpenAlex's `is_retracted` field, PubMed's "Retracted Publication" type and Europe PMC's retraction type set the flag while searching; a record found in several databases is retracted if any of them says so. This is always on.
2. **Crossref update notices**, only when you ask (`--crossref`, or the tick on the screen). Crossref's record of the DOI lists notices of type retraction, withdrawal, removal or partial retraction (`updated-by`); a title that starts "Retracted" also counts. This sends the DOIs of the papers found to api.crossref.org, one request each, and it catches notices the search records miss. If Crossref cannot be reached for a DOI, the answer says so.

A retracted paper is **not read by the model and not counted**. It is listed apart, with who flagged it.

## Coverage

Every answer starts with a coverage line: which databases were searched and how many records each gave (or that it failed), the day, how many papers were read from title and abstract and how many from licensed full text in your library, how many were not read, and how many retracted ones were left out. A paper that is not there is "not in the databases searched on <date>", which is not the same as not in the literature. Full text is used only for a paper that is in your library with a recorded licence on its file ([library.md](library.md)); otherwise the verdict rests on the abstract and says so.

## Using it

**Screen** (Evidence answer): Ask a question. Make the searches from your words (or ask the model for more), edit them, tick the databases, choose a model and run. The answer shows the summary with its counts and the rule, a table of papers (verdict, the quote in context, design, n, year, retracted flag), the retracted papers apart and the dropped ones with reasons. "Add to library" adds the ticked papers (or all with a verdict) to your library.

**Command:**

```
urt evidence ask "Does spaced practice improve recall in school students?" --provider ollama --model gemma4:12b
urt evidence ask "..." --queries "spaced practice recall; distributed practice pupils" --source openalex,pubmed --crossref --to-library
urt evidence list
urt evidence show <id>
```

**For other AI assistants:** `urt_evidence_ask` runs the whole thing (the model is local Ollama unless a provider is named); `urt_evidence_get` lists or reads saved answers and runs no model or search.

## Benchmark hook

```
urt evidence bench questions.jsonl --provider ollama --model gemma4:12b
```

`questions.jsonl` is your own file, one JSON object per line: `{"question": "Does X reduce Y?", "verdict": "yes"}`, with `verdict` of `yes`, `no` or `mixed` (`supports` and `opposes` are accepted), and optionally `"queries": ["..."]` to fix the searches. The command runs every question and prints, for each, the given verdict, the tool's answer and its counts. It reports **agreement among the questions it answered** and, apart, how many had "too few studies" (not counted as right or wrong). A published set such as MedEvidence is not copied into this repository: point the command at a local copy, converted to this shape.

## Limits

- Only title and abstract are read unless the paper is in your library with licensed full text, so the verdict can miss what the full text says. Abstracts that omit the result give "no finding".
- A model can still choose the wrong verdict for a quote that is real. The quote and the design and size quotes are there so you can see it, and the answer is a reading of abstracts, not a systematic review.
- The summary says what the papers found, not whether the effect is real: it does not look at bias, and weights are only design and size.

## For developers

The engine is `packages/core/src/evidence/` (`read.ts` reads one paper, `rule.ts` is the rule, `retraction.ts` the Crossref check, `run.ts` the whole run and its files, `bench.ts` the benchmark, `format.ts` the text form); tests are in `packages/core/test/evidence/` with a mocked fetcher, a fake model and hand-written fictional papers.

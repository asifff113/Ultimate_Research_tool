# Citation check

Two questions about citations, each answered with the words that show it:

1. **Does the paper I cite back the sentence I cite it for?** (the *draft check*)
2. **How do other papers cite a work in my library: in support, in contrast, or in passing?** (*citing statements*)

Scite labels citing sentences but does not show its error rates, and nothing checks a draft's own citations against the sources. This tool does both, shows the rule, shows its error rates on a hand-made set, and lets you correct any label.

## The draft check

For every sentence of your paper that cites `[@key]`:

1. The key is looked up in your library (by citekey). A key that is not there is **cannot check: not in your library**.
2. The best passages of that work are found with the library's full-text index ([grounding.md](grounding.md)), plus its abstract.
3. A model, at temperature 0, reads the sentence and the passages and answers one of four things: `supported`, `partly`, `not supported`, or `silent` (the passages say nothing about it). Every answer but silence must give a **verbatim quote** and the passage it is in.
4. Code checks the quote. If it is not word for word in the cited work, the label is dropped and the pair becomes **cannot check (dropped: reason)**. A quote that belongs to another work is reported as the wrong work.
5. Code checks the numbers. A sentence marked `supported` that has a number its passage does not have is lowered to `partly`, and the number is named.

### The labels

| Label | Meaning | Always shows |
|---|---|---|
| supported | a passage says what the sentence says: same finding, same direction, same numbers | the quote |
| partly | it says part of it, or something narrower or weaker, or different numbers | the quote |
| not supported | the passage is about the same thing but says something else | the quote that says it |
| cannot check | no text, not in the library, the passages are silent, or the label's quote was dropped | the reason |

A sentence that cites two works is checked once per work. The model is told which citation is "this paper" and which are "another paper", and is asked to judge only this paper.

### What may be quoted

Same rule as [ask-library.md](ask-library.md): full text only from **files you supplied** or files with a **recorded licence**; otherwise the **abstract** is used and the result says so ("rests on the abstract"). Every result states its coverage: the database (your library), the date, and how many pairs were read from full text, from the abstract only, or had nothing to read. "Open licences only" narrows full text to Creative Commons and public domain.

### Where the results go

The report is saved in the paper (`.urt/citation-check.json`) and read by the screen, the command and the MCP tool. It does not change the existing checks (`check.ts`); `citationFlags` turns the findings into flags with the same fields (rules `CC001` not supported, `CC002` partly, `CC003` could not check) so a screen can list them beside those. Every run is one line of `<workspace>/library/runs.jsonl` with the prompts, the chunks shown and what was kept and dropped.

## Citing statements

For a library work, the sentences of other papers that cite it are fetched from **Semantic Scholar** and labelled `supports`, `contrasts` or `mentions`.

**The rule** (no model; the same sentence always gets the same label):

- **R1** a contrast cue (*in contrast to, contrary to, unlike, failed to replicate, did not replicate, inconsistent with, not consistent with, contradicts, conflicts with, disagrees, refutes, challenges the findings of, calls into question, does not support, no support for ...*) and no support cue gives **contrasts**.
- **R2** a support cue (*consistent with, in line with, in agreement with, agrees with, confirms, corroborates, replicates, supports the findings, in support of ...*) and no contrast cue gives **supports**, unless Semantic Scholar says the citation is a use of the **method** only.
- **R3** a weak cue (*as shown by, similar to, similar results were found, also found, likewise, in the same direction, extends the findings ...*) gives **supports** only when Semantic Scholar's intent for the citation is **result**.
- **R4** both kinds of cue in one sentence cannot be tied to this one citation: **mentions**.
- **R5** anything else: **mentions**.

Semantic Scholar's intents (background, methodology, result) are one input, used in R2 and R3. Each label shows the rule and the cue words that decided it. The honest limits: a sentence often cites several papers and a cue may be about another; intents come once per citing paper, not per sentence; a contrast with no cue word (*"However, the effect disappeared ..."*) is read as a mention.

### Semantic Scholar

- It needs **your own API key** (`SEMANTIC_SCHOLAR_API_KEY`, kept in Models). Without it nothing is fetched and the result says what is missing. Nothing is scraped.
- Citing sentences and intents are Semantic Scholar's data, used under [its API terms](https://www.semanticscholar.org/product/api/license). The screen says so beside every list. They are shown and **not stored**: only your corrections are kept, by a hash.
- OpenAlex (CC0) stays the backbone for citation links elsewhere; this is the optional attributed layer.

## Corrections

Change any label (draft or citing) on the screen, or with `urt citation-check correct`. A correction is one line in `<workspace>/library/citation-check/labels.jsonl`, appended and never rewritten, and **a new run never overwrites it**: your label is shown, the check's label stays visible beside it, and "undo" appends a line that takes it back. A draft pair is identified by its sentence's words and its key, so editing elsewhere in the draft does not lose a correction. Corrections store no text from other papers.

## Error rates

`urt citation-check score <gold.jsonl>` runs the checks on a hand-made gold set and prints **precision and recall for every class**, a confusion table and the pairs that were wrong. There is no single accuracy number. The gold set is `packages/core/test/citation-check/gold.jsonl`: 33 pairs of invented text written for this tool (20 draft pairs, 5 per label, and 13 citing sentences). Add your own lines to measure your model on your field.

Measured on 2026-12-20:

**Citing statements** (the rule; exact and repeatable, 13 sentences)

| Class | Gold | Given | Right | Precision | Recall |
|---|---|---|---|---|---|
| supports | 4 | 3 | 3 | 100% | 75% |
| contrasts | 5 | 4 | 4 | 100% | 80% |
| mentions | 4 | 6 | 4 | 67% | 100% |

The two misses are the limits above: an ambiguous sentence (R4) and a contrast with no cue word.

**Draft check** (gemma4:12b through Ollama, temperature 0, 20 pairs)

| Class | Gold | Given | Right | Precision | Recall |
|---|---|---|---|---|---|
| supported | 5 | 5 | 5 | 100% | 100% |
| partly | 5 | 4 | 4 | 100% | 80% |
| not supported | 5 | 7 | 5 | 71% | 100% |
| cannot check | 5 | 4 | 4 | 100% | 80% |

Five pairs per class is too few to read more into than "it works on easy invented cases": a single pair moves a rate by 20 points. The model overcalled "not supported" twice (a different number in the sentence, and a passage on a related topic). A real-model trial on real papers is a separate task. These numbers are for one model; run `score` with yours.

## Where it is

- **Screen:** the "Citation check" card. Pick a paper and a model; each cited sentence shows its label, your sentence and the source quote side by side (the quote marked in its paragraph), and a "correct this" control. The second tab picks a library work and lists its citing sentences with counts per label.
- **Command:** `urt citation-check draft <paper-folder | draft.md> [--provider --model] [--open] [--json] [--out report.json]`, `show <paper-folder>`, `work <number | citekey | doi>`, `correct <draft|citing> <id> <label | reset> [--note "..."]`, `score <gold.jsonl> [--provider --model]`. The library is the one in `--workspace` (default `papers`).
- **MCP:** `urt_citation_check_draft` returns the last saved report of a paper. Read only: it runs no model.
- **Engine:** `packages/core/src/citation-check/` (`checkCitationDraft`, `checkCitationProject`, `citingStatements`, `labelCiting`, `scoreCitationGold`).

## What leaves the computer

- **Draft check:** each cited sentence (with its citekeys replaced by "this paper" / "another paper") and up to four passages of the cited work go to the model you pick. With a local model, such as one run by Ollama, **nothing leaves**; with a hosted model they are sent to that provider, and the screen and command say which before asking. Everything else (lookup, quote and number checks, labels file) runs on your computer.
- **Citing statements:** only the work's identifier (its Semantic Scholar id, DOI, arXiv or PubMed id) and your Semantic Scholar key go to `api.semanticscholar.org`, and only when you press the button. No text of yours is sent.

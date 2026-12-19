# Checks

Every check is deterministic: no model is involved, and each finding names the sentence, says why it matters, and suggests a fix. They appear in the paper's **Check** tab, in `urt check`, and in the HTML report. `urt check --rules` lists them from the command line.

**Errors** break the link to your data or references. **Warnings** are things reviewers notice. **Notes** are suggestions.

## Your data and references

| Rule | Finds |
|---|---|
| URT001 | A `{{reference}}` that points at nothing, or an expression made of typed numbers |
| URT002 | A number typed by hand that comes from neither your tables nor your notes |
| URT003 | A statement marked `[citation needed]` |
| URT004 | A citation key that is not in `refs.bib` |
| URT005 | An internal claim id left in the text |
| URT006 | A `%` after a value that is not a percentage |
| URT007 | `n =` before something that is not a count |
| URT008 | A statistic under another statistic's name (`p =` on an effect size) |
| URT009 | "Significant" (or "not significant") against the p-value beside it, at .05 |
| URT010 | Arithmetic between two different measures |
| URT012 | One group's size used without naming the group |
| URT013 | A citation typed as text, such as "(Smith et al., 2020)", instead of `[@key]` |
| URT011 | A citation of a work that the last online reference check (`urt refs`) found retracted or under concern |

## Writing

| Rule | Finds |
|---|---|
| URT101 | A vague intensified comparison ("significantly improves") with no number |
| URT102 | Stacked hedges |
| URT103 | Filler phrases, and sentences that rate a finding instead of saying what follows from it ("offers a deeper understanding", "serves as a key mechanism"), a method described by its purpose ("This sample was gathered … to assess"), a result repeated as its own proof ("This confirms the observed …"), and back-references ("As previously noted") |
| URT104 | A generic opening sentence |
| URT105 | A paragraph that ends by restating itself |
| URT106 | Words heavily overused in generated text (unless your field really uses them) |
| URT107 | An appeal to prior work without a citation |
| URT108 | A claim to be first |
| URT109 | The same sentence twice |
| URT110 | Any other comparison without a number (the [specificity coach](#specificity-coach)) |

While writing, the tool sends the URT102–URT107 patterns, claims to be first that the notes do not make (or make with a hedge such as "as far as we know"), and sentences that repeat an earlier section back to the model once to fix. A fix is kept only if it does not make the data or citations worse.

## Specificity coach

For URT101 and URT110 the tool looks the missing value up in your tables:

- when the sentence names a measure and what is compared, it proposes the values as `{{table.row.column}}` references (never typed numbers), which you add with one click or `urt check --attach`;
- when your table shows the opposite of what the sentence says, it says so;
- when it cannot tell, it asks you, and lists the candidate values.

Claims in the claim list that compare without any evidence are listed too, before a word is written.

## Consistency across the paper

| Rule | Finds |
|---|---|
| URT301 | A number in the abstract that appears nowhere else |
| URT302 | The abstract and the results disagreeing about significance or direction |
| URT303 | A claim made only in the abstract |
| URT304 | The same value written with different decimals |
| URT305 | Mixed styles for p-values, percentages or thousands |
| URT306 | An abbreviation used before it is defined (abstract and body are read separately) |
| URT307 | An abbreviation defined twice |
| URT308 | An abbreviation never defined (names from your tables and common ones are skipped) |
| URT309 | The long form written out again after the abbreviation |
| URT310 | One term in different spellings ("fine-tuning" and "finetuning") |
| URT311 | UK spelling in a US paper, or the reverse |
| URT312 | "Participants", "subjects" and "respondents" mixed |

## Genre checks

Switched on by each genre file.

| Rule | Finds |
|---|---|
| URT201 | An uncited statement about the literature (reviews) |
| URT202 | Too much hedging (position papers) |
| URT203 | Planned work in the past tense (proposals) |
| URT204 | Details that could identify a person (case reports) |
| URT205 | No contributions statement (conference papers) |
| URT206 | Personal opinion (systematic reviews) |
| URT207 | A chapter that does not say how it fits the thesis |

## Figures and tables

| Rule | Finds |
|---|---|
| URT401 | A figure the text never cites (write `[fig:id]` or "Figure N") |
| URT402 | A table the text never uses |
| URT403 | A paragraph that lists four or more values a figure already shows |
| URT404 | A problem the figure validator found before drawing (FIG001–FIG017, see [FIGURES.md](FIGURES.md)) |
| URT405 | A problem the diagram checker found before drawing (DGM101–DGM118, see [DIAGRAMS.md](DIAGRAMS.md)); URT401 also covers diagrams the text never cites |


## Claim strength and statistical reporting

| Rule | Finds |
|---|---|
| URT501 | Causal wording in a sentence that matches an observation or interpretation in the ledger, under a design checked for associative wording |
| URT502 | Near-significance wording such as "approached significance" or "marginally significant". A directional "trend toward" needs statistical context. |
| URT503 | A reported inferential test with neither an effect size nor a 95% confidence interval, or a p-value inequality when the matching row gives one compatible exact p-value |
| URT504 | A missing limitations paragraph in a genre that expects limitations in its Discussion, or a ledger limitation missing from the Discussion |

Set `design:` in `urt.yaml`. The table is an editorial choice for the checker. Assessing causal identification requires the actual study methods.

| Design | How URT501 treats causal wording |
|---|---|
| `cohort`, `case-control`, `cross-sectional`, `qualitative` | Suggests associative wording for a matched finding |
| `rct`, `experiment` | Leaves causal wording for the author to assess |
| `quasi-experiment`, `simulation`, `review` | Defers to the author because the design label alone cannot resolve the claim |
| Omitted | Stays quiet |

URT503 checks the sentence and the table row it links to. If the sentence names one unambiguous row with an interval, the warning can suggest the interval as a `{{table.row.column}}` reference. The exact p-value suggestion also requires one unambiguous row and an exact value consistent with the reported inequality. Authors can copy these references into the sentence.

URT501 and URT504 match ledger claims using shared wording and evidence links. Restatements that use different wording can require manual review.

[Wood et al. on near-significance language](https://www.bmj.com/content/348/bmj.g2215), [APA JARS–Quant](https://apastyle.apa.org/jars/quantitative), and [CONSORT 2010, item 17a](https://www.bmj.com/content/340/bmj.c869) informed these rules.

## Before you submit (`urt gate`)

`urt gate <folder> [--venue id]` gathers the checks above with the venue's own limits into one verdict: "Ready", or "N items block submission" (exit code 1). It is also the **Before you submit** panel of the Check tab. Items are **block**, **warn** or **pass**.

| Group | Blocks | Warns |
|---|---|---|
| Length | words over a firm limit (main text, abstract) | words over a limit the venue words as "ideally" |
| Required parts | a required section or statement is missing | |
| Anonymity (double-blind venues) | an author's full name or an email in the text | a surname, an affiliation, first-person self-reference, a code-host link, a grant number, an acknowledgements section |
| Draft checks | every error of `urt check` | every warning of `urt check`, including URT501–URT504 |
| References | a citation key missing from `refs.bib` | incomplete or duplicate entries, no DOI, not checked online |
| Figures and tables | over `figureLimit` or `tableLimit` | URT401–URT405 warnings |
| AI-use declaration | the venue wants one and exports leave it out | |

Venue limits are written in the venue files with the page they come from and the day they were read; see [tools/gate.md](tools/gate.md) for each venue and its source.

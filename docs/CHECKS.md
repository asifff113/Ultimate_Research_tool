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

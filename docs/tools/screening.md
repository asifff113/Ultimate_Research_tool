# Screening

Decide which records belong in a review. The tool puts the records most likely to matter first, you decide every one, and it says "you can stop" only when a statistical test shows it. Code: `packages/core/src/screening/`; command `urt screening`; screen in the app; MCP tool `urt_screening_status`.

## What it will never do

- **It never excludes a record on its own.** The order only decides which record you see first. A record is "exclude" only after a human decision that names one of your exclusion criteria as the reason.
- **It never says "you can stop" because of a counter.** "The last N records were all irrelevant" is shown as a warning that gives no guarantee (in a 2026 comparison of 15 stopping methods, rules of that kind reached about 35% recall on average, see section 9 of the [platform plan](../PLATFORM-PLAN.md)).

## A project

A project is one file, `<workspace>/library/screening/<id>.json` (not a table of the library database). It holds:

- the **records**: works of your library chosen by collection or tag, or a CSV file (columns `title`, `abstract`, optionally `year`, `authors`, `doi`), or a RIS file;
- the **criteria**: short sentences, each an inclusion or an exclusion criterion (`i1`, `i2` … and `e1`, `e2` …);
- the **stage**: `title-abstract` or `full-text`;
- one or two human **reviewers**, blind by default when there are two;
- the whole **decision history**, the model's votes, the stop checks and how conflicts were settled.

Every decision records the reviewer, the time, the stage, the place of the record among that reviewer's decisions (the order in which it was shown), where it was shown from (random sample, ranked, stop check) and, for an exclusion, the criterion. A changed mind is a new row: nothing is overwritten. `urt screening export <id>` writes all of it.

"Maybe" counts as include for the next stage. Starting the full-text stage carries forward the records standing at include or maybe; the title-and-abstract decisions stay in the history.

## The order

1. The first 10 decisions come from a random sample of the records, fixed by the project's seed, so the classifier sees both kinds of record.
2. Then each record is turned into a TF-IDF vector (single words and pairs of neighbouring words) and a naive Bayes classifier, written in this repository, learns from your decisions (include and maybe against exclude). Records without a decision are shown highest score first. It is retrained after every 5 decisions. No new dependency, no model, nothing leaves your computer.
3. With two reviewers in blind mode, each one's order learns only from that reviewer's own decisions.

## Stopping: the rule and its guarantee

The reference is Callaghan MW, Müller-Hansen F. *Statistical stopping criteria for automated screening in systematic reviews.* Systematic Reviews 2020; 9: 273. doi:10.1186/s13643-020-01521-4 (open access, CC BY 4.0). The tool implements its random-sampling test:

1. You set a target recall (default 95%) and a confidence (default 95%).
2. At any point, **draw a stop check**: a random sample (fixed by the seed) of the records not yet screened. It is shown first, in random order, and you screen it like any other records.
3. When the sample is decided, the hypergeometric test runs. With N records unscreened when the sample was drawn, n in the sample, k of them relevant, ρ_AL relevant found before the sample and ρ_seen = ρ_AL + k:
   - K_tar = ⌊ρ_seen / target − ρ_AL⌋ + 1, the fewest relevant records left that would still mean recall below the target;
   - p = P(X ≤ k) for X ~ Hypergeometric(N, K_tar, n);
   - the null "recall is below the target" is rejected when p < 1 − confidence.
4. Only then does the screen say: *You can stop: recall ≥ 95% with 95% confidence.* It adds the **residual risk**: the expected number of relevant records still unseen, the most that can be unseen at this confidence (the upper limit the data allow), and the lowest recall that fits.

The guarantee is statistical: if the null were true, the test would pass by chance at most 5% of the time. It rests on the sample being random, which is why the tool draws it itself. It also needs every record screened so far to have one settled answer, so open conflicts block the test. A failing stop check says so and tells you to keep screening; you can draw another later. The suggested sample size is the smallest one that passes if none of its records is relevant; with few relevant records found so far it can be nearly all the remaining records, which is the test being honest.

The paper also describes "ranked quasi-sampling": treating the latest screened records as if they were a random sample. They are not random, so it gives no guarantee. The tool uses it only as a hint ("the latest records are nearly all irrelevant, drawing the stop check is worth it"), starting when its p falls below twice the confidence margin (our reading of the paper's looser threshold; it changes when you are told to sample, never what the test says).

## Model as second reviewer (off by default)

- **What the model sees:** one record at a time, only the title, the abstract and your criteria. One call per record, temperature 0.
- **What it returns:** include, exclude or unsure, with a quote from the title or abstract. A quote that is not in the record (compared after folding case, spacing and punctuation, at least 12 characters) turns the vote into **unsure**, and the vote it first gave is kept next to it.
- **The rule:** include if either reviewer includes; unsure means include. So the model's vote can only keep a record in. A record you excluded that the model included or was unsure about goes on to the next stage and is listed as a conflict for you to settle.
- **Calibration first:** the model is compared with your first 100 decisions (sensitivity: the share of what you included that it kept; specificity: the share of what you excluded that it excluded). It cannot be turned on before that, and a low sensitivity shows a warning. Fewer than 100 decisions is flagged.
- **A sample of what it would exclude** (random, fixed by the seed) is shown so you can check it.
- Each run is written to the run log of the library (`library/runs.jsonl`) with the model, the prompt and its hash.

## Two reviewers

Blind mode hides the other reviewer's decisions, the conflicts and the agreement until both have decided every record of the stage. Then the conflicts are listed (one says include or maybe, the other exclude), and a person settles each one; the decisions that led to it stay in the history. The agreement shown is the percentage and **Cohen's kappa** (maybe counts as include; a kappa over the three answers is in the data too). Kappa is not defined when both reviewers gave only one answer.

## PRISMA counts

Records identified, screened, excluded at title and abstract, full texts assessed, excluded at full text with the reason counted per criterion, and included. The result is a `PrismaCounts` object that the flow-chart tool accepts, marked "not final" until the stages are complete and the numbers add up. Duplicates removed before screening are not tracked here.

## Simulation

```
urt screening simulate labelled.csv     # columns: title, abstract, label (1/0, include/exclude)
```

Replays your labelled dataset through the same order, with the labels standing in for the human, and reports the work saved over sampling at 95% recall (WSS@95 = (N − n) / N − 0.05, where n records had to be screened to find 95% of the relevant ones) and the point at which the stopping test passes, with the recall actually reached. The SYNERGY datasets are downloaded by you; none is in this repository.

## What leaves your computer

Nothing, unless you turn on the model reviewer with a remote provider: then the **title and abstract of each record and your criteria** are sent to that provider, one call per record. With a local model (for example Ollama) nothing leaves. Importing from your library, the order, the test, kappa, PRISMA counts and the simulation run on your computer. The tool makes no network call of its own.

## Coverage

The tool screens the records you give it. It does not search: the databases and the date of the search belong to the records you import. At title and abstract it reads only the title and abstract (if a record has no abstract, the screen says so).

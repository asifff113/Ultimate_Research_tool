# T34: Screening on real reviews (SYNERGY+)

**Suggested tool:** Codex (ChatGPT). Fallback: Claude Code Sonnet.
**Branch:** `task/T34` from `origin/dev`, in its own worktree.
**Needs:** the owner's yes to one download. Ask first, naming the source, the files and their size.
**Owns:** `benchmarks/research/screening/` (new), `packages/core/src/screening/rank.ts` and `simulate.ts`, `packages/core/test/screening/`, `docs/tools/screening.md`.

## Why
The plan promises a measured result for screening, and there is none yet. The order and the stopping test have only been tried on a small made-up set.

## The data
SYNERGY+ (version 3.0): 114 reviews, 168,948 records, CC0, from `github.com/asreview/synergy-dataset`, DOI 10.34894/DDCVCV. Confirm the version, the licence and the split on that page and record them. The label is `label_included`. The dataset has its own 80/20 split.
- Prefer plain files over installing the Python package. If Python is needed, ask.
- Keep the data outside the repository. Commit no titles or abstracts: only review ids, counts and scores.

## Do
1. **Loader script:** turns each review into the columns `urt screening simulate` reads. Count records with no abstract and reviews with fewer than 10 relevant records.
2. **Baseline:** run `simulateScreening` as it is now, 10 seeds per review. Report per review and as median and range: work saved at 95% recall (WSS@95), recall after 10% and 20% of the records, and seconds taken.
3. **The stopping test, which matters most:** for each run, did it pass, what recall was really reached, and how much work was saved? Over all runs where it passed, the share that reached the 95% target must fit the 95% confidence it claims. If it does not, that is a bug: say so first in the report.
4. **Compare fairly.** ASReview's published figures for the same set (median WSS@95 70.6%, 69.1% found at 10%) come from a vendor's own run, not a peer-reviewed one. Say so, and list what differs (starting records, seeds, batch size).
5. **Improve only if the baseline is clearly behind** (median WSS@95 more than 5 points lower). Then try one change: a linear SVM on the same features, written here, with no dependency. Choose on the 80% split and report on the 20% split. Keep it only if it wins there and stays fast enough to retrain while a person waits (under 1 second for 5,000 records).

Run the long part in the background and make it restartable: write one result file per review.

## Done when
- `benchmarks/research/screening/README.md` has the table, the setup and one command to repeat it;
- `docs/tools/screening.md` states the measured numbers and the weakest reviews, not only the median;
- `pnpm test` and `pnpm typecheck` pass without the data present.

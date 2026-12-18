# T07: Competitors side by side on their free tiers

**Suggested tool:** Antigravity's browser agent, or ChatGPT agent mode. Fallback: Gemini.
**Owns:** `docs/competitors/` only. If your tool can use git, work on `task/T07` in a worktree; if not, write the files in the main folder and the coordinator commits them.

## Why
"Better than all of them" must be measured. This task records what each competitor does on the same ten tasks, so we know the bar for every tool we build (plan: `docs/PLATFORM-PLAN.md`, sections 4 and 7).

## Rules
- Free tiers only. **The owner signs in**; you never create accounts, enter passwords, accept paid trials or pay. If a tool needs a sign-in that is not there, skip it and say so.
- Paraphrase what tools answer; quote at most one short phrase per tool. Screenshots may be described, not saved.
- Record the date of every run; these products change monthly.

## Tools
Elicit, Consensus, SciSpace, NotebookLM, ResearchRabbit, Connected Papers, Scite (whatever is visible without paying), Semantic Scholar, Undermind or Perplexity academic mode if free, and Rayyan or ASReview (screening).

## The ten tasks (use exactly these, so we can run them on our tool later)
1. Find papers: "effect of spaced repetition on long-term vocabulary retention in adult language learners".
2. Find papers: "graph neural networks for drug-target interaction prediction".
3. Yes/no question: "Does intermittent fasting reduce HbA1c in adults with type 2 diabetes?"
4. Yes/no question: "Does remote work increase employee burnout?"
5. Extract from 5 open-access RCTs found in task 3: design, n, intervention, comparison, outcome, effect size with CI, limitations.
6. Chat over 3 open-access PDFs (pick from task 2): "What datasets were used and which method performed best?" Check whether every answer sentence points to a passage.
7. Citation map from the seed paper "Attention Is All You Need" (arXiv:1706.03762): what appears, how it is organised.
8. Citation stance: for one well-known paper (e.g. the 2010 "power posing" paper by Carney, Cuddy and Yap), what supporting vs contrasting citations are shown.
9. Screening: 50 records from task 1 with criteria "adults; randomised or quasi-experimental; retention measured after at least one week". Note what the tool automates.
10. Writing help: paste one weak Results paragraph (write it yourself, no real data) and see what the tool does.

## Write
- `docs/competitors/README.md`: one table, tools × tasks, each cell 0-3 (0 cannot, 1 poor, 2 good, 3 excellent) with a one-line reason; a "what they all fail at" list; date run.
- `docs/competitors/<tool>.md`: per tool, per task: what it did, what was grounded or not (quote + page? real DOI?), limits of the free tier, anything we should copy, anything we should avoid.
- Check 5 citations from each tool's answers against Crossref or the publisher page and record how many are real and say what the tool says they say.

## Done when
All tools that can be reached are covered for all ten tasks; report in `tasks/reports/T07.md`.

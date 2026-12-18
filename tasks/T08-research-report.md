# T08: Research report for the next tools

**Suggested tool:** ChatGPT Pro deep research. Fallback: Gemini deep research. The owner pastes the prompt below and saves the answer as `reports/T08 research for evidence tools.md` in the main folder (untracked).

## Prompt to paste

> I am building an open-source, local-first research toolbox (TypeScript, Node 24, no Python). Each feature is its own tool: library, ask-your-library, extraction matrix, evidence answer (Consensus-like), screening (Rayyan/ASReview-like), citation map, citation stance (Scite-like), gap finder, statistics with meta-analysis, bibliometrics, and a systematic review workflow. Every output must quote its source passage or be dropped. Research the following and give sources (links, dates) for every point. Prefer primary sources: API docs, the papers that introduced a method, official guidance.
>
> 1. **Evaluation datasets** with licences and download locations: the SYNERGY screening dataset; CLEF eHealth TAR; any public gold sets for data extraction from RCTs (e.g. EBM-NLP, PICO corpora, the Elicit/other published extraction evaluations); question sets with Cochrane verdicts usable to test evidence answers; citation-intent datasets (SciCite, ACL-ARC) and citation-stance datasets. For each: size, fields, licence, what metric people report and the best published numbers.
> 2. **Screening algorithms:** how ASReview orders records (feature extractors, classifiers, query strategies), published work-saved-over-sampling (WSS@95) and recall results, stopping rules (e.g. SAFE, knee method, buscar), and LLM-based screening results (zero-shot and few-shot, recall and specificity). What is safe enough for a real systematic review.
> 3. **Meta-analysis methods** to implement without R: DerSimonian-Laird vs REML vs Paule-Mandel for τ², Hartung-Knapp adjustment, I² and prediction intervals, converting reported statistics to effect sizes (means/SDs, t, F, odds ratios, medians/IQR estimation methods like Wan et al. and Luo et al.), Egger's test and funnel plots. Give formulas and a reference implementation to test against (e.g. R metafor outputs on a published example).
> 4. **Risk-of-bias tools:** RoB 2, ROBINS-I (and ROBINS-E), Newcastle-Ottawa, QUADAS-2, CASP: domains, signalling questions, algorithm for the overall judgement, licence terms for reproducing the questions in software.
> 5. **APIs and terms:** Semantic Scholar (rate limits with and without key, citation contexts and intents fields, terms for caching), OpenAlex (current free allowance and key rules), PubMed E-utilities, Europe PMC (full-text XML coverage and licence filter), Unpaywall (email requirement, limits), Crossref (polite pool), CORE, arXiv (bulk and HTML terms), Zotero local API (port 23119) and Zotero web API. What may be stored locally and shown to users.
> 6. **What researchers complain about** in Elicit, Consensus, SciSpace, NotebookLM, Scite, ResearchRabbit and Covidence (reviews, forums, published evaluations of their accuracy), so we know what to beat.
>
> Finish with a ranked list: for each tool above, the three most important design decisions the evidence supports.

## Done when
The report is saved in `reports/` and the owner tells the coordinator.

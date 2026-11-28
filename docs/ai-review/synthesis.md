# Merged AI feedback (15 responses)

*2026-11-28. Source: `responses/responses.docx`. The responses aren't labelled by AI, so they're numbered R1–R15 in the order they appear. R10 and R12 mention attached files (a full critique and an appendix) that weren't in the docx. Statistics quoted from the AIs are marked "reported"; I checked only the ones marked "verified."*

---

## 0. Owner's direction (added after the review)

> A researcher's job is thinking, implementing, and planning, not spending huge amounts of time writing. A tool that already knows how to write a research paper, with its structure and conventions, is a good thing. AI writing should be accepted, and the plan shouldn't preach about it.

**What this changes:** the product's job is now **"you do the research, the tool writes the paper."** The earlier draft was more cautious ("the author writes, the tool helps"). That's dropped.

**Why this still fits the feedback:** almost every reviewer said the core should be a **claim ledger**: the researcher's claims, results, evidence, and plan in a structured form. That ledger is the researcher's thinking. The tool turns it into a full, properly structured paper. The researcher owns the ideas and the tool owns the prose.

**The rules that actually matter are practical, not moral:**
- Most journals now allow AI writing. Reported: a 2026 PNAS study found 96.8% of journals allow AI for writing/editing (R9). *Science* has allowed it with disclosure since Nov 2023 (verified).
- What actually gets papers rejected or retracted:
  - fabricated citations or numbers;
  - claims stronger than the evidence;
  - generic prose that reviewers notice;
  - skipping a disclosure statement the journal requires.

  The tool should make all four non-issues automatically, with **disclosure as a one-click auto-generated statement**, not a lecture.
- Chasing detector scores is still a bad strategy. The reason is technical, not ethical: detectors are statistical and keep improving. Good, specific, well-supported writing is what passes review.

---

## 1. The 8 biggest changes, in short

1. **Fix factual errors in our plan.** See §4. The *Science* example was wrong, and the competitor table was too generous to us.
2. **The core object is a claim ledger, not a linter.** The paper's claims are linked to results, figures, and citations, and the prose is generated from that. (~14/15 responses)
3. **Tracing every sentence to an input is too strict.** Trace *claims* instead, typed by what kind of statement they are: framing (the tool can write it freely), observation (must match the data), interpretation (must follow from the analysis). (~11/15)
4. **The first win is a deterministic pre-submission check.** It catches numbers that disagree between the abstract and tables, terms and acronyms that drift, broken refs, retracted citations, and anonymisation leaks. No AI needed, works offline, and gives zero-debate value. (~12/15)
5. **Reviewer pre-mortem plus a response-to-reviewers workbench belong in the writing module now**, not "later." They're the most-wanted features. (~14/15)
6. **The linter is reframed** from "AI tells" to "things reviewers notice." It compares against the author's own past writing and the field, judges by density not single words, knows which section it's in, and puts precision first. Every flag comes with a before/after. No detector-style score.
7. **Voice comes from the author's own example passages,** not statistics. Use a readable style card, learn from accept/reject decisions, and run a blind "which one is yours?" test. No % match score and no fine-tuning.
8. **Cut scope.** Mobile is cut (15/15). Templates go down to 2–3. Pick one format (LaTeX *or* Word) first. Start with 2–3 providers. No editor of our own: output goes into the tools researchers already use.

---

## 2. Where they agree

| Idea | Support | Notes |
|---|---|---|
| Claim ledger / evidence graph as the spine | ~14/15 | Should *emerge* from the researcher's notes and results, not be a form they fill in first (R6). |
| Manuscript-wide consistency checks (numbers, N, acronyms, terms, notation, figure refs) | ~12/15 | Mostly deterministic, so it works with weak local models. |
| Response-to-reviewers: split reviews into points, map each to a change, check "we added X" really happened | ~14/15 | Gives a second usage occasion, which helps retention (R8). |
| Reviewer pre-mortem tied to the paper's actual sentences | ~11/15 | Never predict acceptance odds (R7, R9, R12). |
| Citations: show the quoted source passage. Honest labels (supported / partial / conflict / inconclusive). Mark "abstract only" checks. | ~14/15 | Existence checks are already a commodity: GPTZero found hallucinated citations in 50 of 300 ICLR 2026 submissions (R3, reported). |
| Linter: precision first, section-aware, field-aware, density-based, rules can be disabled | 15/15 | One week of false alarms and users uninstall it. |
| Don't flag: passive voice in Methods, single hedges, repeated technical terms, "significant" next to a p-value, "robust regression," "energy landscape," "pivotal trial" | 15/15 | Never label non-native English patterns as AI. |
| Build the word list from data (excess-vocabulary method, Kobak et al. 2024/25) rather than by hand | R3, R6, R9, R12 | Word lists go stale. Structural patterns change more slowly, so weight them higher. |
| Voice = the author's own same-section passages as examples, plus a style card | ~12/15 | Ask which sections the author personally wrote, because co-authors and supervisors contaminate the profile (~8/15). Don't use emails (R1, R3, R7, R13). |
| Deterministic checks first, the model only on flagged spots | ~8/15 | Faster, free, reproducible, and works offline. |
| Structured output with schema validation and retry, plus a check of what the configured model can do | ~7/15 | Local models break JSON. Tell users honestly which tasks need a stronger model. |
| An eval harness is the real engineering moat | ~7/15 | Seeded-error papers, with precision/recall per check per model. R12 suggests a ship gate of ≥0.9 precision for high-severity flags. |
| Meet users where they write: Overleaf/git, VS Code, Word tracked changes, GitHub Action | ~7/15 | "Researchers won't switch editors" is the #1 adoption risk. |
| Double-blind anonymisation scan | ~8/15 | Cheap and deterministic. |

---

## 3. Where they disagree, and my recommendation

| Question | Positions | Recommendation |
|---|---|---|
| **MCP server first?** | Yes (R2, R4, R5, R6, R13). Later or timeboxed (R7, R10, R15). Fine, but MCP users aren't the target researchers (R3, R8, R11, R12, R14). | CLI first. MCP as a thin adapter, timeboxed to about a week. |
| **What UI?** | Own editor (plan). Sidecar watching the folder/git (R3, R12). VS Code extension (R2, R9, R15). Local web page (R14). Word/LaTeX output files (R9). Minimal review surface early (R7). | No editor of our own. Phase 0 is a local HTML report. Then output files into their tools: latexdiff, Word tracked changes. Choose VS Code or Word once the field is picked. |
| **Tauri vs Electron** | Tauri (R4, R5, R6: memory matters with local models). Electron if nobody knows Rust, or WebKitGTK problems (R1, R3, R6). | Don't decide yet. It doesn't matter until a desktop app is needed. |
| **TypeScript only?** | Keep TS (most). Add a Python sidecar for PDFs (GROBID), NLP, stylometry (R4, R9, R10, R12, R14). | TS core. Optional Python sidecar later, not in Phase 0. |
| **Own rule engine vs reuse** | R12: reuse Vale, proselint, textlint, `slopless`, ChkTeX. | Reuse for generic style. Build our own only for the research-specific checks (consistency, claims, citations), where nobody else is. |
| **Writing-process log** | Make it the centerpiece (R15). Postpone; it isn't proof and can be used *against* the author (most, especially R12). | Keep a private AI-action log whose only job is auto-writing the disclosure statement. Don't market it as "proof of authorship." |
| **LLM meaning-preservation check** | Deterministic first (most). Drop it, since the human sees the diff (R15). Make it adversarial (R6). | Deterministic checks on numbers, units, negations, citation keys, and hedge strength. Highlight changes in certainty or causality ("associated with" → "reduced"). Call the LLM only on risky edits. |
| **The "wow" feature** | Reviewer simulation (R4, R5, R8, R9, R11, R13, R15). Evidence/defensibility map (R6, R7, R12). Pre-submission integrity report (R3). "I re-ran the analysis, which sentences are now wrong?" (R1, R2). Methods/Results drafted from tables with every number verified (R14). | **R14 fits the new direction best:** paste results and notes, get a Methods and Results draft where every number links to its source. Then add the integrity check and the reviewer pre-mortem. |

### Ideas I'd drop
- **"Perfect polish is a tell, so add imperfection"** (R15). Making text worse on purpose to dodge detectors is a losing game, and it hurts quality.
- **Showing an acceptance probability or an "R&R risk" number** (R11). It can't be calibrated, and technical users will distrust it.
- **Running our drafts through public detectors and publishing the scores** (R13). It turns detectors into the target. If it's ever done, it should be a one-off transparency note, not a metric.

---

## 4. Corrections to our plan (must fix)

1. **The *Science* policy was wrong.** *Science* reversed its ChatGPT ban in Nov 2023 and allows AI use with disclosure (verified: [THE](https://www.timeshighereducation.com/node/729880)). Reviewers also reported that a Jan 2026 Thorp editorial exempts clarity editing from disclosure. I couldn't verify that yet. *Nature* says "AI assisted copy editing" needn't be declared (verified via [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC12425484)). Four reviewers repeated my error, which shows how fast a wrong policy spreads. **Every policy entry needs a source URL, the quoted clause, an `observed_on` date, and a `review_by` date.**
2. **Disclosure is rare in practice.** A 2026 study of 164,579 papers found only 76 (~0.1%) disclosed AI writing tools. AI use was the same with or without a journal policy (verified: [arXiv 2512.06705](https://arxiv.org/pdf/2512.06705v2)).
3. **"Fix the writing and the AI problem goes away" overpromises.** Detectors are statistical, not word lists (R3, R9). Drop that claim and lead with what the tool does.
4. **The competitor table was too generous to us.** Paperpal already flags retracted references. Overleaf has AI Assist (Writefull). R12 reports several more existing tools:
   - **Style and AI-phrase linters:** Vale "Journals" style, `slopless` (50+ AI-phrase rules).
   - **Manuscript checkers:** Paperpal Preflight (30+ checks), CheckMyManuscript, Manusights (claim–evidence + desk-reject score).
   - **Agent tooling:** `mcp-server-overleaf`.
   - **Rebuttal tools:** at least seven.

   Remove "nobody combines this." **The real moat (R12): the researcher's own material (notes, results, past papers) used as ground truth across the whole paper lifecycle.**
5. **Why papers actually get rejected** (R12, reported, 898 rejection reports):
   - Desk rejects: novelty 51.8%, out of scope 17.4%.
   - After review: poor presentation/writing 45–51%, inadequate discussion 30%, weak rationale 28%, design flaws 26%.

   That supports the ledger + reviewer pre-mortem direction.
6. **Fairness trap** (R12, reported). Naively AI-polished human text gets *more* flaggable, and non-native authors are hit hardest. So the writing should follow the author's own style, not a generic "standard academic English."

---

## 5. Revised plan (for your approval)

**Pitch: "You do the research. It writes the paper, with real numbers, real citations, and proper structure."**

### Phase 0: Engine + `urt check` (deterministic, offline, no model needed)
- LaTeX/Markdown-safe text extraction, plus a golden test corpus. Build this first, because it's the biggest source of false alarms.
- Consistency checks:
  - numbers between abstract, text, and tables;
  - N counts;
  - acronyms;
  - term and notation drift;
  - undefined `\ref` / `\cite`;
  - figures that are never discussed.
- Reference checks: the DOI matches the title, retractions (Crossref / Retraction Watch), arXiv → published-version upgrade.
- Anonymisation scan.
- Writing flags: density-based, section-aware, with a before/after for each. Stable rule IDs (URT001…) with rules stored as data.
- Output: terminal, `--json`, and a local HTML report.

### Phase 1: The writer
- **Research intake:** notes, results tables and stats output, figure captions, a `.bib` file or Zotero library. These become a **claim ledger** the researcher reviews.
- **Drafting:** full sections in the right structure for the paper type (IMRaD plus 1–2 venue formats). Every number links to its source cell. Citations come only from the researcher's library. `[citation needed]` where evidence is missing.
- **Specificity coach:** turns vague claims into questions ("by how much, against which baseline?") and fills in numbers from the researcher's results when they're there.
- **Voice:** retrieves the author's own passages and uses an editable style card. Learns from accepts/rejects. Blind "which is yours?" test.
- **Models:**
  - Supported: Anthropic + OpenAI-compatible (covers Ollama, LM Studio, OpenRouter, Gemini).
  - Reliability: structured output with schema validation and retry.
  - Honesty: a capability probe that says which tasks the configured model can and can't do well.
- **Disclosure:** auto-generated from the action log, matched to the venue's policy (sourced and dated).

### Phase 2: Review loop
- Reviewer pre-mortem from the ledger: located objections, ranked by severity, each with a fix.
- Response-to-reviewers workbench: map each comment → change → reply. Flag unaddressed comments and promises that weren't kept.
- Output into their tools (latexdiff / Word tracked changes, plus a VS Code extension or GitHub Action). MCP as a thin adapter.

### Later
- A desktop app only if users ask for one.
- Literature search and related-work synthesis.
- First-language drafting → English (R3, R14, R15).
- A check for text recycled from the author's own earlier papers (R13, R14, R15).
- No mobile for writing.

**Engineering rules from day one:** an eval harness (seeded-error papers, precision/recall per check per model), golden-file tests, prompts versioned *with* tests, no silent cloud fallback, and a visible record of which provider saw which text.

---

## 6. Decisions only you can make

| Decision | What the AIs suggest |
|---|---|
| **First users** | Non-native English authors (R12). First authors in empirical CS/engineering labs (R1, R7). A combined option: non-native early-career researchers in CS/engineering who write in LaTeX. |
| **First field** | CS/ML (R1, R9, R12, R15): LaTeX, open-access arXiv full text, and public OpenReview reviews to test against. Biomed second. |
| **First format** | LaTeX if CS; Word if biomed or social science. Don't do both at first. |
| **Licence** | Open-core (R3, R8, R12): free local core, open rules. |
| **Money** | Free local core. Paid hosted tier for the expensive checks. Institutional licences. Watch out: papers are written in bursts 1–3 times a year, so monthly subscriptions bleed users (R11). Consider per-paper or institutional pricing. |

---

## 7. Combined writing-habits list (seed for the linter)

Merged from all 15 "your own tells" answers. **Rule for the linter: flag patterns by density and in combination with missing specifics (vague word + no number + no citation), never a single word on its own.**

**Structural (highest signal):**
- paragraphs that always run topic sentence → three supports → a closing restatement;
- paragraph-final summaries that add nothing ("Taken together, these findings highlight…");
- sentence lengths clustered tightly in a 12–25-word band;
- the same hedge strength on every claim;
- reflexive lists of three;
- "not only X but also Y" / "X isn't just Y — it's Z";
- trailing ", thereby/highlighting…" clauses;
- "However," as the second sentence of most paragraphs;
- Moreover/Furthermore chains;
- intro skeleton plus contribution bullets that echo the abstract's adjectives;
- a conclusion that restates the intro;
- related work written as a list ("Smith et al. (2023) proposed…");
- uncited "studies have shown…";
- citations used as a substitute for evidence;
- section openers that are labels rather than claims;
- concrete observations turned into abstractions ("2 of 6 sensors drifted after 40 min" → "some devices exhibited temporal instability", R1, the most damaging one);
- only describing the path that worked, never the failures;
- over-signposting ("In this section, we…" everywhere).

**Phrases (density):**
- "it is worth noting / important to note that"
- "plays a crucial/vital/pivotal role"
- "sheds light on"
- "paves the way"
- "opens new avenues"
- "a testament to"
- "underscores the importance of"
- "bridges the gap"
- "in today's rapidly evolving…"
- "has garnered significant attention"
- "a growing body of"
- "remains underexplored"
- "at the intersection of"
- "in the realm of"
- "presents both opportunities and challenges"
- "Despite significant advances in X, Y remains…"
- "may potentially / could possibly"
- "significantly improves" with no statistic
- "a wide range of / various / numerous" instead of a count

**Vocabulary (density only, compared with the field and the author; verbs weighted higher per Kobak):**
- verbs: delve, underscore, showcase, leverage, harness, foster, bolster, garner, elucidate, navigate;
- adjectives: pivotal, crucial, intricate, multifaceted, nuanced, comprehensive, seamless, holistic, transformative, groundbreaking;
- nouns: realm, tapestry, landscape (metaphorical), interplay, paradigm, myriad, plethora, cornerstone;
- adverbs: notably, importantly, crucially, ultimately.

**Never flag (false alarms):**
- passive voice in Methods;
- a single hedge;
- repeated technical terms (flag the *opposite*: synonym drift);
- "significant" next to a test;
- technical senses of words: robust regression, energy/loss/fitness landscape, pivotal trial, critical threshold, "comprehensive survey";
- "novel" used once;
- "we";
- "In this paper, we propose" and "The remainder of this paper is organized as follows";
- real triples (precision, recall, F1);
- em-dashes, unless far above the author's own rate;
- "Note that" in math;
- simple English and non-native grammar patterns.

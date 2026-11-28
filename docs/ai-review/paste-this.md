# Request: ideas to make this research tool better

I'm building a research tool for academics. Its first module is a **paper-writing assistant**. Its goal is to help researchers write papers that sound like *them* (not generic AI), keep proper academic structure, and hold up in peer review. Our current plan (v0.1) is below.

I'm looking for **your ideas to make it better**, not an assessment of how good it is. Be direct and skip the praise. Disagree wherever you think we're wrong.

Please answer in this structure:

1. **Top 5 ideas to make this better**, ranked by impact on researchers. For each one: what it is, why it matters, and effort (S/M/L).
2. **Missing features**: things researchers would love that the plan doesn't include. Cover the whole workflow: before writing, while writing, before submission, and after reviews come back.
3. **Cut or postpone**: what in the MVP is not worth building first, and why.
4. **Biggest risks**: why this could fail (users, tech, ethics, competition), and how to reduce each risk.
5. **Writing quality**: which "AI tells" in academic writing matter most? Which flags would be false alarms in normal scientific prose? Give concrete examples.
6. **Voice matching**: what's the most practical way to capture an author's style from only 2–5 of their documents?
7. **Tech choices**: would you change anything (TypeScript core, CLI + MCP server first, Tauri 2 app later, BYOK + Ollama/local models)? Why?
8. **The "wow" feature**: the one feature that would make a researcher tell their lab mates about this tool.
9. **Your own tells**: be honest. Which words, phrases, and structural patterns does *your* model overuse in academic writing? List as many as you can. We'll use them to build the linter.

Constraints to respect:
- The author stays in control of the content. The tool helps them write; it doesn't write the paper for them.
- No "undetectable" or "bypass the AI detector" features. We fix the writing itself and support honest AI-use disclosure.
- It must work with users' own API keys and with local models.

---

## Our current plan


## 1. The idea

A research companion that eventually covers the whole research loop: finding literature, reading, analysing, writing, and submitting. It ships first as an agent/skill and later as apps for Windows, macOS, Android, and iOS. Users bring their own API keys or run local models.

**We start with writing**, because that's where a lot of good research currently gets hurt.

---

## 2. The real problem (it's bigger than "AI detectors")

Papers get rejected over "AI writing" for three separate reasons, and a good tool has to handle all three:

| Reason | What actually happens | What fixes it |
|---|---|---|
| **Policy violation** | Most publishers now require AI-use disclosure. Hiding it can mean desk rejection, withdrawal, or retraction. Some venues (e.g. *Science*) ban AI-generated text and even AI-assisted editing. | Venue-aware policy checks + an auto-generated, honest disclosure statement. |
| **Detector flags** | Editors run detectors. Good ones (Pangram, GPTZero) catch plain AI text almost every time. Commercial "humanizers" like StealthGPT mostly fail against Pangram. COPE advises editors not to reject on suspicion alone. | Text that really is the author's (their claims, data, and voice), plus a provenance log that can prove it. |
| **The writing is just bad** | Generic topic sentences, padded hedging, "delve / pivotal / underscore," uniform rhythm, vague claims with no numbers, and invented or misused citations. Reviewers notice this without any detector. | Specificity, verified citations, real argument structure. This is where the biggest opportunity is. |

Key insight: **the "AI tells" detectors and reviewers react to are the same things that make writing weak.** If we fix the writing and keep the author in charge of the content, the "sounds like AI" problem mostly goes away as a side effect, without an arms race.

There's also a real fairness problem. Detectors have been shown to flag non-native English writers more often (Liang et al., 2023, *Patterns*). Those are the people who most need language help, and they're the ones most hurt by blind detection.

---

## 3. Positioning decision (recommended)

**Option A: "Humanizer."** Paste AI text, get "undetectable" text.
- An arms race we'd lose (detectors keep improving, and humanizers already fail against the best one).
- Pushes users toward undisclosed use, which is the thing that actually gets papers retracted.
- Crowded, low-trust market (Undetectable.ai, StealthGPT, WriteHuman, HIX Bypass…).
- Reputational risk: universities and publishers treat these tools as cheating aids.

**Option B: "The author's writing partner."** Recommended.
- The researcher supplies the thinking (claims, results, notes). The tool helps structure, draft, and polish it **in their own voice**.
- Every change is a visible, accept/reject suggestion, never a silent rewrite.
- It actively removes AI tells, checks citations, and asks for specifics.
- It produces a disclosure statement and an optional provenance log.
- Pitch: *"Write papers that sound like you, hold up in review, and are honest about AI use."*

We don't optimise against detector scores, and we don't market "undetectable." We do show the user the weak/generic passages a reviewer would notice.

---

## 4. What already exists (what to learn and where the gap is)

| Category | Examples | Learn from | Gap |
|---|---|---|---|
| Academic language editors | Paperpal, Writefull (inside Overleaf), Trinka | Grammar trained on published papers, journal-style checks, submission-readiness checks | Polish only. No help with argument, structure, or voice. Cloud-only, no BYOK. |
| AI drafting workspaces | Jenni AI, SciSpace, Yomu | Autocomplete-style drafting, citations in context | Encourage AI-first prose, which is exactly what gets flagged. Weak citation verification. |
| General editors | Grammarly (incl. Authorship), QuillBot, Wordtune | **Grammarly Authorship**: records the writing process to prove human authorship | Not research-aware, no structure templates. |
| Humanizers | Undetectable.ai, StealthGPT, WriteHuman | (A warning: what not to build) | Evasion-focused, already failing. |
| Research agents (open source) | Stanford STORM, PaperQA2, GPT Researcher, open_deep_research, Sakana AI Scientist | Multi-step research pipelines, grounded citations | Not author-voice writing tools. Good building blocks for later modules. |
| Detectors | Pangram, GPTZero, Turnitin, Originality.ai, Copyleaks | Their research papers list the statistical "tells" | n/a |

**Our gap:** nobody combines (1) author-voice drafting from the researcher's own material, (2) an AI-tell + specificity linter, (3) citation verification, (4) disclosure/provenance, and (5) BYOK + local models in one local-first app.

---

## 5. Writing module: MVP features

### 5.1 Voice profile ("write like me")
- The user uploads 2–5 of their own past papers, theses, or emails.
- We extract a style profile: sentence-length spread, how they hedge, preferred terms, spelling variant (US/UK), use of "we," transitions they use and avoid, paragraph length.
- All drafting and editing is conditioned on this profile. It's stored locally as editable JSON, so the user can see and change it.

### 5.2 Structure scaffolding
- Templates: IMRaD, thesis chapters, review articles, short papers, plus venue-specific ones (IEEE, ACM, Elsevier, Springer, NeurIPS/ICML/ACL).
- Per-section checklists (e.g. "Introduction states the gap, the contribution, and the paper outline"; "Methods has enough detail to reproduce").
- An outline-first flow: thesis, then section claims, then paragraph claims, then prose.

### 5.3 Draft from the author's material, not from nothing
- Input: bullet notes, results tables, figure captions, lab notebook snippets, a voice memo transcript.
- Output: a section draft where **every sentence traces back to an input claim**. Sentences with no source get highlighted so they can't quietly slip in.

### 5.4 "AI-tell" & weak-writing linter (deterministic + LLM)
Each flag explains *why* it weakens the writing, not just that it "looks AI."
- **Overused vocabulary:** delve, pivotal, crucial, underscore, showcase, tapestry, realm, landscape, multifaceted, "it is worth noting," "plays a vital role," "in today's rapidly evolving…"
- **Rhythm:** sentence lengths too uniform; every paragraph built the same way.
- **Patterns:** reflexive lists of three, stacked hedges ("may potentially suggest"), em-dash overuse, closing summaries that repeat the paragraph, "not only X but also Y" tics.
- **Vagueness:** claims with no number, citation, or example ("significantly improves" → *by how much, vs. what?*).
- **Generic openers:** topic sentences that would fit any paper in the field.
- Runs fully offline for the rule-based part, so it's fast and free.

### 5.5 Revise, don't rewrite
- Suggestions show up as tracked changes the author accepts or rejects one by one.
- A meaning-preservation check confirms each edit doesn't change claims, numbers, or hedging strength.
- An "explain this edit" option, so users learn and their own writing gets better over time.

### 5.6 Citation integrity
- Every reference is checked against Crossref / OpenAlex / Semantic Scholar / arXiv. Non-existent, mismatched, or retracted references get flagged.
- A claim-support check: "does the cited paper actually say this?" (pulls the abstract or open-access text).
- Never invents a reference. If a claim needs a source, it says *[citation needed]*.

### 5.7 Disclosure & provenance
- Logs which AI actions were used (grammar, restructuring, drafting from notes) per section.
- Generates a disclosure statement matched to the target publisher's policy.
- Warns when the target venue forbids a feature (e.g. *Science* bans AI-assisted editing).
- An optional writing-process log, similar to Grammarly Authorship, that the author can export as evidence of authorship.

### 5.8 Formats
- Markdown, LaTeX (keeps `\cite`, `\ref`, math, and macros intact), and .docx import/export. Overleaf sync later.

---

## 6. Model layer: BYOK + local

- **Providers:** OpenAI, Anthropic, Google, Mistral, OpenRouter, plus any **OpenAI-compatible endpoint**, which covers Ollama, LM Studio, llama.cpp server, and vLLM for local models.
- **Keys stay on the device** (OS keychain). There's no server of ours in the loop by default, so unpublished research never leaves the machine except to the provider the user chose.
- **Task routing:** cheap or local models for linting and style extraction, stronger models for drafting and claim-support checks. The user can override per task.
- **Prompts as versioned files** in the repo, so they can be tested, compared, and improved.

---

## 7. Architecture (proposal)

```
packages/
  core/          ← all the logic: prompts, linter rules, pipelines, provider adapters, citation checks
  cli/           ← "urt lint paper.tex", "urt draft --section methods notes.md"
  mcp-server/    ← exposes core as tools for Claude, ChatGPT, Cursor, and other agents
apps/
  desktop/       ← Tauri 2 app (Windows/macOS/Linux; Tauri 2 also targets Android/iOS)
  web/           ← optional later
```

- **TypeScript everywhere**, so the same `core` runs in the CLI, the MCP server, and the app UI.
- **Agent/skill first:** a CLI + MCP server is the fastest way to test whether the engine is any good before we build a UI.
- **Tauri 2** for the app: small binaries, local-first, native keychain, can call local Ollama, and one codebase for desktop + mobile.
- Storage: local files + SQLite. Sync is optional and comes later.

---

## 8. Roadmap

| Phase | Deliverable | Done when |
|---|---|---|
| **0: Engine** | `core` + CLI: AI-tell linter, voice profile extraction, provider layer (BYOK + Ollama) | Linting a real paper gives flags a human editor agrees with |
| **1: Writing pipeline** | Outline → section drafting from notes, revise-with-diffs, citation verifier, disclosure generator | One full paper section produced end-to-end from notes |
| **2: Agent surface** | MCP server + a Claude Code skill | Usable from Claude/other agents on a real paper |
| **3: App** | Tauri desktop editor with tracked changes and side-panel flags | Non-technical researcher can use it |
| **4: More research modules** | See below | n/a |

### Later modules (the "ultimate" part)
Literature search & mapping · PDF reading/summaries with grounded quotes · deep research reports · related-work drafting from a reading list · data/statistics helper · figure checking · **reviewer simulation** (predict likely reviewer objections) · response-to-reviewers drafting · venue/journal matcher · grant proposal writing.

---

## 9. Open questions

**For the owner:**
1. Primary users first: students (theses), early-career researchers, or non-native English authors? (Affects tone, pricing, templates.)
2. Which fields first? (CS/engineering, biomed, and social science each have different conventions.)
3. Open source, closed, or open-core?
4. First surface: CLI/agent skill (fastest) or go straight to a desktop editor?
5. Monetisation, if any: free BYOK app + paid hosted models? One-time licence?

**For reviewers (other AIs/humans), please critique:**
1. Is Option B (author's writing partner) the right positioning vs. a humanizer? What would make researchers pick it over Paperpal/Jenni?
2. Which AI-tell signals matter most in academic prose, and which flags would be false alarms in normal scientific writing?
3. Is "every sentence traces to an input claim" practical, or too restrictive for introductions and discussions?
4. Best approach to a voice profile with only 2–5 sample documents?
5. Tauri 2 vs. Electron vs. React Native vs. Flutter for desktop + mobile with local-model support?
6. What's missing from the MVP that would make it a must-have?

---

## Sources (Nov 2026 survey)
- Academic writing tool comparisons: [eesel.ai](https://www.eesel.ai/en/blog/best-ai-tools-for-academic-writing), [Paperguide: Jenni vs Paperpal](https://paperguide.ai/blog/jenni-vs-paperpal/), [Scriptorium prior-art survey](https://seandavi.github.io/scriptorium/concepts/knowledge/prior-art/ai-writing-tools-survey/)
- Publisher policies: [JAMA on "AI slop" submissions](https://www.ama-assn.org/practice-management/digital-health/jama-takes-action-combat-ai-slop-submissions), [Enago: publisher AI disclosure rules](https://www.enago.com/responsible-ai-movement/resources/publisher-ai-policies-disclosure-rules-authors/), [CASRAI: GenAI disclosure 2026](https://casrai.org/news/genai-disclosure-scholarly-authorship-2026), [arXiv 2512.06705: journal AI policies vs. actual use](https://arxiv.org/pdf/2512.06705)
- Detectors & humanizers: [Chicago Booth Review: do AI detectors work?](https://www.chicagobooth.edu/review/2025/december/do-ai-detectors-work-well-enough-trust), [NBER w34223](https://www.nber.org/system/files/working_papers/w34223/w34223.pdf), [Epoch AI: detection challenges](https://epoch.ai/data-insights/ai-text-detection-challenges), [Springer 2026 detector comparison](https://link.springer.com/article/10.1007/s40979-026-00226-w)
- Non-native writer bias: Liang et al., "GPT detectors are biased against non-native English writers," *Patterns* (2023)

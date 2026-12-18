# T02: Finish figure study 2, ML part

**Suggested tool:** Antigravity (needs a browser that can view figures as pictures). Fallback: Claude Code Sonnet with the built-in browser.
**Works in:** the main folder. `research_notes/` is untracked; use no git commands.
**Owns:** `research_notes/diagram-study-2/ml/` only.

## Why
The diagram tool learns from real papers through an example library of diagram specs. The planner retrieves 2-3 similar specs as few-shot examples. This part covers ML, NLP, vision, robotics and systems. It stopped at 44 figures and 34 specs; the target is about 110 figures.

## Read first
- `research_notes/diagram-study/STYLE-GUIDE.md` and `research_notes/diagram-study/spec-examples/`
- `research_notes/diagram-study-2/ml/figures.jsonl`, `index.json`, two specs in `specs/`
- `packages/core/src/diagram-model.ts` (the zod schema) and `docs/DIAGRAMS.md`

## Do
1. Pick papers not already in `research_notes/diagram-study/figures.jsonl` or `research_notes/diagram-study-2/*/figures.jsonl`. Spread them: NLP/LLMs, vision, multimodal, RL/robotics, graph learning, systems/databases, speech, recommendation, efficient ML. Use open pages only: arXiv HTML (`https://arxiv.org/html/<id>`), ACL Anthology, CVF open access, PMLR, OpenReview.
2. Per paper: view the main method or pipeline figure **as a picture** (zoom in), read its caption as text. Save no images, download nothing, paraphrase captions.
3. Add one line to `figures.jsonl` per figure, same fields as the existing lines, with `"inspected": true`.
4. For each diagram, write `specs/<nn>-<slug>.json` (continue the numbering) that re-describes its structure in our schema, with the source link in `note`. Add it to `index.json` (level, tags, counts, source).
5. Validate: `node research_notes/diagram-study-2/ml/check.ts` must print `ok` for every spec. Fix errors; keep warnings in mind.
6. Write `research_notes/diagram-study-2/ml/FINDINGS.md`:
   - pattern frequencies (layout, direction, node kinds, panels, arrow kinds, icons, colour use);
   - **the top 10 things our tool still cannot draw**, each with 2-3 example figure ids;
   - defaults of ours that real figures contradict (sizes, spacing, label length, colours).

## Done when
- about 110 figures in `figures.jsonl`, every one inspected as a picture;
- every diagram figure has a spec that passes `check.ts`;
- `FINDINGS.md` is written.

Report in `tasks/reports/T02.md` (create it in the main folder; the coordinator commits it).

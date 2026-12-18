# T03: Finish figure study 2, science part, and verify CONSORT/PRISMA labels

**Suggested tool:** Antigravity on a second account (needs a browser that can view figures as pictures). Fallback: Claude Code Sonnet with the built-in browser.
**Works in:** the main folder. `research_notes/` is untracked; use no git commands.
**Owns:** `research_notes/diagram-study-2/sci/` only.

## Why
Same as T02, for biology, medicine, chemistry/physics/climate, HCI and social science. It stopped at 54 figures and 45 specs; the target is about 90. The tool also draws CONSORT and PRISMA flow charts (`packages/core/src/diagram-flow.ts`), and its CONSORT 2025 box labels are marked unverified.

## Read first
- `research_notes/diagram-study/STYLE-GUIDE.md`
- `research_notes/diagram-study-2/sci/figures.jsonl`, `index.json`, `build.ts`, `data/`, two specs in `specs/`
- `packages/core/src/diagram-model.ts`, `packages/core/src/diagram-flow.ts`, `docs/DIAGRAMS.md`

## Do
1. Same method as T02 (open pages only: PMC, PLOS, eLife, Nature Communications, BMJ open access, ACM open access; view each figure as a picture; save nothing; paraphrase captions). Skip papers already in any `figures.jsonl`. Cover study-flow charts, lab workflows, signalling pathways, sensor and instrument set-ups, climate model chains, HCI study procedures, survey designs.
2. Lines in `figures.jsonl`, specs in `specs/`, entries in `index.json`, validated with `node research_notes/diagram-study-2/sci/check.ts`.
3. **Labels:** from the primary sources, record the exact box labels of CONSORT 2025's own flow diagram (Figure 1 of the CONSORT 2025 statement) and the PRISMA 2020 flow diagram template (new reviews, databases and registers only; and with other sources). Write them to `CONSORT-2025-labels.md` and `PRISMA-2020-labels.md` with the source URL and date read, then list every difference from the labels in `diagram-flow.ts`. Do not edit `diagram-flow.ts`; the coordinator will.
4. Write `FINDINGS.md` as in T02.

## Done when
- about 90 figures, all inspected as pictures, all diagram specs pass `check.ts`;
- both label files with sources and the list of differences;
- `FINDINGS.md` written.

Report in `tasks/reports/T03.md` (main folder; the coordinator commits it).

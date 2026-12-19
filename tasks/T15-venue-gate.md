# T15: Venue profile and pre-submission gate (writing)

**Suggested tool:** Codex or Puku AI 2.8. Fallback: Claude Code Sonnet.
**Branch:** `task/T15` from `origin/dev` **after T06 is merged**, in its own worktree.
**Owns:**
- `packages/core/src/gate.ts` (new), `packages/core/test/gate.test.ts` (new);
- `packages/core/src/packs.ts` (only new optional fields on the venue schema);
- `packages/core/skills/venues/*.md` (new optional fields, and new venue files);
- the `gate` command in `packages/cli/src/main.ts`, one `/api/gate` route in `packages/cli/src/serve.ts`, and one "Before you submit" panel in the writing screen of `packages/cli/web/index.html`;
- `docs/CHECKS.md` (a gate section), `docs/tools/gate.md` (new).

**Does not touch** `check.ts` or `claims-lint.ts` (it calls them), `writer.ts`, or any other tool's files.

## Why
Paperpal and Writefull sell "submission readiness" checks. We already have most of the checks (`urt check`, the reference check, figure checks, T06's claim-strength lint), but they are scattered. A submission fails for simple reasons: over the word limit, a missing data-availability statement, author names left in a double-blind manuscript. One command should say "ready" or list exactly what blocks submission.

## Read first
- `packs.ts` (`VenueSchema`, `loadSkills`, `findVenue`) and `packages/core/skills/venues/*.md`: today they hold the venue's **AI-use declaration** rules.
- `check.ts` (`checkDraft`, `RULES`, `Flag`), `claims-lint.ts` (T06), `refcheck.ts`, `figure-checks.ts`, `project.ts` (`venue:` in `urt.yaml`), `docs/CHECKS.md`.
- `tasks/README.md` rule 4: **nothing invented**. Every venue rule needs the URL of the venue's own author guidelines and the date you read it.

## Do
1. **Venue profile**: add optional fields to the venue schema:
   - `wordLimit` (and what it counts: main text only, or including references), `abstractWordLimit`;
   - `requiredSections` and `requiredStatements` (data availability, code availability, conflicts of interest, funding, ethics approval, author contributions, AI use);
   - `review` (single-blind, double-blind or open), `referenceStyle`, `figureLimit`, `tableLimit`;
   - `guidelines` (URL) and `guidelinesChecked` (date).

   Every field is optional, so the current files stay valid. Fill these fields **only from the venue's own pages**, for the existing venue files where the publisher states them. If a publisher sets limits per journal, leave the field empty and add a note. Add profiles for up to six common venues that state their limits plainly (for example NeurIPS, ICML, ACL's ARR, PLOS ONE, BMJ, Nature's article format): one file each, with the URL and the date. Our users can add their own file in a skills folder.
2. **Gate** (`gate.ts`): `gate(project, venue)` runs these checks and returns items, each `block`, `warn` or `pass`, with the rule, where it applies, and the fix:
   - word counts (main text and abstract, counted the way the venue counts);
   - required sections and statements present (a heading, or a statement paragraph);
   - for double-blind review: author names, affiliations, emails, "our previous work [@self]" patterns and acknowledgements that name people (warn, never auto-edit);
   - the existing `checkDraft` flags, including T06's claim rules;
   - the reference check (unresolved keys, missing DOIs);
   - figure checks;
   - the AI-use declaration is present when the venue requires one.

   This is pure code, with no model.
3. **Command** `urt gate <paper-folder> [--venue id]`: it prints a short verdict ("ready" or "N items block submission") and the items grouped by severity, and exits non-zero on any block, so it can run in CI. Add a `/api/gate` route and a "Before you submit" panel in the writing screen with the same items, each linking to its place in the draft where the screen already supports that.
4. **Tests**: a hand-written paper folder that passes; one that fails on each block type (over the limit, missing data statement, double-blind leak); a venue file without the new fields still loads; the exit code.
5. `docs/tools/gate.md` and a section in `docs/CHECKS.md`: every check, its severity, and where each venue rule came from.

## Done when
- `urt gate` gives a clear verdict for the test papers and for the sample paper in `papers/`;
- every venue limit in the repo has its source URL and date;
- `pnpm test` and `pnpm typecheck` pass.

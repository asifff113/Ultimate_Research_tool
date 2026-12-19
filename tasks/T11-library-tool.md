# T11: Library tool: screen, command and MCP tools, plus "fetch open full text"

**Suggested tool:** Codex or Claude Code Sonnet (needs the browser to check the screen). Fallback: Puku AI 2.8.
**Branch:** `task/T11` from `origin/dev`, in its own worktree.
**Owns:**
- `packages/cli/web/tools/library.js`, `packages/cli/src/routes/library.ts`, `packages/cli/src/commands/library.ts`, `packages/cli/src/mcp-tools/library.ts` (all new);
- the `library` entry in `packages/core/src/tools.ts` (its status: `planned` to `beta`);
- `packages/core/src/library/fetch.ts` (new), a `getBytes` helper in `packages/core/src/scholar.ts` (add only, if it has none);
- `packages/cli/test/library.test.ts`, `packages/core/test/library/fetch.test.ts` (new);
- `docs/tools/library.md` (extend).

**Does not touch** `library/index.ts`, `library/db.ts` or `reader.ts` (T10 is working there), or any other tool's files.

## Why
The library engine (T05) is merged, but nobody can use it yet: there is no screen and no command. Every later tool (ask your library, extraction matrix, screening) starts from "pick papers from your library".

## Read first
- `docs/tools/README.md`: the files of a tool and the minimal example. Follow it exactly.
- `docs/tools/library.md` and `packages/core/src/library/index.ts`: the `Library` class (works, files, tags, collections, notes, decisions, events, soft delete, `searchText`), `import.ts` (BibTeX, RIS, CSL-JSON, Zotero, reading list), `export.ts`.
- One existing tool all the way through, for style: `routes/reader.ts`, `commands/reader.ts` and `web/tools/reader.js`.
- `docs/PLATFORM-PLAN.md` section 9, "All tools": the provenance and licence fields, coverage, and "not in your library".
- `sources/europepmc.ts` (`fetchEuropePmcFullText`), `sources/unpaywall.ts` (`lookupUnpaywall`, and the note when the user has not set an email).

## Do
1. **Screen** (`web/tools/library.js`): a list of works with search (title and abstract filter; full-text `searchText` as a second mode), filters (tag, collection, year, has full text, licence: any, recorded, open), and sorting. A work's detail shows its metadata, files, tags, collections, notes and decision history, plus its provenance (source, fetched date, licence). It has these actions:
   - add or remove a tag or a collection;
   - add a note;
   - attach a file (upload);
   - remove a work (soft) and restore it;
   - import (file upload of `.bib`, `.ris` or `.json`; Zotero when it is running; the reading list of the literature tool);
   - export (BibTeX, RIS, CSV) of the current filter.

   Show the import report counts (added, merged, skipped, files attached). Keep the same look as the other tool screens.
2. **Routes** (`routes/library.ts`, under `/api/library/`): one route per action above, plus `stats`. Uploads use the server's existing `readRaw`. The library lives in the workspace the server was started with. Use `busy()` for long imports.
3. **Command** (`commands/library.ts`): `urt library` with these subcommands:
   - `list [--tag --collection --year --text]`
   - `show <id>`
   - `import <file|zotero|reading-list>`
   - `export <bib|ris|csv> [-o file]`
   - `tag <id> <name>`
   - `note <id> <text>`
   - `remove <id>`, `restore <id>`
   - `fetch <id|--all>` (step 4)
   - `stats`

   Help lines come from the command file, as the registry expects.
4. **Fetch open full text** (`library/fetch.ts`): `fetchOpenFullText(lib, workId, opts)` tries these in order:
   - Europe PMC full-text XML when the work has a PMCID (licence from the article);
   - Unpaywall's best open-access location when the work has a DOI **and** the user has set their email (otherwise skip, with the existing note);
   - arXiv's PDF for an arXiv id.

   Store the file with `source`, `fetchedAt`, `license` and `licenseUrl` filled from what the source says; when the source gives no licence, leave it empty, never guess. Network only through `scholar.ts` with the polite headers; add `getBytes` there if needed for PDFs. Report per work: fetched (from where, licence) or not found (where it looked).
5. **MCP** (`mcp-tools/library.ts`): `library_search` (works and full text), `library_get` (one work with its notes and decisions), `library_add` (by DOI, arXiv id or a BibTeX string). Read-mostly; removing works stays in the screen and command.
6. **Tests**: CLI routes against a temporary workspace (list, tag, import a hand-written `.bib`, export, remove and restore), the command's argument parsing, and `fetch.ts` with a mocked `fetcher` (Europe PMC hit, Unpaywall skipped without an email, nothing found).
7. `docs/tools/library.md`: add the screen, the command, the MCP tools, and **what leaves the computer** (fetch sends the DOI, PMCID or arXiv id to that service; Unpaywall also receives the user's email).

## Done when
- `pnpm urt serve papers`: the Library card opens the screen; import, tag, note, remove and restore, and export work by hand (say in the report what you checked);
- `urt library --help` and every subcommand work, and `urt --help` lists `library`;
- fetching records the licence only when the source states it;
- `pnpm test` and `pnpm typecheck` pass.

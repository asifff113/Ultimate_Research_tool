# T35: Citation map and bibliometrics against the real OpenAlex

**Suggested tool:** Claude Code Sonnet. Fallback: Codex, Puku AI 2.8.
**Branch:** `task/T35` from `origin/dev`, in its own worktree.
**Owns:** `packages/core/src/citation-map/`, `packages/core/src/bibliometrics/` and their tests; the `citation-map` and `bibliometrics` files in `packages/cli/`; `docs/tools/citation-map.md` and `bibliometrics.md`.

## Why
Both tools were built from memory of the OpenAlex API and tested with made-up replies. Field names, limits or empty fields may differ in real life. The owner handing you this brief is the go-ahead for the live requests below, and for nothing else.

## Rules for the network
- Only `api.openalex.org`, only through `scholar.ts`, and at most 300 requests in all. Count them in your report.
- No key and no email. If OpenAlex refuses requests without a key, stop and tell the owner; do not look for one.
- Save real replies only in the scratch folder. Test fixtures are written by hand in the same shape, with invented names.

## Do
1. **Citation map**, from the command and on the screen, with three seeds: a very highly cited paper (arXiv 1706.03762), an ordinary paper with 20 to 100 citations, and one with no reference list in OpenAlex. Then a search seed, and a second build from the cache with the network off.
2. **Bibliometrics:** a search of about 200 papers, and a library of about 20 papers. Check authors, keywords, countries and citations by year.
3. **Check by hand** 10 facts against the OpenAlex website: citation counts, reference links, a co-author pair, the countries of one paper.
4. **Fix what is wrong**, with a test for each fix. Look for: renamed or missing fields, works with no authors or year, merged author ids, retired fields, paging past 200, being told to slow down, and coverage lines that promise more than was read.
5. **Is the map readable?** Look at screenshots of each map: overlapping labels, unreadable clusters, a seed that is hard to find. Fix the clear cases; list the rest.
6. **Exports:** if VOSviewer or Gephi is already installed, open the files. Do not install them. If neither is there, write the owner a five-line check to do by hand.

## Done when
- all cases in steps 1 and 2 finish, or fail with a message that says what to do;
- the report lists the 10 facts with right or wrong, the request count, and each difference found between the real API and our code;
- `pnpm test` (no network) and `pnpm typecheck` pass.

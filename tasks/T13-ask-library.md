# T13: Ask your library

**Suggested tool:** Claude Code Sonnet (the grounding must be exact). Fallback: Codex.
**Branch:** `task/T13` from `origin/dev` **after T10 is merged**, in its own worktree.
**Owns:**
- `packages/core/src/ask-library/` (new), `packages/core/test/ask-library/` (new);
- `packages/cli/web/tools/ask-library.js`, `packages/cli/src/routes/ask-library.ts`, `packages/cli/src/commands/ask-library.ts`, `packages/cli/src/mcp-tools/ask-library.ts` (all new);
- the `ask-library` entry in `tools.ts` (status `beta`), its `export *` line in `packages/core/src/index.ts`;
- `docs/tools/ask-library.md` (new).

## Why
NotebookLM and SciSpace answer questions over your own papers. Measured studies find their failure is not invented facts but **attribution drift**: a true sentence that cites the wrong paper or passage. We beat them by checking every sentence against its stored quote, and dropping it when the check fails.

## Read first
- `docs/PLATFORM-PLAN.md` section 9: "All tools" and "Ask your library".
- `docs/tools/grounding.md` and `packages/core/src/grounding/` (T10): `Library.search`, `groundClaims`, `checkNumbers`, the run log.
- `reader.ts` `askDocument`: the one-document version this generalises (the prompt shape, `structured`, the "no answer" case).
- `llm.ts` (`ChatModel`, `structured`), `docs/tools/README.md`.

## Do
1. **Engine** `askLibrary(lib, question, { model, scope, licensed, say })`:
   - retrieve the top chunks with `Library.search`; `scope` limits it to a collection, a tag or a list of works;
   - ask the model, at temperature 0, for an answer as **sentences, each with `workId`, `passage` and a verbatim `quote`**, or "not in your library";
   - ground every sentence with `groundClaims`, and drop the ones that fail, listing the reason;
   - build the answer from the sentences that survive. If none survive, the answer is "Your library does not answer this", with the closest passages shown.
   - Full-text quotes are used only from files with a recorded licence, or from the user's own files (`source` "user"). Otherwise the answer says it rests on the abstract. Say which in the result.
2. The result carries: the sentences with their citation (work, page, section, quote), the dropped sentences with reasons, coverage (how many works and chunks were searched, abstract or full text), and the run id from the run log.
3. **Follow-up questions** in a thread: the previous turns go to the model, but every new sentence is grounded again. The thread is saved in `<workspace>/library/threads/`.
4. **Screen**: a question box, the scope picker, an answer with numbered citations, and a citation that opens its passage with the quote highlighted. A "dropped" section is shown, closed by default. Add "copy as Markdown with citekeys" (`[@key]`), so the answer can go into a paper.
5. **Command** `urt ask "<question>" [--collection --tag --provider --model]`, **MCP** `library_ask`.
6. **Tests**, with a fake `ChatModel` that returns fixed JSON, on a temporary library with hand-written texts:
   - a correct answer is kept;
   - a quote from the wrong work is dropped as drift;
   - an invented number is dropped;
   - nothing survives, giving the "does not answer" result;
   - the licence rule;
   - a follow-up thread;
   - the run log line is written.
7. `docs/tools/ask-library.md`: how it works, and what leaves the computer (the question and the retrieved passages go to the model the user picked; with a local model nothing leaves).

## Done when
- every sentence of an answer resolves to a stored quote in the work it cites, or it is not shown;
- a question the library cannot answer says so;
- the screen, command and MCP tool work; check the screen by hand with a local or stub model, and say how in the report;
- `pnpm test` and `pnpm typecheck` pass.

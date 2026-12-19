# T16: Paper reader: explain a passage, compare papers

**Suggested tool:** Claude Code Sonnet or Codex. Fallback: Puku AI with Opus 4.8.
**Branch:** `task/T16` from `origin/dev` **after T10 is merged**, in its own worktree.
**Owns:**
- `packages/core/src/reader-explain.ts` and `packages/core/src/reader-compare.ts` (new), their export lines in `packages/core/src/index.ts`, and `packages/core/test/reader-explain.test.ts` and `reader-compare.test.ts` (new);
- `packages/cli/web/tools/reader.js`, `packages/cli/src/routes/reader.ts`, `packages/cli/src/commands/reader.ts`, `packages/cli/src/mcp-tools/reader.ts` (new);
- `docs/tools/reader.md` (new or extend).

**Does not touch** `reader.ts` or `grounding/` (T10's; call them), or the library files.

## Why
SciSpace's most used features are "explain this passage" (math, jargon, a method) and "compare these papers". Ours stay grounded: an explanation may add background, but every statement *about the paper* must quote it, and a comparison is a table where each cell quotes its paper.

## Read first
- `reader.ts` (`openDocument`, `summarizeDocument`, `askDocument`, `readingMarkdown`), `grounding/` (T10: `findQuote`, `groundClaims`, `checkNumbers`, `Library.search`, the run log), `routes/reader.ts`, `web/tools/reader.js`.
- `docs/PLATFORM-PLAN.md` section 9, "All tools".

## Do
1. **Explain** `explainPassage(doc, passageId or selected text, { level: "plain" | "student" | "expert", model })`. The result has two labelled parts:
   - **What the paper says**: sentences grounded in the document, each with a quote; ungrounded ones are dropped;
   - **Background**: general explanation, marked as not from the paper. It carries no numbers and no claims about this paper's results; a sentence that has them moves to the first part and must ground there, or is dropped.

   It also covers equations: when the passage holds math, name each symbol and say where in the paper it is defined (quote), or "not defined in this paper".
2. **Compare** `comparePapers(docs or library workIds, { aspects, model })`. The default aspects are question, data, method, main result, limitations; the user can edit them. The result is a table: one row per aspect, one column per paper. Every cell is grounded in its own paper (a quote from paper A is never accepted for paper B: use the wrong-work check from T10). Cells that fail say "not found". Add a short "where they differ" list, in which every point cites cells of the table.
3. **Screen**: in the reader, select text or click a passage and choose "Explain" with a level. In the reader's open papers, or from the library, pick two to five papers and choose "Compare". Show quotes on hover or click. Export the comparison to Markdown and CSV.
4. **Command** `urt read <file> --explain P12 [--level student]`, `urt read --compare a.pdf b.pdf [--aspects ...]`; **MCP** `reader_explain` and `reader_compare`.
5. **Tests** with a fake `ChatModel` and hand-written documents:
   - explain keeps grounded paper sentences;
   - explain moves a background sentence with a number and drops it when it fails;
   - an undefined symbol;
   - compare rejects a quote from the other paper;
   - compare gives "not found" cells;
   - the export.
6. `docs/tools/reader.md`: explain and compare, and what leaves the computer.

## Done when
- no statement about a paper appears without a quote from that same paper;
- the screen supports both actions by hand with a stub or local model;
- existing reader tests pass unchanged; `pnpm test` and `pnpm typecheck` pass.

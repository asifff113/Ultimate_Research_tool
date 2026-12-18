# T09: Tool plug-in layout, so each tool is built in its own files

**Suggested tool:** Codex. Fallback: Claude Code Sonnet.
**Branch:** `task/T09` from `origin/dev`, in its own worktree. **Run this early: new tool screens wait for it.**
**Owns:** everything under `packages/cli/` (`src/`, `web/`, `test/`), `packages/core/src/tools.ts`, `docs/tools/README.md` (new). **Does not touch** any other file in `packages/core/src/` (T04, T05 and T06 are working there).

## Why
The owner wants every research feature to be a distinct tool. Today all screens live in one `packages/cli/web/index.html` and all tool routes in `src/toolroutes.ts`, so two agents adding tools at the same time would collide. After this task, adding a tool means adding new files plus one entry in `tools.ts`.

## Read first
`packages/core/src/tools.ts`, `packages/cli/src/serve.ts`, `toolroutes.ts`, `main.ts`, `mcp.ts`, `app.ts`, `packages/cli/web/index.html` (look for `TOOL_LOADERS`, `views["tool:…"]`), the tests in `packages/cli/test/`, `docs/PLATFORM-PLAN.md` section 6.

## Do
1. **Screens:** move each tool's screen code out of `index.html` into `packages/cli/web/tools/<id>.js` (literature, reader, reviewer, rebuttal; writing too if it separates cleanly, otherwise leave writing in place and say why). `index.html` keeps the shell, shared helpers (`api`, `render`, `startTool`, styles) and loads the screen files. Serve `/tools/<id>.js` from `serve.ts` with the same localhost-only and cross-site protections as today. No bundler, no framework, no new dependency.
2. **Routes:** split `toolroutes.ts` into `packages/cli/src/routes/<id>.ts`, each exporting a handler; a small registry dispatches `/api/<id>/*` to the right file.
3. **Commands:** move each tool's `urt` command out of `main.ts` into `packages/cli/src/commands/<id>.ts` with a registry, so `urt --help` lists them from the registry. Keep every existing command name, flag and output exactly the same.
4. **MCP:** let a tool register its MCP tools from its own file in the same way, if `mcp.ts` allows it without behaviour changes.
5. **tools.ts:** keep the `TOOLS` list as the single place a new tool is announced. Add `"planned"` cards for the new tools in [PLATFORM-PLAN.md](../docs/PLATFORM-PLAN.md) section 4 (library, ask your library, extraction matrix, evidence answer, screening, citation map, citation check, gap finder, statistics, bibliometrics, systematic review workflow), so the home screen shows what is coming. Check how the home screen shows `planned` tools first.
6. **`docs/tools/README.md`:** a short "how to add a tool" with the file list from PLATFORM-PLAN section 6, and a minimal example tool skeleton (engine function, route, command, screen, test) that new tasks can copy.
7. Pure move: no behaviour change for existing tools.

## Done when
- every existing CLI and web test passes without edits to what they assert (moving test files is fine);
- `pnpm urt serve papers` works by hand: home screen, each tool screen, one action per tool;
- `pnpm test`, `pnpm typecheck` pass; report lists anything you could not move cleanly.

# How to add a tool

Every research feature is its own tool, built in its own files, so several people (or AI agents) can work on different tools at the same time without touching each other's files. The plan is in [../PLATFORM-PLAN.md](../PLATFORM-PLAN.md), section 6.

## The files of a tool

A tool has an **id**: lower case letters, digits and hyphens, for example `library` or `citation-map`. Everything is named after it:

| File | What it holds |
|---|---|
| `packages/core/src/tools.ts` | **One entry** announcing the tool. The only shared file you edit: the home screen, `urt tools` and every registry below read it. |
| `packages/core/src/<id>/index.ts` | The engine: plain functions, no server, no screen. Everything that can be computed is computed here, and works offline. |
| `packages/core/test/<id>/*.test.ts` | Tests. Network calls are mocked by passing a `fetcher`, as `packages/core/test/literature.test.ts` does. |
| `packages/cli/src/routes/<id>.ts` | The routes under `/api/<id>/`. |
| `packages/cli/src/commands/<id>.ts` | The `urt` command, and its lines of `urt --help`. |
| `packages/cli/web/tools/<id>.js` | The screen. |
| `packages/cli/src/mcp-tools/<id>.ts` | Optional: tools for other AI assistants (`urt mcp`). |
| `docs/tools/<id>.md` | What it does, and what leaves the computer (which words go to which website or model). |

Nothing else needs editing. The registries find the files by the id: the routes, the commands and the MCP tools are loaded from `routes/`, `commands/` and `mcp-tools/`, and the page loads every file of `web/tools/`. A tool that has no file of one kind simply has none (a tool without a command, say). A planned tool has an entry in `tools.ts` and no files yet: the home screen shows it under "Coming".

The engine is exported from `packages/core/src/index.ts` (`export * from "./<id>/index.ts";`), which is how the routes and commands import it from `@urt/core`. That one line is a shared edit; it nearly always merges without a conflict.

Writing is the exception: its screens, routes and commands belong to the page itself (`index.html`, `serve.ts`, `main.ts`).

## Rules a tool follows

- **Grounded or dropped.** Model output that cannot show its quote in the source text, or carries a number its passage does not have, is removed. References come only from real records.
- **No model for what can be computed.** Counting, matching, arithmetic and checks are code.
- **Network only when the user asks**, through `packages/core/src/scholar.ts`. Say in `docs/tools/<id>.md` what is sent where. Tests never touch the network.
- **No new dependency** without the owner's approval.
- More in [../PLATFORM-PLAN.md](../PLATFORM-PLAN.md), section 9.

## A minimal tool to copy

This tool is called `example` and counts the words and sentences of a pasted text. Copy each file, rename `example`, and replace the body.

**1. The entry in `packages/core/src/tools.ts`** (add it to the `TOOLS` list; use `status: "planned"` while it has no screen yet):

```ts
{ id: "example", name: "Example", tagline: "Count a text", description: "A minimal tool.", status: "beta", glyph: "X", uses: [] },
```

`uses` lists the shared services the tool needs: `"models"` (any AI the user connected) and/or `"learning"`.

**2. The engine, `packages/core/src/example/index.ts`**, and its export line in `packages/core/src/index.ts`:

```ts
import { z } from "zod";

export const Counts = z.object({ words: z.number(), sentences: z.number() });
export type Counts = z.infer<typeof Counts>;

export function countText(text: string): Counts {
  return { words: text.split(/\s+/).filter(Boolean).length, sentences: text.split(/[.!?]+\s/).filter((s) => s.trim()).length };
}
```

```ts
export * from "./example/index.ts";
```

**3. The test, `packages/core/test/example/example.test.ts`:**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { countText } from "../../src/example/index.ts";

test("counts words and sentences", () => {
  assert.deepEqual(countText("One two three. Four five."), { words: 5, sentences: 2 });
});
```

**4. The routes, `packages/cli/src/routes/example.ts`.** The file default-exports a function that gets the server and returns the handler of the tool. The handler gets one request; it answers and returns `true`, or returns `false` for a route it does not have (the server then says 404). Throwing an error answers with that message, which the page shows in an alert. Helpers: `json()` reads the body, `busy()` answers 409 when a job is already running, `download()` sends a file, and `s.startJob()` runs long work (model calls, network) as the page's one job, with progress messages. `routes/helpers.ts` has `paperHelpers` to open a paper of the workspace and build the chosen model.

```ts
import { countText } from "@urt/core";
import type { RouteFactory } from "./index.ts";

// GET /api/example/state and POST /api/example/count. `route` is "<METHOD> <path after /api/example/>".
const exampleRoutes: RouteFactory = (s) => {
  let last: { words: number; sentences: number } | null = null;
  return async ({ res, route, json }) => {
    if (route === "GET state") {
      s.send(res, 200, { last });
      return true;
    }
    if (route === "POST count") {
      const { text } = await json<{ text?: string }>();
      if (!text?.trim()) throw new Error("Paste some text first.");
      last = countText(text);
      s.send(res, 200, { last });
      return true;
    }
    return false;
  };
};

export default exampleRoutes;
```

**5. The command, `packages/cli/src/commands/example.ts`.** `options` are the flags it reads (in the form `util.parseArgs` takes), `help` is printed as it stands by `urt --help` among the tool commands, ordered by `order` (new tools: 100 or more). Output must stay plain when it is not a terminal: use the colours from `../ui.ts`.

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { countText } from "@urt/core";
import type { Command } from "./index.ts";

const command: Command = {
  names: ["count"],
  options: {},
  order: 100,
  help: `  count <file>      Count the words and sentences of a text file`,
  run: ({ dirArg }) => {
    if (!dirArg) throw new Error("Usage: urt count <file>");
    const c = countText(readFileSync(resolve(dirArg), "utf8"));
    console.log(`${c.words} words, ${c.sentences} sentences`);
  },
};

export default command;
```

**6. The screen, `packages/cli/web/tools/example.js`.** A classic script (no modules, no build step) loaded after the page's own script, so it shares the page's helpers: `$`, `esc`, `plural`, `api`, `render`, `startTool` (starts a job and shows its progress), `formFor`, `paperPicker`, `paperChoice`, `toolModelPicker`, and the objects `views`, `TOOL_LOADERS` and `T`. The view name is `tool:<id>`. Name your own functions and variables after the tool (`exCount`), because every screen shares one global scope. Use `esc()` on everything that came from outside the page.

```js
TOOL_LOADERS["tool:example"] = async () => { T.example = await api("/api/example/state"); };
views["tool:example"] = () => {
  const last = T.example?.last;
  return `<div class="card"><h2>Count a text</h2>
    <textarea class="paste" id="ex-text" placeholder="Paste a text"></textarea>
    <div class="row" style="margin-top:12px"><button class="primary" onclick="exCount()">Count</button></div>
    ${last ? `<p>${plural(last.words, "word")}, ${plural(last.sentences, "sentence")}.</p>` : ""}</div>`;
};
async function exCount() {
  try { T.example = await api("/api/example/count", { text: $("#ex-text").value }); } catch (e) { return alert(e.message); }
  render();
}
```

**7. Try it:**

```
pnpm test
pnpm typecheck
pnpm urt count some-file.txt
pnpm urt serve papers          # then open the card on the home screen
```

## MCP tools (optional)

`packages/cli/src/mcp-tools/<id>.ts` default-exports a list of `McpTool` (see `mcp-tools/index.ts`): a name starting with `urt_`, a title and description, a zod object for the arguments, and a `run` function that returns text and optionally structured data. They are added to the five writing tools of `urt mcp`. Tools that send text to a model or a website say so with `openWorld: true`, and must follow the same rule as the rest of `urt mcp`: nothing leaves the computer unless the user set it up to.

## Not a tool, but shared

Services used by several tools (sources, library, index, grounding, models, learning) live in `packages/core/src/` and are listed in section 4 of the plan. Do not copy them into a tool: import them. Search across the library and the quote and number checks are in [grounding.md](grounding.md); the library itself is in [library.md](library.md).

## The desktop app

The packaged desktop app bundles the code, and copies the folder `packages/cli/web` (the page and the screens of the tools). Routes, commands and MCP tools are found by the bundler from their folders, so a new tool needs nothing extra there. A file that a tool reads at run time beside its own source needs an entry in `desktop/layout.ts` (`RUNTIME_FILES`) and in the list at the end of `desktop/test/desktop.test.ts`.

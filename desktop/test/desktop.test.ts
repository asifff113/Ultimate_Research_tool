import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE, stage } from "../layout.ts";
import { linkAction } from "../src/policy.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("the window shows the app, saves exports and sends other websites to the browser", () => {
  const origin = "http://127.0.0.1:50123";
  const is = (address: string, expected: string) => assert.equal(linkAction(address, origin), expected, address);
  is(`${origin}/`, "page");
  is(`${origin}/#/models`, "page");
  is(`${origin}/api/reader/summary.md`, "page");
  is(`${origin}/out/report.html`, "view");
  is(`${origin}/out/paper.docx`, "download");
  is(`${origin}/out/paper.md`, "download");
  is("https://doi.org/10.1000/1", "browser");
  is("mailto:someone@example.org", "browser");
  is("http://localhost:11434/", "browser");
  is("http://127.0.0.1:50124/", "browser");
  is("http://127.0.0.1:50123@evil.example/", "browser");
  is("file:///C:/Windows/win.ini", "block");
  is("javascript:alert(1)", "block");
  is("data:text/html,x", "block");
  is("ms-settings:privacy", "block");
  is("not an address", "block");
  // Before the server listens there is no app address, and nothing counts as the app.
  assert.equal(linkAction(`${origin}/`, ""), "browser");
});

test("the packaged app holds every file the engine reads, where the engine looks for it", () => {
  const app = mkdtempSync(join(tmpdir(), "urt-stage-"));
  try {
    const { version } = stage(repo, app);
    const here = dirname(join(app, BUNDLE));
    // The same relative paths as in serve.ts, packs.ts and export.ts.
    for (const file of ["../web/index.html", "../skills/genres", "../skills/fields", "../skills/venues", "../../../benchmarks/leaderboard.json"])
      assert.ok(existsSync(join(here, file)), file);
    assert.equal((JSON.parse(readFileSync(join(here, "../package.json"), "utf8")) as { version: string }).version, version);
    assert.equal((JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { main: string }).main, BUNDLE);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("no source file reads files beside itself that the app would not know about", () => {
  const found: string[] = [];
  for (const pkg of ["core", "cli"]) {
    const src = join(repo, "packages", pkg, "src");
    for (const name of readdirSync(src, { recursive: true, encoding: "utf8" }))
      if (name.endsWith(".ts") && readFileSync(join(src, name), "utf8").includes("import.meta")) found.push(relative(repo, join(src, name)).replace(/\\/g, "/"));
  }
  // A new entry here: add what it reads to RUNTIME_FILES in desktop/layout.ts, then to this list.
  // (app.ts and mcp.ts are the command line's own and are not in the desktop app.)
  assert.deepEqual(found.sort(), ["packages/cli/src/app.ts", "packages/cli/src/mcp.ts", "packages/cli/src/serve.ts", "packages/core/src/diagram-examples.ts", "packages/core/src/diagram-font.ts", "packages/core/src/diagram-icons.ts", "packages/core/src/export.ts", "packages/core/src/figure-png.ts", "packages/core/src/packs.ts"]);
});

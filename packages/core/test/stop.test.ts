// In a file of its own: stopping is for good, for the whole process.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModel, ModelConfig, stopCommands } from "../src/index.ts";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("a closing app ends the command-line tool it started and starts no new one", { skip: process.platform !== "win32" && "the desktop app is for Windows" }, async () => {
  const folder = mkdtempSync(join(tmpdir(), "urt-stop-"));
  try {
    const started = join(folder, "pid.txt");
    // A tool that writes down its process id and then works for a long time.
    const tool = join(folder, "tool.cjs");
    writeFileSync(tool, `require("fs").writeFileSync(${JSON.stringify(started)}, String(process.pid)); setTimeout(() => {}, 60000);`);
    const model = createModel(ModelConfig.parse({ provider: "command", name: "default", command: `node "${tool}"` }));
    const reply = model.complete({ system: "s", user: "u" }).then(() => "answered", () => "failed");
    const deadline = Date.now() + 15_000;
    while (!(existsSync(started) && readFileSync(started, "utf8"))) {
      assert.ok(Date.now() < deadline, "the tool did not start");
      await new Promise((ok) => setTimeout(ok, 50));
    }
    const pid = Number(readFileSync(started, "utf8"));
    assert.ok(alive(pid));
    stopCommands();
    assert.equal(await reply, "failed");
    assert.ok(!alive(pid), "the tool, a program started by the shell, is still running");
    await assert.rejects(model.complete({ system: "s", user: "u" }), /closing/);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

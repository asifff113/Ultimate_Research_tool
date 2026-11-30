import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { windowCommand, probePort, shortcutScript, createShortcut, REPO } from "../src/app.ts";

const here = dirname(fileURLToPath(import.meta.url));

test("the page opens in its own window when a browser allows it", () => {
  const env = { "ProgramFiles(x86)": "C:\\PF86", ProgramFiles: "C:\\PF" };
  const edge = windowCommand("http://localhost:4477", "win32", (f) => f.endsWith("msedge.exe") || f.endsWith("chrome.exe"), env);
  assert.match(edge.command, /msedge\.exe$/);
  assert.deepEqual(edge.args, ["--app=http://localhost:4477"]);
  assert.match(windowCommand("u", "win32", (f) => f.endsWith("chrome.exe"), env).command, /chrome\.exe$/);
  const plain = windowCommand("http://localhost:4477", "win32", () => false, env);
  assert.equal(plain.appWindow, false);
  assert.deepEqual(plain.args, ["url.dll,FileProtocolHandler", "http://localhost:4477"]);
  assert.equal(windowCommand("u", "linux", () => false, {}).command, "xdg-open");
});

test("a port is recognised as free, ours, or someone else's", async () => {
  const other = createServer((_req, res) => res.end("hello"));
  await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
  const port = (other.address() as { port: number }).port;
  assert.equal(await probePort(port), "other");
  await new Promise((ok) => other.close(ok));
  assert.equal(await probePort(port), "free");
});

test("the app serves the page, is found by a second start, and stops once its window is gone", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "urt-app-"));
  const free = createServer();
  await new Promise<void>((ok) => free.listen(0, "127.0.0.1", ok));
  const port = (free.address() as { port: number }).port;
  await new Promise((ok) => free.close(ok));
  // The app in its own process, opening no window, with an idle limit of under two seconds.
  const script = `const { runApp } = await import(${JSON.stringify(pathToFileURL(join(here, "..", "src", "app.ts")).href)});
await runApp({ workspace: ${JSON.stringify(workspace)}, port: ${port}, idleMinutes: 0.025, open: (u) => console.log("OPEN " + u) });`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, URT_HOME: workspace } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const closed = new Promise<number | null>((ok) => child.on("close", ok));
  const deadline = Date.now() + 15_000;
  while (!out.includes("OPEN ") && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 50));
  assert.match(out, new RegExp(`OPEN http://localhost:${port}`));
  assert.equal(await probePort(port), "app");
  assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /<title>Ultimate Research Tool<\/title>/);
  assert.equal(await closed, 0, out);
  assert.match(out, /stopping/);
});

test("the shortcut points at this copy of the app, with quotes made safe", () => {
  const s = shortcutScript("C:\\Users\\O'Brien\\Desktop", "D:\\my papers", "C:\\node\\node.exe");
  assert.match(s, /\$folder = 'C:\\Users\\O''Brien\\Desktop'/);
  assert.match(s, /TargetPath = 'C:\\node\\node\.exe'/);
  assert.match(s, /main\.ts" app "D:\\my papers"'/);
  assert.match(shortcutScript(undefined, "w"), /GetFolderPath\('Desktop'\)/);
});

test("a shortcut is really made on Windows", { skip: process.platform !== "win32" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "urt-lnk-"));
  const path = createShortcut(folder);
  assert.equal(path, join(folder, "Ultimate Research Tool.lnk"));
  assert.ok(existsSync(path));
});

test("the double-click file starts the app", () => {
  const cmd = readFileSync(join(REPO, "Ultimate Research Tool.cmd"), "utf8");
  assert.match(cmd, /node packages\\cli\\src\\main\.ts app/);
});

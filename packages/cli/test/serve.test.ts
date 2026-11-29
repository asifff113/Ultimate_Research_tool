import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const { port } = s.address() as { port: number };
  await new Promise((ok) => s.close(ok));
  return port;
}

/** The real server in its own process, with a throwaway home folder so nothing of the user's is touched. */
async function start(): Promise<{ port: number; home: string; child: ChildProcess }> {
  const home = mkdtempSync(join(tmpdir(), "urt-home-"));
  const port = await freePort();
  const script = `const { serve } = await import(${JSON.stringify(pathToFileURL(join(here, "..", "src", "serve.ts")).href)});
serve(${JSON.stringify(join(home, "papers"))}, ${port}, { onListening: () => console.log("READY") });`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: home, USERPROFILE: home, URT_HOME: join(home, ".urt") } });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const deadline = Date.now() + 15_000;
  while (!out.includes("READY")) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`server did not start: ${out}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return { port, home, child };
}

/** A request with whatever headers a browser, a script or another website would send. */
const send = (port: number, method: string, path: string, headers: Record<string, string> = {}, body = "") =>
  new Promise<{ status: number; body: string }>((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => ok({ status: res.statusCode!, body: text }));
    });
    req.on("error", fail);
    req.end(body);
  });

test("only the app's own page can use the local server", async () => {
  const { port, home, child } = await start();
  try {
    const marker = join(home, "ran.txt");
    const command = `node -e "require('fs').writeFileSync(${JSON.stringify(marker).replace(/"/g, "'").replace(/\\\\/g, "/")},'x')"`;
    // A form or script on another website: "simple" requests need no permission from the browser.
    const attack = await send(port, "POST", "/api/bench", { origin: "http://evil.example", "content-type": "text/plain" }, JSON.stringify({ provider: "command", name: "x", command }));
    assert.equal(attack.status, 403);
    for (const origin of ["null", "http://localhost.evil.example", `http://localhost:${port + 1}`, `https://localhost:${port}`])
      assert.equal((await send(port, "POST", "/api/open", { origin }, '{"dir":null}')).status, 403, origin);
    // DNS rebinding: a foreign name that resolves to this computer.
    assert.equal((await send(port, "GET", "/api/home", { host: "evil.example" })).status, 403);
    assert.equal((await send(port, "GET", "/api/home", { host: `evil.example:${port}` })).status, 403);
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.ok(!existsSync(marker), "the command from the other website must not have run");

    // The app's page (either name), and scripts on this computer, which send no Origin.
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      assert.equal((await send(port, "POST", "/api/open", { host, origin: `http://${host}` }, '{"dir":null}')).status, 200, host);
      assert.equal((await send(port, "GET", "/api/ping", { host })).status, 200);
    }
    assert.equal((await send(port, "POST", "/api/open", { host: `localhost:${port}` }, '{"dir":null}')).status, 200);
  } finally {
    child.kill();
  }
});

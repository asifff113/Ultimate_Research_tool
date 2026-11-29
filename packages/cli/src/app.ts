// `urt app`: the app as a double-click program, without any extra dependency. It starts the local server
// and opens the page in its own window (Edge or Chrome "app" mode, else the default browser). When the
// window has been gone for a while and nothing is running, the server stops by itself.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { serve } from "./serve.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(here, "..", "..", "..");
const MAIN = join(here, "main.ts");
export const APP_NAME = "Ultimate Research Tool";

/** The command that opens the page, preferring a browser that can show it as a window of its own. */
export function windowCommand(url: string, platform: NodeJS.Platform = process.platform, exists: (f: string) => boolean = existsSync, env: NodeJS.ProcessEnv = process.env): { command: string; args: string[]; appWindow: boolean } {
  const candidates =
    platform === "win32"
      ? [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA]
          .filter((x): x is string => !!x)
          .flatMap((base) => [join(base, "Microsoft", "Edge", "Application", "msedge.exe"), join(base, "Google", "Chrome", "Application", "chrome.exe")])
          .sort((a, b) => Number(b.includes("msedge")) - Number(a.includes("msedge")))
      : platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
  const browser = candidates.find(exists);
  if (browser) return { command: browser, args: [`--app=${url}`], appWindow: true };
  if (platform === "win32") return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url], appWindow: false };
  return { command: platform === "darwin" ? "open" : "xdg-open", args: [url], appWindow: false };
}

export function openWindow(url: string) {
  const { command, args } = windowCommand(url);
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", () => console.log(`Open ${url} in your browser.`));
  child.unref();
}

/** What answers on a port: this app, something else, or nothing. */
export async function probePort(port: number): Promise<"app" | "other" | "free"> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json().catch(() => ({}))) as { app?: string };
    return body.app === "ultimate-research-tool" ? "app" : "other";
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    return code === "ECONNREFUSED" ? "free" : "other";
  }
}

export interface AppOptions {
  workspace?: string;
  port?: number;
  /** Stop after this long without a request while nothing is running. */
  idleMinutes?: number;
  open?: (url: string) => void;
}

export async function runApp(options: AppOptions = {}): Promise<void> {
  const open = options.open ?? openWindow;
  const first = options.port ?? 4477;
  for (let port = first; port < first + 10; port++) {
    const found = await probePort(port);
    if (found === "other") continue;
    const url = `http://localhost:${port}`;
    if (found === "app") {
      console.log(`${APP_NAME} is already running at ${url}.`);
      return open(url);
    }
    serve(options.workspace ?? join(REPO, "papers"), port, {
      idleMinutes: options.idleMinutes ?? 10,
      onListening: () => {
        console.log("\nThis window is the app's engine: closing it stops the app.");
        open(url);
      },
    });
    return;
  }
  throw new Error(`Ports ${first}–${first + 9} are all in use. Close the other programs, or choose one with --port.`);
}

const quoted = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** PowerShell that creates a double-click shortcut to the app. */
export function shortcutScript(folder: string | undefined, workspace: string, node = process.execPath): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$folder = ${folder ? quoted(folder) : "[Environment]::GetFolderPath('Desktop')"}`,
    `$path = Join-Path $folder ${quoted(`${APP_NAME}.lnk`)}`,
    "$link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)",
    `$link.TargetPath = ${quoted(node)}`,
    `$link.Arguments = ${quoted(`"${MAIN}" app "${workspace}"`)}`,
    `$link.WorkingDirectory = ${quoted(REPO)}`,
    // Minimised: the engine sits in the taskbar, out of the way.
    "$link.WindowStyle = 7",
    `$link.Description = ${quoted("You do the research. It writes the paper.")}`,
    "$link.Save()",
    "Write-Output $path",
  ].join("\n");
}

export function createShortcut(folder?: string, workspace = join(REPO, "papers")): string {
  if (process.platform !== "win32") throw new Error(`Shortcuts are made for Windows. Elsewhere, add this command to your launcher: node "${MAIN}" app`);
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(shortcutScript(folder && resolve(folder), resolve(workspace)), "utf16le").toString("base64")], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`Could not create the shortcut: ${(r.stderr || r.error?.message || "unknown error").trim().slice(0, 400)}`);
  return r.stdout.trim().split(/\r?\n/).at(-1)!;
}

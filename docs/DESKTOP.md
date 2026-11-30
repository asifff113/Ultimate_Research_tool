# Desktop app (Windows)

Two ways to use the tool as an ordinary Windows program:

| | Installed app | Double-click launcher |
|---|---|---|
| Needs | nothing else | Node.js 22.18+ and one `pnpm install` |
| Window | its own | Microsoft Edge or Google Chrome in app mode |
| Papers are kept in | `Documents\Ultimate Research Tool` | the project's `papers/` folder |

AI models are not included in either: connect one under **Models** (a local model, a subscription or an API key).

## The installed app

Run `Ultimate-Research-Tool-Setup-<version>.exe`, choose a folder (the suggested one is fine) and finish. It installs for your Windows account only, so no administrator password is needed, and adds a Start menu entry and a desktop icon. Node.js, pnpm and a terminal are not needed.

### Windows will warn you

The installer is **not signed** (that needs a paid code-signing certificate). When you run a downloaded copy, Windows shows "Windows protected your PC": choose **More info**, then **Run anyway**, if you trust where the file came from. A copy you built on your own computer normally starts without the warning. If **Smart App Control** is on, Windows blocks unsigned programs and offers no way past it; use the launcher below instead.

### Where your files are

- **Papers:** `Documents\Ultimate Research Tool`; **File → Open papers folder** shows it. If OneDrive looks after your Documents folder, your papers are synced to OneDrive too.
- **Keys and learning data:** `.urt` in your user folder, shared with the command line.
- **Window settings:** `%APPDATA%\Ultimate Research Tool`.

Uninstalling removes the program and keeps all three. To open papers made with the command line or the launcher, copy their folders from `papers/` into the papers folder above.

### How it behaves

- Starting it again brings the open window to the front.
- Closing the window stops the app. If a job is running, it asks first.
- Exported files are saved where you choose; the report opens in a window of its own; links to websites open in your browser.
- The app's server listens on `127.0.0.1`, on a port chosen at each start, answers only to this computer and refuses changes requested by other websites. The page has no access to your files except through that server.
- Not included: automatic updates (run a newer installer over the old one), spell checking (it would download dictionaries from Google), and the MCP server (`urt mcp` needs the source folder, see [MCP.md](MCP.md)).
- A subscription connection (Claude Code, Codex CLI, Gemini CLI) still needs the vendor's own tool installed.

## Building the installer

On Windows, in the project folder, with Node.js 22.18+ and pnpm:

```powershell
pnpm desktop
```

The result is in `dist/desktop/installer/` (not tracked by git): the installer (about 125 MB) and `win-unpacked/`, the same app ready to run without installing. `pnpm desktop --unpacked` stops after the second and is quicker.

The first build downloads the packaging tools into `desktop/node_modules` (about 30 MB), the Electron runtime (about 160 MB) and the installer helpers (a few MB); later builds use the cached copies. A plain `pnpm install` downloads none of this.

How it is put together:

- `desktop/src/main.ts` starts the same server and page as `urt serve` inside [Electron](https://www.electronjs.org), which brings its own Node.js. Electron was chosen over Tauri because the engine is a Node program: Tauri would need the Rust toolchain to build and would still have to ship Node beside it.
- `desktop/build.ts` bundles the engine and its libraries into one JavaScript file (Node does not run TypeScript from inside an installed package) and writes `THIRD_PARTY_LICENSES.txt` for the libraries in it.
- `desktop/layout.ts` lists the files the engine reads while running (skills, the web page, the leaderboard). A test fails if a source file starts reading files of its own without being added there.
- The version number comes from `packages/core/package.json`. The icon is Electron's default.

## The launcher (no installer)

Double-click **`Ultimate Research Tool.cmd`** in the project folder, or make a desktop shortcut once:

```powershell
pnpm urt app --shortcut
```

It starts the local server and opens the app in its own window (Microsoft Edge or Google Chrome in app mode; otherwise your default browser). The console window in the taskbar is the app's engine: closing it stops the app. If you only close the app window, the engine stops by itself about ten minutes later, but never while a job is running. Opening the app again while it runs just opens another window.

- No extra downloads beyond `pnpm install`.
- Papers are kept in the project's `papers/` folder (`pnpm urt app <folder>` uses another).
- The server listens on `127.0.0.1` only, answers only to `localhost`, and refuses changes requested by other websites open in your browser.

# Desktop app (Windows)

## What works now

Double-click **`Ultimate Research Tool.cmd`** in the project folder, or make a desktop shortcut once:

```powershell
pnpm urt app --shortcut
```

It starts the local server and opens the app in its own window (Microsoft Edge or Google Chrome in app mode; otherwise your default browser). The console window in the taskbar is the app's engine: closing it stops the app. If you only close the app window, the engine stops by itself about ten minutes later, but never while a job is running. Opening the app again while it runs just opens another window.

- No extra dependency: it needs Node.js 22.18+ and one `pnpm install`.
- Papers are kept in the project's `papers/` folder (`pnpm urt app <folder>` uses another).
- The server listens on `127.0.0.1` only, answers only to `localhost`, and refuses changes requested by other websites open in your browser.

## If a self-contained installer is wanted

Not built: each of these adds a build toolchain or a large dependency, so it is a decision to take first. Sizes are rough estimates.

| Option | What the user gets | What it costs |
|---|---|---|
| **Portable bundle** (Node shipped with the app, or a Node single executable) | A zip or one `.exe`, no Node or pnpm to install; same Edge/Chrome window | Roughly 90 MB; a build step with a bundler; unsigned downloads trigger a Windows SmartScreen warning |
| **Tauri** | A small native window (WebView2) and an installer | Needs the Rust toolchain to build; the Node server still ships beside it (roughly 80–90 MB in total) |
| **Electron** | The most app-like result: own window, tray icon, auto-update | A heavy dependency; roughly 100–150 MB to download, and updates to Chromium to keep up with |

A signed installer (for any of them) also needs a code-signing certificate.

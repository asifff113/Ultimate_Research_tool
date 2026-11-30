// The installed desktop app: the same local server and page as `urt serve`, in a window of its own.
// build.ts bundles this file with the whole engine into the installer.

import { app, BrowserWindow, dialog, Menu, session, shell, type MenuItemConstructorOptions, type WebContents, type WebPreferences } from "electron";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { serve } from "../../packages/cli/src/serve.ts";
import { stopCommands } from "../../packages/core/src/llm.ts";
import { linkAction } from "./policy.ts";

const NAME = "Ultimate Research Tool";
/** The same as appId in build.ts, so the taskbar groups the window with the shortcut. */
const APP_ID = "org.ultimate-research-tool.desktop";
const webPreferences: WebPreferences = {
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  // Spell checking would download dictionaries from Google; the app contacts only what the user asks for.
  spellcheck: false,
};

let server: ReturnType<typeof serve> | undefined;
let main: BrowserWindow | undefined;
/** The app's own address, once the server listens. */
let origin = "";

const papersFolder = () => process.env.URT_PAPERS_DIR || join(app.getPath("documents"), NAME);

function fail(what: string, error: unknown) {
  dialog.showErrorBox(`${NAME} could not start`, `${what}\n\n${(error as Error).message}`);
  app.exit(1);
}

/** Every window, including report windows, follows the same rules about where it may go. */
function guard(contents: WebContents) {
  contents.on("will-navigate", (event) => {
    const action = linkAction(event.url, origin);
    if (action === "page" || action === "view") return;
    event.preventDefault();
    if (action === "download") contents.downloadURL(event.url);
    if (action === "browser") void shell.openExternal(event.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    const action = linkAction(url, origin);
    if (action === "download") contents.downloadURL(url);
    if (action === "browser") void shell.openExternal(url);
    if (action !== "page" && action !== "view") return { action: "deny" };
    return { action: "allow", overrideBrowserWindowOptions: { width: 900, height: 900, autoHideMenuBar: true, webPreferences } };
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  // Electron has no right-click menu of its own, and people expect to paste that way.
  contents.on("context-menu", (_event, at) => {
    const items: MenuItemConstructorOptions[] = at.isEditable
      ? [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { type: "separator" }, { role: "selectAll" }]
      : at.selectionText.trim()
        ? [{ role: "copy" }]
        : [];
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}

const history = (step: "back" | "forward") => {
  const nav = BrowserWindow.getFocusedWindow()?.webContents.navigationHistory;
  if (step === "back") nav?.goBack();
  else nav?.goForward();
};

function menu() {
  const about = () =>
    void dialog.showMessageBox({
      type: "info",
      title: `About ${NAME}`,
      message: `${NAME} ${app.getVersion()}`,
      detail: `You do the research. It writes the paper.\n\nAI models are not included: connect one under Models.\n\nPapers: ${papersFolder()}\nKeys and learning data: ${join(homedir(), ".urt")}`,
    });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: "&File", submenu: [{ label: "Open papers folder", accelerator: "CmdOrCtrl+Shift+O", click: () => void shell.openPath(papersFolder()) }, { type: "separator" }, { role: "quit" }] },
      { role: "editMenu" },
      {
        label: "&View",
        submenu: [
          { label: "Back", accelerator: "Alt+Left", click: () => history("back") },
          { label: "Forward", accelerator: "Alt+Right", click: () => history("forward") },
          { role: "reload" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
          { role: "toggleDevTools" },
        ],
      },
      { label: "&Help", submenu: [{ label: "About", click: about }] },
    ]),
  );
}

function createWindow() {
  const window = new BrowserWindow({ width: 1200, height: 860, minWidth: 600, minHeight: 480, title: NAME, show: false, webPreferences });
  window.once("ready-to-show", () => window.show());
  // The mouse's back and forward buttons.
  window.on("app-command", (_event, command) => {
    if (command === "browser-backward") history("back");
    if (command === "browser-forward") history("forward");
  });
  let leaving = false;
  let asking = false;
  window.on("close", (event) => {
    if (leaving || !server?.busy()) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    // Not the blocking kind of dialog: the server runs in this process, and the job should go on meanwhile.
    void dialog
      .showMessageBox(window, {
        type: "warning",
        title: NAME,
        message: "A job is still running.",
        detail: "Closing the app stops it, and work that is not saved yet is lost.",
        buttons: ["Keep it running", "Stop and close"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(({ response }) => {
        asking = false;
        if (response !== 1) return;
        leaving = true;
        window.close();
      });
  });
  window.on("closed", () => {
    main = undefined;
    app.quit();
  });
  return window;
}

async function start() {
  await app.whenReady();
  // The page needs no camera, microphone, location or notifications.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer) => answer(permission === "clipboard-sanitized-write"));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === "clipboard-sanitized-write");
  // Without a title of its own, the Save dialog is headed by the server's address.
  session.defaultSession.on("will-download", (_event, item) => item.setSaveDialogOptions({ title: "Save file", defaultPath: join(app.getPath("downloads"), item.getFilename()) }));
  menu();

  const workspace = papersFolder();
  try {
    mkdirSync(workspace, { recursive: true });
  } catch (e) {
    return fail(`The folder for your papers could not be made:\n${workspace}\n\nIf Windows "Controlled folder access" is on, allow this app there.`, e);
  }
  main = createWindow();
  try {
    // Port 0: any free port, so nothing else on the computer can be in the way.
    server = serve(workspace, 0, {
      onListening: (port) => {
        origin = `http://127.0.0.1:${port}`;
        main?.loadURL(`${origin}/`).catch((e) => fail("The app's page could not be opened.", e));
      },
    });
    server.on("error", (e) => fail("The app's local server could not start.", e));
  } catch (e) {
    fail("The app's local server could not start.", e);
  }
}

app.setAppUserModelId(APP_ID);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!main) return;
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
  });
  app.on("web-contents-created", (_event, contents) => guard(contents));
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => {
    stopCommands();
    server?.close();
    server?.closeAllConnections();
  });
  void start();
}

// What the desktop window does with an address. Kept free of Electron, so it is tested with the rest.

export type LinkAction =
  /** A page of the app: shown in the window. */
  | "page"
  /** An exported report: shown in a window of its own. */
  | "view"
  /** An exported file: saved where the user chooses. */
  | "download"
  /** Another website or a mail address: opened by the computer's own program. */
  | "browser"
  /** Anything else (local files, scripts, other schemes): ignored. */
  | "block";

/** `origin` is the app's own server, such as "http://127.0.0.1:50123". */
export function linkAction(address: string, origin: string): LinkAction {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "block";
  }
  if (url.origin === origin && url.protocol === "http:") {
    if (!url.pathname.startsWith("/out/")) return "page";
    return url.pathname.endsWith(".html") ? "view" : "download";
  }
  return ["http:", "https:", "mailto:"].includes(url.protocol) ? "browser" : "block";
}

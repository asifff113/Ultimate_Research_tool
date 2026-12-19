// Shared by the registries (routes/, commands/, mcp-tools/): each finds a tool's file by the tool's id.

/**
 * True when `error` only says that the file `<id>.ts` does not exist. A tool does not need every kind of
 * file (a planned tool has none, Writing has no routes file), but a file that exists and fails to load is
 * a bug, and must not be hidden. The wording differs between Node and the bundle of the desktop app.
 */
export function isMissingFile(error: unknown, id: string): boolean {
  const message = String((error as Error)?.message ?? error);
  return /Cannot find module|Module not found in bundle|Unknown variable dynamic import|ERR_MODULE_NOT_FOUND/.test(message) && message.includes(`${id}.ts`);
}

// MCP tools of the research tools. A tool that wants other AI assistants to use it adds one file here,
// mcp-tools/<id>.ts, whose default export is a list of `McpTool`. The id is the one in packages/core/src/tools.ts.
// No tool has any yet: the five tools of `urt mcp` are the writing ones, in mcp.ts.

import { z } from "zod";
import { TOOLS } from "@urt/core";
import { isMissingFile } from "../registry.ts";

export interface McpTool {
  /** Starts with `urt_`, for example `urt_library_search`. */
  name: string;
  title: string;
  description: string;
  schema: z.ZodObject;
  /** True when the tool changes nothing on disk. */
  readOnly?: boolean;
  /** True when it sends text to a model or a website. */
  openWorld?: boolean;
  /** Runs the tool inside the workspace folder. `say` reports progress. */
  run(args: unknown, context: { workspace: string; say: (s: string) => void }): Promise<{ text: string; structured?: Record<string, unknown> }>;
}

export async function loadMcpTools(): Promise<McpTool[]> {
  const found: McpTool[] = [];
  for (const t of TOOLS) {
    try {
      found.push(...((await import(`./${t.id}.ts`)) as { default: McpTool[] }).default);
    } catch (e) {
      if (!isMissingFile(e, t.id)) throw e;
    }
  }
  return found;
}

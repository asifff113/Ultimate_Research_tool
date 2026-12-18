// `urt mcp`: a small Model Context Protocol server on standard input and output, so other AI assistants can
// write, revise, check and export papers with this tool. It speaks both the stateless protocol (2026-07-28)
// and the older handshake (2025-11-25 and earlier). Only protocol messages go to stdout.

import { createInterface } from "node:readline";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { type Draft, type Flag, type Project, loadProject, loadSkills, paths, readState, Draft as DraftSchema, PROVIDERS, summarize, RULES, renderRefs, toMarkdown } from "@urt/core";
import { quickWrite, quickRevise, newProjectDir, runStep, pickLocalModel } from "./run.ts";
import { loadMcpTools } from "./mcp-tools/index.ts";

export const MODERN = ["2026-07-28"];
export const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META = "io.modelcontextprotocol/";
const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
const SERVER = { name: "ultimate-research-tool", title: "Ultimate Research Tool", version: VERSION };
const INSTRUCTIONS =
  "Tools for writing research papers from a researcher's own material. Numbers enter the text only from the researcher's tables and citations only from their references. Papers are folders in the workspace; pass a paper's folder name to urt_check and urt_export.";

export interface McpOptions {
  /** Folder that holds the papers. Tools read and write only inside it. */
  workspace: string;
  /** The model used unless a call names another local one. */
  provider?: string;
  model?: string;
  baseUrl?: string;
  /** Let a call choose a remote provider. Off by default: text goes only where the user set it up to go. */
  allowRemote?: boolean;
}

// ---------- tools ----------

const newPaper = {
  title: z.string().optional(),
  genre: z.string().optional().describe("Genre id, e.g. research-article, conference-paper, review-article"),
  field: z.string().optional().describe("Field id, e.g. general, life-sciences, social-sciences"),
  venue: z.string().optional().describe("Publisher or venue; selects its AI-use statement"),
  provider: z.string().optional().describe("Model provider. Remote providers work only if the server was started to allow them."),
  model: z.string().optional(),
};
const SCHEMAS = {
  urt_write: z.object({ text: z.string().min(1).describe("Everything the researcher has: notes, result tables, results in sentences, references (BibTeX or a list)"), ...newPaper }),
  urt_revise: z.object({ text: z.string().min(1).describe("The whole draft to improve, with its headings and references. Numbers, citations and formulas are locked."), ...newPaper }),
  urt_check: z.object({ paper: z.string().describe("A paper's folder name in the workspace (see urt_papers)") }),
  urt_export: z.object({ paper: z.string(), formats: z.array(z.enum(["md", "tex", "docx", "html"])).optional(), includeText: z.boolean().optional().describe("Also return the paper as Markdown") }),
  urt_papers: z.object({}),
};
type ToolName = keyof typeof SCHEMAS;
/** Tools added by the research tools, each from its own file in mcp-tools/. */
const EXTRA = await loadMcpTools();

const DESCRIPTIONS: Record<ToolName, { title: string; description: string }> = {
  urt_write: { title: "Write a paper", description: "Writes a structured paper from the researcher's notes, results and references, checks it and exports it. Takes minutes with a local model." },
  urt_revise: { title: "Improve a draft", description: "Rewrites an existing draft paragraph by paragraph into clear academic prose with every number, p-value, citation and formula kept." },
  urt_check: { title: "Check a paper", description: "Runs the checks on a paper: unlinked numbers, missing citations, consistency, vague comparisons (with the values from the tables that would fix them)." },
  urt_export: { title: "Export a paper", description: "Writes a paper as Word, LaTeX, Markdown and an HTML report, and returns the file paths." },
  urt_papers: { title: "List papers", description: "Lists the papers in the workspace, and the genres and fields available." },
};

const inputSchema = (schema: z.ZodType) => {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json.$schema;
  return json;
};

export const toolList = () => [
  ...(Object.keys(SCHEMAS) as ToolName[]).map((name) => ({
    name,
    ...DESCRIPTIONS[name],
    inputSchema: inputSchema(SCHEMAS[name]),
    annotations: { readOnlyHint: name === "urt_check" || name === "urt_papers", destructiveHint: false, openWorldHint: name === "urt_write" || name === "urt_revise" },
  })),
  ...EXTRA.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: inputSchema(t.schema), annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: !!t.openWorld } })),
];

/** A paper folder named by a call, which must be inside the workspace. */
function paperDir(workspace: string, name: string): string {
  const dir = resolve(workspace, name);
  const inside = relative(resolve(workspace), dir);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error("Name a paper folder inside the workspace (see urt_papers).");
  if (!existsSync(paths(dir).config)) throw new Error(`There is no paper called "${name}" in the workspace (see urt_papers).`);
  return dir;
}

async function modelFor(options: McpOptions, args: { provider?: string; model?: string }) {
  const configured = options.provider ?? "ollama";
  const provider = args.provider ?? configured;
  const info = PROVIDERS[provider];
  if (!info) throw new Error(`Unknown provider "${provider}".`);
  if (provider !== configured && !info.local && !options.allowRemote)
    throw new Error(`"${provider}" is not on this computer. The user must start the server with --allow-remote (or --provider ${provider}) before text can be sent to it.`);
  const name = args.model ?? (provider === configured ? options.model : undefined) ?? (provider === "ollama" ? await pickLocalModel() : info.example);
  return { provider, name, ...(provider === configured && options.baseUrl ? { baseUrl: options.baseUrl } : {}) };
}

function checkReport(p: Project, flags: Flag[]) {
  const s = summarize(flags);
  const values = (x: string) => renderRefs(x, p.cells).text;
  const lines = [`${s.errors} errors, ${s.warnings} warnings, ${s.info} notes.`];
  for (const f of flags.filter((x) => x.severity !== "info" || x.coach)) {
    lines.push(`- ${f.rule} ${RULES[f.rule]?.title} (${f.severity}) — ${f.section} ¶${f.paragraph}: ${f.message}\n  "${f.excerpt}"${f.coach?.attach ? `\n  Value from the tables: ${values(f.coach.attach).trim()} (add with: urt check --attach)` : ""}${f.fix ? `\n  Fix: ${values(f.fix)}` : ""}`);
  }
  return { text: lines.join("\n"), structured: { ...s, flags: flags.map(({ coach, ...f }) => f) } };
}

export interface ToolResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export async function callTool(options: McpOptions, name: ToolName, raw: unknown, say: (s: string) => void): Promise<ToolResult> {
  const reply = (text: string, structuredContent?: Record<string, unknown>): ToolResult => ({ content: [{ type: "text", text }], ...(structuredContent ? { structuredContent } : {}) });
  const parsed = SCHEMAS[name].safeParse(raw ?? {});
  if (!parsed.success) return { content: [{ type: "text", text: `Invalid arguments: ${z.prettifyError(parsed.error)}` }], isError: true };
  try {
    if (name === "urt_papers") {
      const papers = (existsSync(options.workspace) ? readdirSync(options.workspace) : [])
        .map((n) => join(options.workspace, n))
        .filter((d) => statSync(d).isDirectory() && existsSync(paths(d).config))
        .map((d) => {
          const p = loadProject(d);
          return { paper: basename(d), title: p.config.title, genre: p.genre.id, hasDraft: existsSync(paths(d).draft) };
        });
      const skills = loadSkills();
      return reply(
        `Workspace: ${resolve(options.workspace)}\n${papers.map((p) => `- ${p.paper}: ${p.title} (${p.genre}${p.hasDraft ? "" : ", no draft yet"})`).join("\n") || "No papers yet."}\nGenres: ${skills.genres.map((g) => g.id).join(", ")}\nFields: ${skills.fields.map((f) => f.id).join(", ")}`,
        { papers },
      );
    }
    if (name === "urt_write" || name === "urt_revise") {
      const a = parsed.data as z.infer<(typeof SCHEMAS)["urt_write"]>;
      const model = await modelFor(options, a);
      const firstLine = a.text.split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "").slice(0, 80) ?? "paper";
      const dir = newProjectDir(resolve(options.workspace), a.title || firstLine);
      const opts = { title: a.title, genre: a.genre, field: a.field, venue: a.venue, model };
      const messages: string[] = [];
      const note = (m: string) => (messages.push(m), say(m));
      const result = name === "urt_write" ? (await quickWrite(dir, a.text, opts, note)).result : await quickRevise(dir, a.text, opts, note);
      const p = loadProject(dir);
      const check = checkReport(p, result.flags ?? []);
      return reply(
        `${name === "urt_write" ? "Written" : "Revised"}: ${p.config.title}\nPaper folder: ${basename(dir)}\n${messages.filter((m) => /^Model:|dropped|kept|corrected|No /.test(m)).join("\n")}\nFiles: ${(result.written ?? []).map((f) => join(dir, f)).join(", ")}\n\nCheck: ${check.text}\n\n${toMarkdown(p, result.draft as Draft)}`,
        { paper: basename(dir), files: (result.written ?? []).map((f) => join(dir, f)), check: check.structured },
      );
    }
    const a = parsed.data as z.infer<(typeof SCHEMAS)["urt_export"]>;
    const dir = paperDir(options.workspace, a.paper);
    const draft = readState(paths(dir).draft, DraftSchema);
    if (!draft) throw new Error("This paper has no draft yet. Write it first.");
    if (name === "urt_check") {
      const p = loadProject(dir);
      const check = checkReport(p, (await runStep(dir, "check")).flags ?? []);
      return reply(`${p.config.title}\n${check.text}`, check.structured);
    }
    const result = await runStep(dir, "export", { formats: a.formats, say });
    const files = (result.written ?? []).map((f) => join(dir, f));
    return reply(`Exported:\n${files.join("\n")}${a.includeText ? `\n\n${toMarkdown(loadProject(dir), draft)}` : ""}`, { files });
  } catch (e) {
    return { content: [{ type: "text", text: (e as Error).message }], isError: true };
  }
}

// ---------- protocol ----------

interface Message {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export function createMcpServer(options: McpOptions, send: (message: Record<string, unknown>) => void) {
  const cancelled = new Set<string | number>();
  /** True once an older client has done its handshake on this connection. */
  let legacy = false;
  let writing = false;

  const error = (id: Message["id"], code: number, message: string, data?: unknown) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });

  return async function handle(message: Message): Promise<void> {
    const { id, method, params = {} } = message;
    if (!method) return; // a response to something we never ask
    if (id === undefined || id === null) {
      if (method === "notifications/cancelled") cancelled.add(params.requestId as string | number);
      return;
    }
    const meta = (params._meta ?? {}) as Record<string, unknown>;
    const requested = meta[`${META}protocolVersion`] as string | undefined;
    const answer = (result: Record<string, unknown>) => {
      if (cancelled.delete(id)) return;
      send({ jsonrpc: "2.0", id, result: requested ? { resultType: "complete", ...result, _meta: { [`${META}serverInfo`]: SERVER } } : result });
    };

    if (method === "initialize") {
      legacy = true;
      const asked = params.protocolVersion as string;
      return answer({ protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS });
    }
    if (requested !== undefined && !MODERN.includes(requested)) return error(id, -32022, "Unsupported protocol version", { supported: [...MODERN, ...LEGACY], requested });
    if (method === "server/discover") return answer({ supportedVersions: MODERN, capabilities: { tools: {} }, instructions: INSTRUCTIONS, ttlMs: 3_600_000, cacheScope: "public" });
    if (requested === undefined && !legacy) return error(id, -32602, `Missing _meta["${META}protocolVersion"] (or send "initialize" first).`);
    if (requested !== undefined && typeof meta[`${META}clientCapabilities`] !== "object") return error(id, -32602, `Missing _meta["${META}clientCapabilities"].`);

    if (method === "ping" && legacy) return answer({});
    if (method === "tools/list") return answer({ tools: toolList(), ...(requested ? { ttlMs: 3_600_000, cacheScope: "public" } : {}) });
    if (method === "tools/call") {
      const extra = EXTRA.find((t) => t.name === params.name);
      if (extra) {
        const parsed = extra.schema.safeParse(params.arguments ?? {});
        if (!parsed.success) return answer({ content: [{ type: "text", text: `Invalid arguments: ${z.prettifyError(parsed.error)}` }], isError: true });
        try {
          const r = await extra.run(parsed.data, { workspace: options.workspace, say: (text) => process.stderr.write(`${text}\n`) });
          return answer({ content: [{ type: "text", text: r.text }], ...(r.structured ? { structuredContent: r.structured } : {}), isError: false });
        } catch (e) {
          return answer({ content: [{ type: "text", text: (e as Error).message }], isError: true });
        }
      }
      const name = params.name as ToolName;
      if (!Object.hasOwn(SCHEMAS, name)) return error(id, -32602, `Unknown tool: ${String(params.name)}`);
      const long = name === "urt_write" || name === "urt_revise";
      if (long && writing) return answer({ content: [{ type: "text", text: "Another paper is being written. Try again when it has finished." }], isError: true });
      if (long) writing = true;
      const token = meta.progressToken as string | number | undefined;
      let step = 0;
      try {
        const result = await callTool(options, name, params.arguments, (text) => {
          process.stderr.write(`${text}\n`);
          if (token !== undefined && !cancelled.has(id)) send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++step, message: text } });
        });
        return answer({ ...result, isError: !!result.isError });
      } finally {
        if (long) writing = false;
      }
    }
    return error(id, -32601, `Method not found: ${method}`);
  };
}

/** Reads one JSON message per line from stdin and answers on stdout. */
export function serveMcp(options: McpOptions) {
  // Anything a library prints must not break the protocol.
  console.log = console.info = console.warn = (...a: unknown[]) => void process.stderr.write(`${a.join(" ")}\n`);
  const handle = createMcpServer(options, (m) => process.stdout.write(`${JSON.stringify(m)}\n`));
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      return void process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
    }
    handle(message).catch((e: Error) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id ?? null, error: { code: -32603, message: e.message } })}\n`));
  });
  process.stderr.write(`Ultimate Research Tool MCP server on stdio. Papers folder: ${resolve(options.workspace)}. Model provider: ${options.provider ?? "ollama"}${options.allowRemote ? " (remote providers allowed)" : ""}.\n`);
}

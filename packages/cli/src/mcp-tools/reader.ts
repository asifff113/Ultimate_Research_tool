// MCP tools of the paper reader: explain a passage, compare papers. Files are read only from inside the workspace
// folder, and the model is always a local Ollama one (a remote provider is never chosen from here), so nothing
// leaves the computer. Without a model, passages are quoted as they are.

import { isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import { comparePapers, comparisonMarkdown, createModel, EXPLAIN_LEVELS, explainPassage, explanationMarkdown, MAX_PAPERS, ModelConfig, openDocument, type ChatModel } from "@urt/core";
import { pickLocalModel } from "../run.ts";
import type { McpTool } from "./index.ts";

function inside(workspace: string, file: string): string {
  const path = resolve(workspace, file);
  const rel = relative(resolve(workspace), path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`${file} is not inside the workspace folder.`);
  return path;
}

/** The local model, at temperature 0; none when `noModel` is set. */
async function localModel(args: { model?: string; noModel?: boolean }): Promise<ChatModel | undefined> {
  if (args.noModel) return undefined;
  return createModel(ModelConfig.parse({ provider: "ollama", name: args.model || (await pickLocalModel()), temperature: 0 }));
}

const ExplainArgs = z.object({
  file: z.string().describe("A PDF, Markdown, text or LaTeX file inside the workspace folder"),
  passage: z.string().describe("A passage id such as P12, or text copied from the paper"),
  level: z.enum(EXPLAIN_LEVELS as [string, ...string[]]).optional().describe("plain (default), student or expert"),
  model: z.string().optional().describe("A local Ollama model name; the first suitable one is used if left out"),
  noModel: z.boolean().optional().describe("Quote the passage without a model"),
});
const CompareArgs = z.object({
  files: z.array(z.string()).min(2).max(MAX_PAPERS).describe("Two to five files inside the workspace folder"),
  aspects: z.array(z.string()).optional().describe("What to compare; default: research question, data, method, main result, limitations"),
  model: z.string().optional(),
  noModel: z.boolean().optional(),
});

const tools: McpTool[] = [
  {
    name: "urt_reader_explain",
    title: "Explain a passage of a paper",
    description: "Explains one passage of a paper in two labelled parts: what the paper says (every sentence quotes the paper; what cannot be quoted is dropped) and general background. Symbols of equations are tied to the quote that defines them, or marked not defined in this paper. Uses a local model.",
    schema: ExplainArgs,
    readOnly: true,
    openWorld: true,
    async run(raw, { workspace, say }) {
      const a = ExplainArgs.parse(raw);
      const doc = await openDocument(inside(workspace, a.file));
      const e = await explainPassage(doc, a.passage, { level: a.level as (typeof EXPLAIN_LEVELS)[number], model: await localModel(a), say });
      return { text: explanationMarkdown(doc, e), structured: { passage: e.passage.id, paper: e.paper, background: e.background, symbols: e.symbols, notes: e.notes } };
    },
  },
  {
    name: "urt_reader_compare",
    title: "Compare papers",
    description: "Compares two to five papers in a table: one row per aspect, one column per paper, every cell quoting its own paper (a quote from another paper is refused) or saying not found. Adds a list of differences that cite cells of the table. Uses a local model.",
    schema: CompareArgs,
    readOnly: true,
    openWorld: true,
    async run(raw, { workspace, say }) {
      const a = CompareArgs.parse(raw);
      const docs = await Promise.all(a.files.map((f) => openDocument(inside(workspace, f))));
      const c = await comparePapers(docs, { aspects: a.aspects, model: await localModel(a), say });
      return { text: comparisonMarkdown(c), structured: { aspects: c.aspects, papers: c.papers, rows: c.rows.map((r) => ({ aspect: r.aspect, cells: r.cells.map(({ text: _text, ...cell }) => cell) })), differences: c.differences, notes: c.notes } };
    },
  },
];

export default tools;

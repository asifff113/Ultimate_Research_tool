// MCP tool: ask the library a question. The answer's sentences each carry the paper, page and quote behind them.

import { z } from "zod";
import { answerMarkdown, askInThread, createModel, ModelConfig, openLibrary, PROVIDERS, type AskScope } from "@urt/core";
import { pickLocalModel } from "../run.ts";
import type { McpTool } from "./index.ts";

const schema = z.object({
  question: z.string().min(1).describe("The question, in plain words"),
  collection: z.string().optional().describe("Only works of this collection (its sub-collections count)"),
  tag: z.string().optional().describe("Only works with this tag"),
  provider: z.string().optional().describe("A model provider on this computer (default ollama). Remote providers are refused here."),
  model: z.string().optional(),
  thread: z.string().optional().describe("The conversation id returned by an earlier call, for a follow-up question"),
});

const tools: McpTool[] = [
  {
    name: "urt_library_ask",
    title: "Ask the library",
    description: "Answers a question from the researcher's own library of papers. Every sentence of the answer is checked against a stored quote of the paper it cites; sentences that fail are listed apart, and the answer says so when the library does not answer. The question and the passages found go to a model on this computer.",
    schema,
    openWorld: false,
    async run(args, { workspace, say }) {
      const a = schema.parse(args);
      const provider = a.provider ?? "ollama";
      // The server has no way to know the user agreed to send text elsewhere, so only models on this computer are used.
      if (!PROVIDERS[provider]?.local) throw new Error(`"${provider}" is not on this computer. Use a local provider such as ollama.`);
      const model = createModel(ModelConfig.parse({ provider, name: a.model || (provider === "ollama" ? await pickLocalModel() : PROVIDERS[provider]!.example), temperature: 0 }));
      const lib = openLibrary(workspace);
      try {
        const scope: AskScope = { ...(a.collection ? { collection: a.collection } : {}), ...(a.tag ? { tag: a.tag } : {}) };
        const { thread, turn } = await askInThread(lib, a.question, { model, scope: a.thread ? undefined : scope, say, ...(a.thread ? { threadId: a.thread } : {}) });
        const lines = [turn.answer, ""];
        for (const c of turn.citations) lines.push(`[${c.n}] ${c.title}${c.year ? ` (${c.year})` : ""}, ${c.section}${c.page ? `, page ${c.page}` : ""}${c.basis === "abstract" ? " (abstract)" : ""}: "${c.quote}"`);
        if (turn.dropped.length) lines.push("", `${turn.dropped.length} sentence(s) left out: ${turn.dropped.map((d) => d.reason).join(", ")}.`);
        lines.push("", turn.coverage.summary, ...turn.notes);
        return { text: lines.join("\n"), structured: { thread: thread.id, found: turn.found, answer: turn.answer, markdown: answerMarkdown(turn), citations: turn.citations, dropped: turn.dropped, coverage: turn.coverage, runId: turn.runId } };
      } finally {
        lib.close();
      }
    },
  },
];

export default tools;

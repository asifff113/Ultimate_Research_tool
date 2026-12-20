// MCP: urt_evidence_ask searches for a question and reads every paper found; urt_evidence_get reads a saved answer.

import { z } from "zod";
import { EVIDENCE_SOURCES, ModelConfig, PROVIDERS, SOURCES, askEvidence, createModel, formatEvidence, listEvidence, readEvidence, summarizeRun, type Source } from "@urt/core";
import { pickLocalModel } from "../run.ts";
import type { McpTool } from "./index.ts";

const tools: McpTool[] = [
  {
    name: "urt_evidence_ask",
    title: "Answer a question from the papers",
    description: "Searches OpenAlex, PubMed and Europe PMC (or the databases you name) for the question, reads each paper's title and abstract with a model at temperature 0, and returns for each paper its verdict (supports, opposes, mixed, no finding, not relevant) with the quote that shows it, its study design and sample size, the papers dropped and why, and retracted papers listed apart. The summary (yes, no, mixed or too few studies) always comes with its counts and the rule. The search words go to the databases; the titles and abstracts go to the model, which is local (Ollama) unless you name a provider.",
    schema: z.object({
      question: z.string().describe("A question about an effect or link, for example \"Does spaced practice improve recall in school students?\""),
      queries: z.array(z.string()).optional().describe("The searches to run. Default: the question's content words."),
      sources: z.array(z.enum(SOURCES)).optional().describe(`Databases to search. Default: ${EVIDENCE_SOURCES.join(", ")}.`),
      crossref: z.boolean().optional().describe("Also ask Crossref about retraction notices (sends the papers' DOIs there)."),
      maxPapers: z.number().int().min(1).max(100).optional().describe("Papers to read (default 30)."),
      provider: z.string().optional().describe("Model provider (default ollama)."),
      model: z.string().optional().describe("Model name."),
    }),
    openWorld: true,
    async run(args, { workspace, say }) {
      const a = args as { question: string; queries?: string[]; sources?: Source[]; crossref?: boolean; maxPapers?: number; provider?: string; model?: string };
      const provider = a.provider ?? "ollama";
      const name = a.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
      const model = createModel(ModelConfig.parse({ provider, name, temperature: 0 }));
      const run = await askEvidence(workspace, { question: a.question, ...(a.queries?.length ? { queries: a.queries } : {}), ...(a.sources?.length ? { sources: a.sources } : {}), model, crossref: !!a.crossref, ...(a.maxPapers ? { maxPapers: a.maxPapers } : {}), say });
      const summary = summarizeRun(run);
      return { text: formatEvidence(run, summary), structured: { id: run.id, answer: summary.answer, counts: summary.counts, coverage: run.coverage, papers: run.papers.map((p) => ({ title: p.work.title, doi: p.work.doi, year: p.work.year, status: p.status, verdict: p.verdict, quote: p.quote, design: p.design, n: p.n, retracted: p.status === "retracted", note: p.note })) } };
    },
  },
  {
    name: "urt_evidence_get",
    title: "Read a saved evidence answer",
    description: "Lists the saved evidence answers of the workspace, or returns one with every paper's verdict, quote, design, sample size, the dropped and retracted papers, and the summary rule. Read only: it runs no model and no search.",
    schema: z.object({ id: z.string().optional().describe("An answer's id. Leave out to list them.") }),
    readOnly: true,
    async run(args, { workspace }) {
      const { id } = args as { id?: string };
      if (!id) {
        const list = listEvidence(workspace);
        return { text: list.length ? list.map((r) => `${r.id}: ${r.question} (${r.summary.answer}, ${r.papers} papers, ${r.date})`).join("\n") : "There are no saved evidence answers yet.", structured: { runs: list } };
      }
      const run = readEvidence(workspace, id);
      return { text: formatEvidence(run), structured: { run, summary: summarizeRun(run) } };
    },
  },
];

export default tools;

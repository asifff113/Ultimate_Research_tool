// MCP tools of the literature tool: search the scholarly databases, and find the papers around one paper.
// Only search words and paper ids leave the computer. Both are logged in the workspace's literature/search-log.jsonl.

import { join } from "node:path";
import { z } from "zod";
import { defaultSources, findRelated, RELATED_KINDS, resolveKey, searchCoverage, searchLiterature, seedFromId, SOURCES, type Work } from "@urt/core";
import type { McpTool } from "./index.ts";

const line = (w: Work) => `- ${w.title} (${w.authors.slice(0, 3).join(", ")}${w.authors.length > 3 ? " et al." : ""}, ${w.year || "n.d."}) ${w.doi ? `doi:${w.doi}` : w.id} [${w.sources.join(", ")}]${w.oaUrl || w.openAccess ? " open access" : ""}`;
const brief = (w: Work) => ({ id: w.id, title: w.title, authors: w.authors, year: w.year, venue: w.venue, doi: w.doi, citations: w.citations, sources: w.sources, openAccess: w.oaUrl || w.openAccess || "" });

const tools: McpTool[] = [
  {
    name: "urt_literature_search",
    title: "Search the literature",
    description: "Searches scholarly databases (OpenAlex, arXiv, PubMed, Europe PMC; Semantic Scholar only when the user saved a key or you name it) for a topic. Returns the merged works and which databases were searched, with counts. Only the search words are sent.",
    schema: z.object({
      topic: z.string().min(1).describe("Search words"),
      sources: z.array(z.enum(SOURCES)).optional().describe("Databases to search. Default: OpenAlex and arXiv, plus Semantic Scholar when the user has a key."),
      limit: z.number().int().min(1).max(50).optional().describe("Results per database (default 10)"),
    }),
    openWorld: true,
    async run(args, { workspace, say }) {
      const a = args as { topic: string; sources?: (typeof SOURCES)[number][]; limit?: number };
      const search = await searchLiterature({ topic: a.topic, sources: a.sources ?? defaultSources(), limit: a.limit ?? 10, folder: join(workspace, "literature"), say });
      const coverage = searchCoverage(search);
      return {
        text: [`${search.works.length} work(s) for “${a.topic}”.`, ...search.works.map(line), ...search.notes, coverage.line].join("\n"),
        structured: { works: search.works.map(brief), coverage, notes: search.notes },
      };
    },
  },
  {
    name: "urt_literature_related",
    title: "Related papers",
    description: "Finds what one paper cites (references), what cites it (citations) and what OpenAlex lists as related, each with why it appeared. With the user's Semantic Scholar key it adds recommendations and citing sentences. Only the paper's id is sent.",
    schema: z.object({
      id: z.string().min(1).describe("A DOI, arXiv id, PMID, PMCID or OpenAlex id, for example doi:10.1000/xyz"),
      kind: z.enum([...RELATED_KINDS, "all"]).optional().describe("references, citations, related, or all (default)"),
      limit: z.number().int().min(1).max(100).optional().describe("Most papers per kind (default 20)"),
    }),
    openWorld: true,
    async run(args, { workspace, say }) {
      const a = args as { id: string; kind?: (typeof RELATED_KINDS)[number] | "all"; limit?: number };
      const r = await findRelated([seedFromId(a.id)], {
        kinds: !a.kind || a.kind === "all" ? [...RELATED_KINDS] : [a.kind],
        limit: a.limit ?? 20,
        semanticScholar: !!resolveKey("SEMANTIC_SCHOLAR_API_KEY")?.trim(),
        folder: join(workspace, "literature"),
        say,
      });
      return {
        text: [`${r.items.length} related work(s) for ${a.id}.`, ...r.items.map((i) => `${line(i.work)}\n    ${i.why.map((w) => w.text.replace(/“[^”]*”/, "this paper")).join("; ")}${i.contexts[0] ? `\n    “${i.contexts[0]}”` : ""}`), ...r.notes].join("\n"),
        structured: { items: r.items.map((i) => ({ ...brief(i.work), why: i.why.map((w) => w.kind), contexts: i.contexts })), notes: r.notes, sources: r.sources },
      };
    },
  },
];

export default tools;

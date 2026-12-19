// MCP tools of the library: search, read one work, add one. Read-mostly: removing works stays in the screen
// and the command. The library is the workspace's, the same one the screen and `urt library` use.

import { z } from "zod";
import { importBibtex, lookupRecord, openLibrary, type Library } from "@urt/core";
import type { McpTool } from "./index.ts";

const summary = (lib: Library, id: number) => {
  const w = lib.getWork(id)!;
  return { id: w.id, citekey: w.citekey, title: w.title, authors: w.authors, year: w.year, venue: w.venue, doi: w.doi, arxiv: w.arxiv, pmcid: w.pmcid, retracted: w.retracted, tags: lib.tagsOf(id), hasFullText: lib.listFiles(id).some((f) => f.parsed) };
};

async function withLib<T>(workspace: string, fn: (lib: Library) => T | Promise<T>): Promise<T> {
  const lib = openLibrary(workspace);
  try {
    return await fn(lib);
  } finally {
    lib.close();
  }
}

const tools: McpTool[] = [
  {
    name: "urt_library_search",
    title: "Search the library",
    description:
      "Searches the researcher's own library. 'works' matches words in titles, authors, venue and abstracts; 'fulltext' returns paragraphs of stored full text that contain every word, with the page, the passage id and the licence recorded for the file. Full text without a recorded licence is returned only when includeUnlicensed is true; otherwise only its location is given, and an answer must rest on the abstract.",
    schema: z.object({
      query: z.string().min(1).describe("Words that must all appear"),
      mode: z.enum(["works", "fulltext", "both"]).optional().describe("Default both"),
      tag: z.string().optional(),
      year: z.number().int().optional(),
      limit: z.number().int().min(1).max(50).optional().describe("Most results of each kind (default 10)"),
      includeUnlicensed: z.boolean().optional().describe("Return full-text paragraphs that have no recorded licence (default false)"),
    }),
    readOnly: true,
    run: async (raw, { workspace }) => {
      const a = raw as { query: string; mode?: "works" | "fulltext" | "both"; tag?: string; year?: number; limit?: number; includeUnlicensed?: boolean };
      const limit = a.limit ?? 10;
      return withLib(workspace, (lib) => {
        const mode = a.mode ?? "both";
        const works = mode === "fulltext" ? [] : lib.listWorks({ text: a.query, tag: a.tag, year: a.year, limit }).map((w) => summary(lib, w.id));
        const hits =
          mode === "works"
            ? []
            : lib.searchText(a.query, { limit }).map((h) => {
                const quotable = !!h.license;
                return { workId: h.workId, title: lib.getWork(h.workId)?.title ?? "", passage: h.passage, section: h.section, page: h.page, license: h.license, source: h.source, text: quotable || a.includeUnlicensed ? h.text : "", textWithheld: !quotable && !a.includeUnlicensed };
              });
        const lines = [
          ...works.map((w) => `[${w.id}] ${w.title} (${w.authors.slice(0, 2).join(", ")}${w.authors.length > 2 ? " et al." : ""}, ${w.year})${w.hasFullText ? " · full text" : ""}`),
          ...hits.map((h) => `[${h.workId}] ${h.title} · ${h.section || "text"}${h.page ? `, page ${h.page}` : ""} · ${h.passage}${h.license ? ` · ${h.license}` : " · no licence recorded"}${h.textWithheld ? "\n  (text withheld: no licence recorded for this file)" : `\n  ${h.text}`}`),
        ];
        const text = lines.length ? lines.join("\n") : "Not in your library: no work or stored full text has all of those words. (Only your own library was searched, not the literature.)";
        return { text, structured: { works, hits } };
      });
    },
  },
  {
    name: "urt_library_get",
    title: "Read one work of the library",
    description: "One work of the researcher's library with its abstract, source, licence, files, tags, collections, notes and decisions (with their quotes and whether each quote was found in the text).",
    schema: z.object({ id: z.number().int().min(1).describe("The work's number in the library (see urt_library_search)") }),
    readOnly: true,
    run: async (raw, { workspace }) => {
      const { id } = raw as { id: number };
      return withLib(workspace, (lib) => {
        const w = lib.getWork(id);
        if (!w) throw new Error(`Not in your library: there is no work number ${id}.`);
        const files = lib.listFiles(id).map((f) => ({ id: f.id, name: f.name, kind: f.kind, parsed: f.parsed, source: f.source, fetchedAt: f.fetchedAt, license: f.license, licenseUrl: f.licenseUrl }));
        const notes = lib.listNotes(id).map((n) => ({ text: n.text, created: n.created }));
        const decisions = lib.listDecisions({ workId: id, history: true }).map((d) => ({ stage: d.stage, reviewer: d.reviewer, decision: d.decision, reason: d.reason, quote: d.quote, quoteFound: d.grounded, created: d.created }));
        const tags = lib.tagsOf(id);
        const collections = lib.collectionsOf(id).map((c) => c.path);
        const text = [
          `${w.title}\n${w.authors.join(", ")} · ${w.year}${w.venue ? ` · ${w.venue}` : ""}${w.doi ? ` · doi ${w.doi}` : ""}${w.removed ? "\nRemoved from the library." : ""}`,
          `Source: ${w.source || "unknown"}${w.fetchedAt ? ` (${w.fetchedAt.slice(0, 10)})` : ""} · licence: ${w.license || "not recorded"}`,
          w.abstract ? `Abstract: ${w.abstract}` : "No abstract stored.",
          files.length ? `Files: ${files.map((f) => `${f.name} (${f.parsed ? "text read" : "no text"}, licence ${f.license || "not recorded"})`).join("; ")}` : "No files.",
          tags.length ? `Tags: ${tags.join(", ")}` : "",
          collections.length ? `Collections: ${collections.join(", ")}` : "",
          ...notes.map((n) => `Note: ${n.text}`),
          ...decisions.map((d) => `Decision at ${d.stage} by ${d.reviewer}: ${d.decision}${d.reason ? ` — ${d.reason}` : ""}${d.quote ? ` ("${d.quote}"${d.quoteFound === false ? ", quote NOT found in the text" : ""})` : ""}`),
        ].filter(Boolean);
        return { text: text.join("\n"), structured: { work: w, files, tags, collections, notes, decisions } };
      });
    },
  },
  {
    name: "urt_library_add",
    title: "Add a work to the library",
    description: "Adds a work by DOI (looked up in OpenAlex), by arXiv id (looked up in arXiv) or from a BibTeX string. A DOI or arXiv id is sent to that service; a BibTeX string is read on this computer. A work already in the library is merged, not duplicated.",
    schema: z.object({
      doi: z.string().optional(),
      arxiv: z.string().optional(),
      bibtex: z.string().optional().describe("One or more BibTeX entries"),
      tag: z.string().optional().describe("A tag to put on what is added"),
    }),
    openWorld: true,
    run: async (raw, { workspace, say }) => {
      const a = raw as { doi?: string; arxiv?: string; bibtex?: string; tag?: string };
      if (!a.doi && !a.arxiv && !a.bibtex?.trim()) throw new Error("Give a DOI, an arXiv id or a BibTeX string.");
      return withLib(workspace, async (lib) => {
        if (a.bibtex?.trim()) {
          const r = await importBibtex(lib, a.bibtex, { tags: a.tag ? [a.tag] : [] });
          const works = r.ids.map((id) => summary(lib, id));
          return { text: `BibTeX: ${r.found} found, ${r.added} added, ${r.merged} already there or merged, ${r.skipped} skipped.${r.notes.length ? `\n${r.notes.join("\n")}` : ""}`, structured: { added: r.added, merged: r.merged, skipped: r.skipped, works } };
        }
        say(a.doi ? `Looking up ${a.doi} in OpenAlex` : `Looking up ${a.arxiv} in arXiv`);
        const record = await lookupRecord({ doi: a.doi, arxiv: a.arxiv });
        if (!record) throw new Error(`Not found: ${a.doi ?? a.arxiv} is not known to ${a.doi ? "OpenAlex" : "arXiv"} (searched today). Nothing was added.`);
        const r = lib.addWork({ ...record, source: record.sources[0] ?? "lookup" }, { source: record.sources[0] ?? "lookup" });
        if (a.tag) lib.addTag(r.id, a.tag);
        return { text: `${r.status === "added" ? "Added" : r.status === "restored" ? "Restored" : "Already in the library"}: [${r.id}] ${r.work.title}`, structured: { status: r.status, work: summary(lib, r.id) } };
      });
    },
  },
];

export default tools;

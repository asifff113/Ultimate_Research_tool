// Paper reader: /api/reader/*. The open document lives in memory only.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { existsSync } from "node:fs";
import { askDocument, comparePapers, comparisonCsv, comparisonMarkdown, EXPLAIN_LEVELS, explainPassage, explanationMarkdown, libraryPaths, MAX_PAPERS, openDocument, openLibrary, readingMarkdown, summarizeDocument, type Answer, type Comparison, type CompareInput, type ExplainLevel, type Explanation, type ReadableDocument, type Reading } from "@urt/core";
import { whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const readerRoutes: RouteFactory = (s) => {
  const { modelFrom } = paperHelpers(s);
  // `shelf` holds the papers opened in this session (up to five), so two to five can be compared.
  const reader: { doc?: ReadableDocument; summary?: Reading; answers: Answer[]; explanations: Explanation[]; comparison?: Comparison; shelf: ReadableDocument[] } = { answers: [], explanations: [], shelf: [] };
  // Grounded tools run at temperature 0.
  const grounded = (choice: ModelChoice) => modelFrom({ ...choice, temperature: 0 } as ModelChoice, undefined, "reading");
  /** The works of the library, if there is one (it is not created just to be listed). */
  const libraryWorks = () => {
    if (!existsSync(libraryPaths(s.workspace).db)) return [];
    const lib = openLibrary(s.workspace);
    try {
      return lib.listWorks().map((w) => ({ id: w.id, title: w.title, year: w.year, text: lib.documentsOf(w.id).length > 0 }));
    } finally {
      lib.close();
    }
  };
  const readerView = () => ({
    document: reader.doc ? { name: reader.doc.name, title: reader.doc.title, count: reader.doc.passages.length, pages: Math.max(0, ...reader.doc.passages.map((p) => p.page)) } : null,
    summary: reader.summary ?? null,
    answers: reader.answers,
    explanations: reader.explanations,
    comparison: reader.comparison ?? null,
    shelf: reader.shelf.map((d) => ({ name: d.name, title: d.title, current: d === reader.doc })),
    works: libraryWorks(),
    levels: EXPLAIN_LEVELS,
    maxPapers: MAX_PAPERS,
    // Only the passages that are quoted, so a long book does not travel to the page on every refresh.
    passages: Object.fromEntries([...(reader.summary?.points ?? []), ...reader.answers.flatMap((a) => a.points), ...reader.explanations.flatMap((e) => [...e.paper, ...e.symbols.flatMap((x) => (x.defined ? [x.defined] : []))])].map((x) => [x.passage, reader.doc?.passages.find((p) => p.id === x.passage)?.text ?? ""])),
  });

  return async ({ req, res, url, route, json, busy, download }) => {
    if (route === "GET state") {
      s.send(res, 200, readerView());
      return true;
    }
    if (route === "POST open") {
      if (busy()) return true;
      const name = basename(url.searchParams.get("name") || "paper.pdf");
      if (!/\.(pdf|md|txt|tex)$/i.test(name)) throw new Error("Use a PDF, Markdown, text or LaTeX file.");
      const tmp = mkdtempSync(join(tmpdir(), "urt-read-"));
      try {
        const file = join(tmp, name);
        writeFileSync(file, await s.readRaw(req));
        const doc = await openDocument(file, name);
        Object.assign(reader, { doc, summary: undefined, answers: [], explanations: [] });
        reader.shelf = [...reader.shelf.filter((d) => d.name !== doc.name), doc].slice(-MAX_PAPERS);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      s.send(res, 200, readerView());
      return true;
    }
    if (route === "POST summary" || route === "POST ask") {
      if (busy()) return true;
      const b = await json<{ question?: string; useModel?: boolean; model?: ModelChoice }>();
      const doc = reader.doc;
      if (!doc) throw new Error("Open a paper first.");
      if (route === "POST ask" && !b.question?.trim()) throw new Error("Type a question.");
      const model = b.useModel ? modelFrom(b.model!, undefined, "reading") : undefined;
      s.startJob("reading", async (say) => {
        if (model) say(whereItRuns(model).replace("the paper's text", "passages of the paper"));
        if (route === "POST ask") {
          const answer = await askDocument(doc, b.question!, model, say);
          if (reader.doc === doc) reader.answers.unshift(answer);
        } else {
          const summary = await summarizeDocument(doc, model, say);
          if (reader.doc === doc) reader.summary = summary;
        }
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "GET passages") {
      s.send(res, 200, { passages: reader.doc?.passages ?? [] });
      return true;
    }
    if (route === "POST use") {
      const { name } = await json<{ name?: string }>();
      const doc = reader.shelf.find((d) => d.name === name);
      if (!doc) throw new Error("That paper is not open any more.");
      if (doc !== reader.doc) Object.assign(reader, { doc, summary: undefined, answers: [], explanations: [] });
      s.send(res, 200, readerView());
      return true;
    }
    if (route === "POST explain") {
      if (busy()) return true;
      const b = await json<{ target?: string; level?: string; useModel?: boolean; model?: ModelChoice }>();
      const doc = reader.doc;
      if (!doc) throw new Error("Open a paper first.");
      if (!b.target?.trim()) throw new Error("Choose a passage or select some text to explain.");
      const level = (b.level || "plain") as ExplainLevel;
      if (!EXPLAIN_LEVELS.includes(level)) throw new Error("Choose a level: plain, student or expert.");
      const model = b.useModel ? grounded(b.model!) : undefined;
      s.startJob("reading", async (say) => {
        if (model) say(whereItRuns(model).replace("the paper's text", "passages of the paper"));
        const explanation = await explainPassage(doc, b.target!, { level, model, say });
        if (reader.doc === doc) reader.explanations.unshift(explanation);
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST compare") {
      if (busy()) return true;
      const b = await json<{ docs?: string[]; works?: number[]; aspects?: string[]; useModel?: boolean; model?: ModelChoice }>();
      const inputs: CompareInput[] = [...(b.docs ?? []).map((name) => reader.shelf.find((d) => d.name === name) ?? null), ...(b.works ?? []).map((workId) => ({ workId }))].map((x) => {
        if (!x) throw new Error("One of the papers is not open any more.");
        return x;
      });
      if (inputs.length < 2 || inputs.length > MAX_PAPERS) throw new Error(`Choose 2 to ${MAX_PAPERS} papers to compare.`);
      const model = b.useModel ? grounded(b.model!) : undefined;
      s.startJob("reading", async (say) => {
        if (model) say(whereItRuns(model).replace("the paper's text", "passages of the papers"));
        const lib = (b.works ?? []).length ? openLibrary(s.workspace) : undefined;
        try {
          reader.comparison = await comparePapers(inputs, { aspects: b.aspects, model, library: lib, say });
        } finally {
          lib?.close();
        }
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "GET compare.md" && reader.comparison) {
      download("comparison.md", "text/markdown; charset=utf-8", comparisonMarkdown(reader.comparison));
      return true;
    }
    if (route === "GET compare.csv" && reader.comparison) {
      download("comparison.csv", "text/csv; charset=utf-8", comparisonCsv(reader.comparison));
      return true;
    }
    if (route === "GET explain.md" && reader.doc && reader.explanations[0]) {
      download("explanation.md", "text/markdown; charset=utf-8", explanationMarkdown(reader.doc, reader.explanations[0]));
      return true;
    }
    if (route === "GET summary.md" && reader.doc && reader.summary) {
      download("summary.md", "text/markdown; charset=utf-8", readingMarkdown(reader.doc, reader.summary));
      return true;
    }
    return false;
  };
};

export default readerRoutes;

// Paper reader: /api/reader/*. The open document lives in memory only.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { askDocument, openDocument, readingMarkdown, summarizeDocument, type Answer, type ReadableDocument, type Reading } from "@urt/core";
import { whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const readerRoutes: RouteFactory = (s) => {
  const { modelFrom } = paperHelpers(s);
  const reader: { doc?: ReadableDocument; summary?: Reading; answers: Answer[] } = { answers: [] };
  const readerView = () => ({
    document: reader.doc ? { name: reader.doc.name, title: reader.doc.title, count: reader.doc.passages.length, pages: Math.max(0, ...reader.doc.passages.map((p) => p.page)) } : null,
    summary: reader.summary ?? null,
    answers: reader.answers,
    // Only the passages that are quoted, so a long book does not travel to the page on every refresh.
    passages: Object.fromEntries([...(reader.summary?.points ?? []), ...reader.answers.flatMap((a) => a.points)].map((x) => [x.passage, reader.doc?.passages.find((p) => p.id === x.passage)?.text ?? ""])),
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
        Object.assign(reader, { doc, summary: undefined, answers: [] });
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
    if (route === "GET summary.md" && reader.doc && reader.summary) {
      download("summary.md", "text/markdown; charset=utf-8", readingMarkdown(reader.doc, reader.summary));
      return true;
    }
    return false;
  };
};

export default readerRoutes;

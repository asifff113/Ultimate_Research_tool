// Server routes of the research tools, under /api/<tool>/. Each tool opens a paper from the workspace or
// pasted text, runs as the page's one job when it needs a model or the network, and keeps its result here.

import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { z } from "zod";
import { basename, join } from "node:path";
import { appendLog, createModel, loadProject, ModelConfig, paperFromProject, paperFromText, reviewPaper, saveReview, readReview, reviewMarkdown, openDocument, summarizeDocument, askDocument, readingMarkdown, type ReadableDocument, type Reading, type Answer,
  searchLiterature, readReadingList, addToReadingList, updateReadingItem, addToBib, toBibtex, citeKey, readState, writeState, resolveKey, Search, type Source,
  createSession, openSession, updatePoint, mergeUp, draftResponses, savePlan, sessionFile, letterMarkdown, letterDocx, progress, targetStatus, type Paper, type Review } from "@urt/core";
import { whereItRuns, newProjectDir } from "./run.ts";

export interface ToolServer {
  workspace: string;
  job: { running: boolean };
  startJob(kind: string, work: (say: (s: string) => void) => Promise<unknown>): void;
  send(res: ServerResponse, status: number, body: unknown, type?: string): void;
  readBody(req: IncomingMessage): Promise<string>;
  readRaw(req: IncomingMessage): Promise<Buffer>;
  /** The papers of the workspace. */
  projects(): { dir: string; title: string; hasDraft: boolean }[];
}

export interface ModelChoice {
  provider: string;
  name: string;
  baseUrl?: string;
  command?: string;
}

/** Which paper a tool works on: one from the workspace, or text pasted into the page. */
export interface PaperChoice {
  dir?: string;
  text?: string;
  title?: string;
}

export function toolRoutes(s: ToolServer) {
  const known = (dir: string | undefined) => {
    if (dir && !s.projects().some((p) => p.dir === dir)) throw new Error("Unknown paper.");
    return dir;
  };
  const openPaper = (choice: PaperChoice): Paper => (known(choice.dir) ? paperFromProject(choice.dir!) : paperFromText(choice.text ?? "", choice.title));
  /** The chosen model; calls made about a paper of the workspace are logged with it. */
  const modelFrom = (choice: ModelChoice, dir: string | undefined, action: string) => {
    if (!choice?.name) throw new Error("Choose a model.");
    const cfg = ModelConfig.parse(choice);
    return createModel(cfg, dir ? (info) => appendLog(dir, { action, ...info, kind: "review" }) : undefined);
  };

  const state: { review?: { review: Review; dir?: string }; response?: string } = {};

  /** The document open in the reader; it lives in memory only. */
  const reader: { doc?: ReadableDocument; summary?: Reading; answers: Answer[] } = { answers: [] };
  const readerView = () => ({
    document: reader.doc ? { name: reader.doc.name, title: reader.doc.title, count: reader.doc.passages.length, pages: Math.max(0, ...reader.doc.passages.map((p) => p.page)) } : null,
    summary: reader.summary ?? null,
    answers: reader.answers,
    // Only the passages that are quoted, so a long book does not travel to the page on every refresh.
    passages: Object.fromEntries([...(reader.summary?.points ?? []), ...reader.answers.flatMap((a) => a.points)].map((x) => [x.passage, reader.doc?.passages.find((p) => p.id === x.passage)?.text ?? ""])),
  });

  const responsesDir = join(s.workspace, "responses");
  /** Every response to reviewers: saved with a paper, or in its own folder. */
  const sessions = () =>
    [...s.projects().map((p) => p.dir), ...(existsSync(responsesDir) ? readdirSync(responsesDir).map((n) => join(responsesDir, n)) : [])]
      .filter((folder) => existsSync(sessionFile(folder)))
      .flatMap((folder) => {
        try {
          const { plan } = openSession(folder);
          return [{ folder, title: plan.title, updated: plan.updatedAt, ...progress(plan) }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.updated.localeCompare(a.updated));
  const sessionView = (folder: string) => {
    const { plan, paper } = openSession(folder);
    return { folder, title: plan.title, progress: progress(plan), points: plan.points.map((p) => ({ ...p, status: targetStatus(paper, p) })), paperAvailable: !!paper };
  };
  const openFolder = () => {
    if (!state.response || !sessions().some((x) => x.folder === state.response)) throw new Error("Open a response first.");
    return state.response;
  };

  /** Returns true when the request was for a tool. */
  return async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const [, api, tool, ...rest] = url.pathname.split("/");
    if (api !== "api" || !["reviewer", "rebuttal", "literature", "reader"].includes(tool ?? "")) return false;
    const route = `${req.method} ${rest.join("/")}`;
    const json = async <T>() => JSON.parse((await s.readBody(req)) || "{}") as T;
    const busy = () => {
      if (!s.job.running) return false;
      s.send(res, 409, { error: "Something is already running." });
      return true;
    };
    const download = (name: string, type: string, body: string | Buffer) => {
      res.writeHead(200, { "content-type": type, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" });
      res.end(body);
    };

    // ---------- reviewer simulation ----------
    if (tool === "reviewer") {
      if (route === "GET result") {
        const dir = known(url.searchParams.get("dir") ?? undefined);
        const saved = dir ? readReview(dir) : null;
        s.send(res, 200, dir ? { review: saved, dir } : (state.review ?? { review: null }));
        return true;
      }
      if (route === "POST run") {
        if (busy()) return true;
        const b = await json<PaperChoice & { useModel?: boolean; model?: ModelChoice }>();
        const paper = openPaper(b);
        if (b.dir) loadProject(b.dir);
        const model = b.useModel ? modelFrom(b.model!, b.dir, "review") : undefined;
        state.review = undefined;
        s.startJob("review", async (say) => {
          if (model) say(whereItRuns(model));
          const review = await reviewPaper(paper, model, say);
          state.review = { review, dir: b.dir };
          if (b.dir) saveReview(b.dir, review);
        });
        s.send(res, 202, { ok: true });
        return true;
      }
      if (route === "GET review.md" && state.review) {
        download("review.md", "text/markdown; charset=utf-8", reviewMarkdown(state.review.review));
        return true;
      }
    }

    // ---------- response to reviewers ----------
    if (tool === "rebuttal") {
      const current = () => ({ sessions: sessions(), open: state.response && sessions().some((x) => x.folder === state.response) ? sessionView(state.response) : null });
      if (route === "GET state") {
        s.send(res, 200, current());
        return true;
      }
      if (route === "POST open") {
        const { folder } = await json<{ folder: string | null }>();
        if (folder && !sessions().some((x) => x.folder === folder)) throw new Error("Unknown response.");
        state.response = folder ?? undefined;
        s.send(res, 200, current());
        return true;
      }
      if (route === "POST create") {
        if (busy()) return true;
        const b = await json<PaperChoice & { reviews: string; fresh?: boolean }>();
        if (!b.reviews?.trim()) throw new Error("Paste the reviews first.");
        if (known(b.dir)) {
          createSession(b.dir!, b.reviews, { fresh: b.fresh });
          state.response = b.dir;
        } else {
          openPaper(b); // a clear error before a folder is made
          const folder = newProjectDir(responsesDir, b.title || openPaper(b).title);
          createSession(folder, b.reviews, { pasted: b.text, title: b.title });
          state.response = folder;
        }
        s.send(res, 200, current());
        return true;
      }
      if (route === "PUT point") {
        if (busy()) return true;
        const { id, ...patch } = await json<{ id: string } & Record<string, unknown>>();
        updatePoint(openFolder(), id, patch);
        s.send(res, 200, current());
        return true;
      }
      if (route === "POST merge") {
        if (busy()) return true;
        const { id } = await json<{ id: string }>();
        mergeUp(openFolder(), id);
        s.send(res, 200, current());
        return true;
      }
      if (route === "POST draft") {
        if (busy()) return true;
        const b = await json<{ id?: string; model: ModelChoice }>();
        const folder = openFolder();
        const session = openSession(folder);
        if (!session.paper) throw new Error("The paper of this response cannot be opened any more.");
        const model = modelFrom(b.model, s.projects().some((p) => p.dir === folder) ? folder : undefined, "response");
        s.startJob("response", async (say) => {
          say(whereItRuns(model));
          const r = await draftResponses(session.paper!, session.plan, model, { only: b.id, say });
          savePlan(sessionFile(folder), session.plan);
          if (r.rejected.length) say(`Not drafted: ${r.rejected.join("; ")}`);
          if (!r.drafted && r.rejected.length) throw new Error(`No answer could be drafted. ${r.rejected.join("; ")}`);
        });
        s.send(res, 202, { ok: true });
        return true;
      }
      if (route === "GET letter.md" || route === "GET letter.docx") {
        const { plan } = openSession(openFolder());
        if (route.endsWith(".md")) download("response-letter.md", "text/markdown; charset=utf-8", letterMarkdown(plan));
        else download("response-letter.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", await letterDocx(plan));
        return true;
      }
    }

    // ---------- literature search ----------
    if (tool === "literature") {
      const folder = join(s.workspace, "literature");
      const lastFile = join(folder, "last-search.json");
      const current = () => ({ search: readState(lastFile, Search), reading: readReadingList(folder), openalexKey: !!resolveKey("OPENALEX_API_KEY") });
      const pick = (ids: string[]) => {
        const all = [...(readState(lastFile, Search)?.works ?? []), ...readReadingList(folder).items.map((i) => i.work)];
        const found = ids.map((id) => all.find((w) => w.id === id)).filter((w): w is NonNullable<typeof w> => !!w);
        if (!found.length) throw new Error("Tick some works first.");
        return found;
      };
      if (route === "GET state") {
        s.send(res, 200, current());
        return true;
      }
      if (route === "POST search") {
        if (busy()) return true;
        const b = await json<{ topic?: string; dir?: string; fromClaims?: boolean; sources?: Source[]; useModel?: boolean; model?: ModelChoice }>();
        const dir = known(b.dir);
        if (b.fromClaims && !dir) throw new Error("Choose a paper.");
        if (!b.fromClaims && !b.topic?.trim()) throw new Error("Type what you want to search for.");
        const sources = z.array(z.enum(["openalex", "arxiv"])).parse(b.sources ?? ["openalex", "arxiv"]);
        const model = b.useModel ? modelFrom(b.model!, dir, "literature themes") : undefined;
        s.startJob("literature", async (say) => {
          if (model) say(whereItRuns(model).replace("the paper's text", "the titles of the results"));
          writeState(lastFile, await searchLiterature({ topic: b.topic, project: dir, fromClaims: b.fromClaims, sources, model, say }));
        });
        s.send(res, 202, { ok: true });
        return true;
      }
      if (route === "POST keep") {
        const { ids } = await json<{ ids: string[] }>();
        const added = addToReadingList(folder, pick(ids));
        s.send(res, 200, { ...current(), added });
        return true;
      }
      if (route === "PUT item") {
        const b = await json<{ ids: string[]; read?: boolean; note?: string; remove?: boolean }>();
        for (const id of b.ids ?? []) updateReadingItem(folder, id, { read: b.read, note: b.note, remove: b.remove });
        s.send(res, 200, current());
        return true;
      }
      if (route === "POST bib") {
        const { ids, dir } = await json<{ ids: string[]; dir: string }>();
        if (!known(dir)) throw new Error("Choose a paper.");
        const r = addToBib(dir, pick(ids));
        s.send(res, 200, { ...current(), ...r });
        return true;
      }
      if (route === "GET reading.bib") {
        const taken = new Set<string>();
        const entries = readReadingList(folder).items.map(({ work }) => {
          const key = citeKey(work, taken);
          taken.add(key);
          return toBibtex(work, key);
        });
        download("reading-list.bib", "text/plain; charset=utf-8", `${entries.join("\n\n")}\n`);
        return true;
      }
    }

    // ---------- paper reader ----------
    if (tool === "reader") {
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
    }

    s.send(res, 404, { error: "not found" });
    return true;
  };
}

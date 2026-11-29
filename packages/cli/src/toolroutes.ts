// Server routes of the research tools, under /api/<tool>/. Each tool opens a paper from the workspace or
// pasted text, runs as the page's one job when it needs a model or the network, and keeps its result here.

import type { IncomingMessage, ServerResponse } from "node:http";
import { appendLog, createModel, loadProject, ModelConfig, paperFromProject, paperFromText, reviewPaper, saveReview, readReview, reviewMarkdown, type Paper, type Review } from "@urt/core";
import { whereItRuns } from "./run.ts";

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

  const state: { review?: { review: Review; dir?: string } } = {};

  /** Returns true when the request was for a tool. */
  return async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const [, api, tool, ...rest] = url.pathname.split("/");
    if (api !== "api" || !["reviewer"].includes(tool ?? "")) return false;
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

    s.send(res, 404, { error: "not found" });
    return true;
  };
}

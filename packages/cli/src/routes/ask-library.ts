// Ask your library: /api/ask-library/*. The conversations are files in <workspace>/library/threads/; a question
// runs as the page's one job and its answer is saved in the conversation, which the page then loads.

import { answerMarkdown, answerReport, askInThread, createModel, deleteThread, listThreads, loadThread, ModelConfig, openLibrary, type AskScope } from "@urt/core";
import { whereItRuns } from "../run.ts";
import type { ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const askLibraryRoutes: RouteFactory = (s) => {
  /** Opens the workspace's library for one request. */
  const withLibrary = async <T>(work: (lib: ReturnType<typeof openLibrary>) => Promise<T> | T): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await work(lib);
    } finally {
      lib.close();
    }
  };

  return async ({ res, url, route, json, busy, download }) => {
    if (route === "GET state") {
      s.send(res, 200, await withLibrary((lib) => ({
        threads: listThreads(lib),
        collections: lib.listCollections().map((c) => ({ id: c.id, path: c.path, works: c.works })),
        tags: lib.listTags(),
        works: lib.listWorks({ sort: "title" }).map((w) => ({ id: w.id, title: w.title, year: w.year })),
      })));
      return true;
    }
    if (route === "GET thread") {
      const id = url.searchParams.get("id") ?? "";
      const thread = await withLibrary((lib) => loadThread(lib, id));
      if (!thread) throw new Error("Unknown conversation.");
      s.send(res, 200, { thread });
      return true;
    }
    if (route === "POST ask") {
      if (busy()) return true;
      const b = await json<{ question?: string; thread?: string; scope?: AskScope; model?: ModelChoice; open?: boolean }>();
      if (!b.question?.trim()) throw new Error("Type a question.");
      if (!b.model?.name) throw new Error("Choose a model.");
      // Temperature 0: the same question gets the same answer.
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      const scope: AskScope = {
        ...(b.scope?.collection !== undefined && b.scope.collection !== "" ? { collection: b.scope.collection } : {}),
        ...(b.scope?.tag ? { tag: b.scope.tag } : {}),
        ...(b.scope?.works?.length ? { works: b.scope.works.map(Number).filter(Number.isInteger) } : {}),
      };
      s.startJob("ask-library", async (say) => {
        say(whereItRuns(model).replace("the paper's text", "your question and the passages found"));
        await withLibrary((lib) => askInThread(lib, b.question!, { model, say, licensed: b.open ? "open" : "recorded", ...(b.thread ? { threadId: b.thread } : { scope }) }));
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST delete") {
      const b = await json<{ thread?: string }>();
      await withLibrary((lib) => deleteThread(lib, b.thread ?? ""));
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "GET answer.md") {
      const id = url.searchParams.get("thread") ?? "";
      const n = Number(url.searchParams.get("turn"));
      const turn = await withLibrary((lib) => loadThread(lib, id)?.turns[n]);
      if (!turn) throw new Error("Unknown answer.");
      download("answer.md", "text/markdown; charset=utf-8", url.searchParams.get("citekeys") ? answerMarkdown(turn) : answerReport(turn));
      return true;
    }
    return false;
  };
};

export default askLibraryRoutes;

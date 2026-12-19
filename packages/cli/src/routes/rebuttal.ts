// Response to reviewers: /api/rebuttal/*. A response is saved with a paper of the workspace, or in its own
// folder under responses/.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createSession, draftResponses, letterDocx, letterMarkdown, mergeUp, openSession, progress, savePlan, sessionFile, targetStatus, updatePoint } from "@urt/core";
import { newProjectDir, whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice, type PaperChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const rebuttalRoutes: RouteFactory = (s) => {
  const { known, openPaper, modelFrom } = paperHelpers(s);
  const state: { response?: string } = {};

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
  const current = () => ({ sessions: sessions(), open: state.response && sessions().some((x) => x.folder === state.response) ? sessionView(state.response) : null });

  return async ({ route, json, busy, download, res }) => {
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
    return false;
  };
};

export default rebuttalRoutes;

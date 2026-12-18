// Reviewer simulation: /api/reviewer/*. The result of the last run is kept in memory, and with a paper of
// the workspace also saved beside it.

import { loadProject, readReview, reviewMarkdown, reviewPaper, saveReview, type Review } from "@urt/core";
import { whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice, type PaperChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const reviewerRoutes: RouteFactory = (s) => {
  const { known, openPaper, modelFrom } = paperHelpers(s);
  const state: { review?: { review: Review; dir?: string } } = {};

  return async ({ res, url, route, json, busy, download }) => {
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
    return false;
  };
};

export default reviewerRoutes;

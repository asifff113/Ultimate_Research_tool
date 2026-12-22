import { join } from "node:path";
import {
  createModel, listReviews, ModelConfig, newReview, ReviewStage, reviewFiles, reviewStatus, runReviewStage,
} from "@urt/core";
import { z } from "zod";
import type { RouteFactory } from "./index.ts";

const RunBody = z.object({
  id: z.string(), stage: ReviewStage, records: z.unknown().optional(), online: z.boolean().optional(),
  acceptMissing: z.boolean().optional(), restart: z.boolean().optional(), model: ModelConfig.optional(),
});

const routes: RouteFactory = (s) => async ({ route, res, json, url, download, busy }) => {
  const id = url.searchParams.get("id");
  if (route === "GET state") {
    s.send(res, 200, { reviews: listReviews(s.workspace), review: id ? reviewStatus(s.workspace, id) : null });
    return true;
  }
  if (route === "POST new") {
    s.send(res, 200, newReview(s.workspace, await json<unknown>()));
    return true;
  }
  if (route === "POST run") {
    if (busy()) return true;
    const body = RunBody.parse(await json<unknown>());
    const config = body.stage === "extraction" && body.model ? { ...body.model, temperature: 0 } : body.model;
    const model = config && (body.stage === "extraction" || body.stage === "draft") ? createModel(config) : undefined;
    s.startJob("review-workflow", async (say) => {
      const event = await runReviewStage(s.workspace, body.id, body.stage, {
        ...body, model, temperature: config?.provider === "anthropic" ? null : config?.temperature, say,
      });
      say(event.detail);
    });
    s.send(res, 202, { ok: true });
    return true;
  }
  if (route === "GET export" && id) {
    const name = url.searchParams.get("file") ?? "methods.md";
    const files = reviewFiles(s.workspace, id);
    if (!Object.hasOwn(files, name)) return false;
    const { type, body } = files[name]!;
    download(name, type + "; charset=utf-8", body);
    return true;
  }
  if (route === "GET paper" && id) {
    const stage = reviewStatus(s.workspace, id).stages.find((s) => s.id === "draft" && s.status === "done");
    const paper = stage?.event?.paper;
    if (!paper) return false;
    s.send(res, 200, { dir: join(s.workspace, paper) });
    return true;
  }
  return false;
};

export default routes;

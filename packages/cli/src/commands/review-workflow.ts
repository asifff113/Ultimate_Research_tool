import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createModel, exportReview, listReviews, ModelConfig, newReview, ReviewStage, reviewStatus, runReviewStage } from "@urt/core";
import type { Command } from "./index.ts";

const readJson = (file: string) => JSON.parse(readFileSync(resolve(file), "utf8")) as unknown;
const needed = (value: string | undefined, message: string) => {
  if (!value) throw new Error(message);
  return value;
};

const command: Command = {
  names: ["review-workflow"],
  order: 240,
  options: {
    protocol: { type: "string" }, records: { type: "string" }, online: { type: "boolean" },
    "accept-missing": { type: "boolean" }, restart: { type: "boolean" },
    model: { type: "string" }, provider: { type: "string" }, "base-url": { type: "string" }, out: { type: "string" },
  },
  help: `  review-workflow new|status|run|export   Run a systematic review and export the full record
                    new --protocol <file.json>   status [review-id]   export <review-id> [--out <dir>]
                    run <stage> <review-id> [--records <file.json> | --online] [--accept-missing] [--restart] [--provider <id> --model <name>]
                    --workspace <folder>`,
  async run({ args, values }) {
    const [sub, first, second] = args;
    const workspace = resolve(typeof values.workspace === "string" ? values.workspace : "papers");
    if (sub === "new") {
      const protocol = needed(typeof values.protocol === "string" ? values.protocol : first, "Choose a protocol JSON file with --protocol.");
      console.log(newReview(workspace, readJson(protocol)).id);
      return;
    }
    if (sub === "status") {
      if (!first) {
        for (const review of listReviews(workspace)) console.log(review.id + "  " + review.title);
        return;
      }
      const status = reviewStatus(workspace, first);
      console.log(status.protocol.title);
      for (const s of status.stages) console.log(s.id + "  " + s.status + "  " + s.detail +
        (s.event?.screening && (s.id === "title-abstract" || s.id === "full-text") ? " [Screening " + s.event.screening + "]" : "") +
        (s.event?.matrix ? " [Matrix " + s.event.matrix + "]" : "") +
        (s.event?.assessments ? " [Assessments " + s.event.assessments.join(", ") + "]" : "") +
        (s.event?.paper ? " [" + resolve(workspace, s.event.paper) + "]" : ""));
      return;
    }
    if (sub === "run") {
      const stage = ReviewStage.parse(first);
      const review = needed(second, "Give the review id after the stage name.");
      const config = typeof values.model === "string" && (stage === "draft" || stage === "extraction")
        ? ModelConfig.parse({ provider: values.provider, name: values.model, baseUrl: values["base-url"], ...(stage === "extraction" ? { temperature: 0 } : {}) })
        : undefined;
      const event = await runReviewStage(workspace, review, stage, {
        records: typeof values.records === "string" ? readJson(values.records) : undefined,
        online: values.online === true, acceptMissing: values["accept-missing"] === true, restart: values.restart === true,
        model: config ? createModel(config) : undefined, temperature: config?.provider === "anthropic" ? null : config?.temperature,
        say: console.log,
      });
      console.log(event.status + "  " + event.detail);
      return;
    }
    if (sub === "export") {
      const review = needed(first, "Give the review id to export.");
      for (const file of exportReview(workspace, review, typeof values.out === "string" ? resolve(values.out) : undefined)) console.log(file);
      return;
    }
    throw new Error(command.help);
  },
};
export default command;

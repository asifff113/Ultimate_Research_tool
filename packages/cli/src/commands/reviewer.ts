// `urt review`: likely reviewer objections, each tied to the sentences that invite it.

import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { reviewMarkdown, reviewPaper, saveReview } from "@urt/core";
import { openPaperArg, toolModel, whereItRuns } from "../run.ts";
import { bold, cyan, dim, green, red, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

async function reviewCommand(target: string | undefined, values: { provider?: string; model?: string; "no-model"?: boolean; out?: string }) {
  if (!target) throw new Error("Usage: urt review <paper-folder | paper-file> [--no-model] [--provider <p> --model <name>] [--out <file.md>]");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const { paper, dir } = await openPaperArg(target);
  const model = values["no-model"] ? undefined : await toolModel(values, dir, "review");
  if (model) say(whereItRuns(model));
  const review = await reviewPaper(paper, model, say);
  console.log(`\n${bold("Likely reviewer objections")}: ${review.title}`);
  for (const o of review.objections) {
    console.log(`\n${bold(o.id)} ${o.severity === "major" ? red("major") : yellow("minor")} ${dim(`${o.category}${o.source === "model" ? " · model" : ""}`)}  ${o.objection}`);
    for (const s of o.sentences) console.log(`   ${dim(`${s.section} ¶${s.paragraph}:`)} "${s.text}"`);
    console.log(`   ${green("fix:")} ${o.fix}`);
  }
  for (const n of review.notes) console.log(dim(`\n${n}`));
  const files = [...(dir ? saveReview(dir, review) : [])];
  if (values.out) {
    writeFileSync(resolve(values.out), reviewMarkdown(review), "utf8");
    files.push(resolve(values.out));
  }
  if (files.length) console.log(`\n${green("Saved:")} ${files.join(", ")}`);
}

const command: Command = {
  names: ["review"],
  options: { "no-model": { type: "boolean" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" } },
  order: 10,
  help: `  review <paper>    Likely reviewer objections, each tied to the sentences that invite it (a paper folder or file)
                    --no-model  built-in checks only   --provider --model   --out <file.md>`,
  run: ({ dirArg, values }) => reviewCommand(dirArg, values as Parameters<typeof reviewCommand>[1]),
};

export default command;

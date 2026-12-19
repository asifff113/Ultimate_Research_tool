// `urt read`: a summary of, or an answer from, one document, with every sentence quoting its passage.

import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { askDocument, openDocument, readingMarkdown, summarizeDocument } from "@urt/core";
import { toolModel, whereItRuns } from "../run.ts";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

async function readCommand(file: string | undefined, values: { ask?: string; provider?: string; model?: string; "no-model"?: boolean; out?: string }) {
  if (!file) throw new Error('Usage: urt read <file.pdf> [--ask "question"] [--no-model] [--out <file.md>]');
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const doc = await openDocument(resolve(file));
  const model = values["no-model"] ? undefined : await toolModel(values, undefined, "reading");
  if (model) say(whereItRuns(model).replace("the paper's text", "passages of the paper"));
  const answer = values.ask ? await askDocument(doc, values.ask, model, say) : null;
  const reading = answer ?? (await summarizeDocument(doc, model, say));
  console.log(`\n${bold(doc.title)} ${dim(`(${doc.passages.length} passages)`)}`);
  if (answer) console.log(`${bold("Question:")} ${answer.question}`);
  for (const p of reading.points) console.log(`\n• ${p.sentence}\n  ${dim(`"${p.quote}"\n  — ${p.section}${p.page ? `, page ${p.page}` : ""} [${p.passage}]`)}`);
  if (answer && !answer.found) for (const p of answer.passages) console.log(`\n  ${dim(`[${p.id}] ${p.section}${p.page ? `, page ${p.page}` : ""}`)}\n  ${p.text}`);
  for (const n of reading.notes) console.log(yellow(`\n${n}`));
  if (values.out) {
    writeFileSync(resolve(values.out), readingMarkdown(doc, reading, values.ask), "utf8");
    console.log(`\n${green("Saved:")} ${resolve(values.out)}`);
  }
}

const command: Command = {
  names: ["read"],
  options: { ask: { type: "string" }, "no-model": { type: "boolean" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" } },
  order: 40,
  help: `  read <file>       Summary of a PDF (or text file) where every sentence quotes its passage
                    --ask "question"   --no-model   --provider --model   --out <file.md>`,
  run: ({ dirArg, values }) => readCommand(dirArg, values as Parameters<typeof readCommand>[1]),
};

export default command;

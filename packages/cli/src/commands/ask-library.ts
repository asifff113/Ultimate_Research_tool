// `urt ask`: a question over the whole library, answered in sentences that each quote the paper they come from.

import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { answerMarkdown, answerReport, askInThread, createModel, ModelConfig, openLibrary, PROVIDERS, type AskScope } from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type Values = { "base-url"?: string; collection?: string; tag?: string; provider?: string; model?: string; workspace?: string; thread?: string; open?: boolean; out?: string; markdown?: boolean };

async function askCommand(question: string | undefined, values: Values) {
  if (!question?.trim()) throw new Error('Usage: urt ask "<question>" [--collection <name>] [--tag <name>] [--provider <p> --model <m>] [--thread <id>] [--markdown] [--out <file.md>]');
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const provider = values.provider ?? "ollama";
  // Temperature 0: the same question gets the same answer.
  const cfg = ModelConfig.parse({ provider, name: values.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? "")), temperature: 0, ...(values["base-url"] ? { baseUrl: values["base-url"] } : {}) });
  const model = createModel(cfg);
  say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: your question and the passages found are sent to this provider)" : " (local)"}`);
  const lib = openLibrary(resolve(values.workspace ?? "papers"));
  try {
    const scope: AskScope = { ...(values.collection ? { collection: values.collection } : {}), ...(values.tag ? { tag: values.tag } : {}) };
    const { thread, turn: a } = await askInThread(lib, question, { model, scope: values.thread ? undefined : scope, licensed: values.open ? "open" : "recorded", say, ...(values.thread ? { threadId: values.thread } : {}) });
    if (values.markdown) console.log(answerMarkdown(a));
    else {
      console.log(`\n${bold(a.answer)}`);
      for (const c of a.citations) console.log(`\n  ${bold(`[${c.n}]`)} ${c.title}${c.year ? ` (${c.year})` : ""}\n      ${dim(`"${c.quote}"\n      — ${c.section}${c.page ? `, page ${c.page}` : ""} [${c.passage}]${c.basis === "abstract" ? " · abstract" : ""}`)}`);
      if (!a.found) for (const p of a.closest) console.log(`\n  ${dim(`${p.title} — ${p.section}${p.page ? `, page ${p.page}` : ""}`)}\n  ${p.text}`);
      if (a.dropped.length) {
        console.log(yellow(`\nLeft out (${a.dropped.length}), because they could not be traced:`));
        for (const d of a.dropped) console.log(`  - ${d.sentence}\n    ${dim(d.detail)}`);
      }
      for (const n of a.notes) console.log(yellow(`\n${n}`));
      console.log(dim(`\n${a.coverage.summary}${a.runId ? ` Run ${a.runId}.` : ""} Conversation ${thread.id} (continue with --thread).`));
    }
    if (values.out) {
      writeFileSync(resolve(values.out), answerReport(a), "utf8");
      console.log(`${green("Saved:")} ${resolve(values.out)}`);
    }
  } finally {
    lib.close();
  }
}

const command: Command = {
  names: ["ask"],
  options: { "base-url": { type: "string" }, collection: { type: "string" }, tag: { type: "string" }, provider: { type: "string" }, model: { type: "string" }, workspace: { type: "string" }, thread: { type: "string" }, open: { type: "boolean" }, out: { type: "string" }, markdown: { type: "boolean" } },
  order: 110,
  help: `  ask "<question>"  Ask your library: every sentence of the answer quotes the paper it comes from
                    --collection --tag   --provider --model   --thread <id>   --open   --markdown   --out <file.md>`,
  run: ({ dirArg, values }) => askCommand(dirArg, values as Values),
};

export default command;

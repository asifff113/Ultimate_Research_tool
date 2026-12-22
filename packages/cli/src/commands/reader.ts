// `urt read`: a summary of, or an answer from, one document, with every sentence quoting its passage.

import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { askDocument, comparePapers, comparisonCsv, comparisonMarkdown, EXPLAIN_LEVELS, explainPassage, explanationMarkdown, openDocument, readingMarkdown, summarizeDocument, createModel, ModelConfig, PROVIDERS, type ChatModel, type ExplainLevel } from "@urt/core";
import { pickLocalModel, toolModel, whereItRuns } from "../run.ts";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command, CommandInput } from "./index.ts";

type ReadValues = { ask?: string; explain?: string; level?: string; compare?: boolean; aspects?: string; csv?: string; provider?: string; model?: string; "no-model"?: boolean; out?: string };

/** Grounded tools run at temperature 0. */
async function groundedModel(values: ReadValues): Promise<ChatModel> {
  const provider = values.provider ?? "ollama";
  const name = values.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
  return createModel(ModelConfig.parse({ provider, name, temperature: 0 }));
}

async function explainCommand(file: string, values: ReadValues) {
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const level = (values.level ?? "plain") as ExplainLevel;
  if (!EXPLAIN_LEVELS.includes(level)) throw new Error(`--level must be one of: ${EXPLAIN_LEVELS.join(", ")}.`);
  const doc = await openDocument(resolve(file));
  const model = values["no-model"] ? undefined : await groundedModel(values);
  if (model) say(whereItRuns(model).replace("the paper's text", "passages of the paper"));
  const e = await explainPassage(doc, values.explain!, { level, model, say });
  const where = (p: { section: string; page: number; passage: string }) => `${p.section}${p.page ? `, page ${p.page}` : ""} [${p.passage}]`;
  console.log(`\n${bold(doc.title)} ${dim(`(${e.passage.id}, ${e.level})`)}\n\n${bold("What the paper says")}`);
  for (const p of e.paper) console.log(`\n• ${p.sentence}${p.flag ? ` ${yellow(`[${p.flag}]`)}` : ""}\n  ${dim(`"${p.quote}"\n  — ${where(p)}`)}`);
  console.log(`\n${bold("Background")} ${dim("(general explanation, not from the paper)")}`);
  for (const b of e.background) console.log(`\n• ${b}`);
  if (e.hasMath) {
    console.log(`\n${bold("Symbols")}`);
    for (const x of e.symbols) console.log(x.defined ? `\n• ${x.symbol}: ${x.defined.sentence}${x.defined.flag ? ` ${yellow(`[${x.defined.flag}]`)}` : ""}\n  ${dim(`"${x.defined.quote}"\n  — ${where(x.defined)}`)}` : `\n• ${x.symbol}: not defined in this paper`);
  }
  for (const n of e.notes) console.log(yellow(`\n${n}`));
  if (values.out) {
    writeFileSync(resolve(values.out), explanationMarkdown(doc, e), "utf8");
    console.log(`\n${green("Saved:")} ${resolve(values.out)}`);
  }
}

async function compareCommand(files: string[], values: ReadValues) {
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (files.length < 2) throw new Error('Usage: urt read --compare <a.pdf> <b.pdf> [more files] [--aspects "Data,Method"] [--out <file.md>] [--csv <file.csv>]');
  const docs = await Promise.all(files.map((f) => openDocument(resolve(f))));
  const model = values["no-model"] ? undefined : await groundedModel(values);
  if (model) say(whereItRuns(model).replace("the paper's text", "passages of the papers"));
  const c = await comparePapers(docs, { aspects: values.aspects?.split(",").map((a) => a.trim()).filter(Boolean), model, say });
  for (const p of c.papers) console.log(`\n${bold(`${p.letter}.`)} ${p.title}`);
  for (const row of c.rows) {
    console.log(`\n${bold(row.aspect)}`);
    for (const [i, x] of row.cells.entries()) console.log(x.status === "found" ? `  ${c.papers[i]!.letter}: ${x.sentence}${x.flag ? ` ${yellow(`[${x.flag}]`)}` : ""}\n     ${dim(`"${x.quote}" — ${x.section}${x.page ? `, page ${x.page}` : ""} [${x.passage}]`)}` : `  ${c.papers[i]!.letter}: ${dim("not found")}`);
  }
  if (c.differences.length) {
    console.log(`\n${bold("Where they differ")}`);
    for (const d of c.differences) console.log(`• ${d.point}${d.flag ? ` ${yellow(`[${d.flag}]`)}` : ""} ${dim(`(${d.cells.map((x) => `${c.papers[x.paper]!.letter}: ${c.aspects[x.aspect]}`).join("; ")})`)}`);
  }
  for (const n of c.notes) console.log(yellow(`\n${n}`));
  if (values.out) {
    writeFileSync(resolve(values.out), comparisonMarkdown(c), "utf8");
    console.log(`\n${green("Saved:")} ${resolve(values.out)}`);
  }
  if (values.csv) {
    writeFileSync(resolve(values.csv), comparisonCsv(c), "utf8");
    console.log(`${green("Saved:")} ${resolve(values.csv)}`);
  }
}

async function readCommand(input: CommandInput) {
  const file = input.dirArg;
  const values = input.values as ReadValues;
  if (values.compare) return compareCommand(input.args, values);
  if (!file) throw new Error('Usage: urt read <file.pdf> [--ask "question"] [--explain P12 [--level student]] [--no-model] [--out <file.md>]');
  if (values.explain) return explainCommand(file, values);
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
  options: { ask: { type: "string" }, explain: { type: "string" }, level: { type: "string" }, compare: { type: "boolean" }, aspects: { type: "string" }, csv: { type: "string" }, "no-model": { type: "boolean" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" } },
  order: 40,
  help: `  read <file>       Summary of a PDF (or text file) where every sentence quotes its passage
                    --ask "question"   --no-model   --provider --model   --out <file.md>
                    --explain P12 [--level plain|student|expert]   Explain a passage: what the paper says (quoted), then background
                    --compare <a.pdf> <b.pdf> [...]   [--aspects "Data,Method"] [--csv <file.csv>]   Compare 2 to 5 papers in a table of quotes`,
  run: readCommand,
};

export default command;

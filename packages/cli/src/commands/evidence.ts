// `urt evidence ask|show|list|bench`: a question answered from the papers, each verdict with its quote.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  EVIDENCE_SOURCES, ModelConfig, PROVIDERS, SOURCES, addEvidenceToLibrary, askEvidence, benchEvidence, createModel, formatBench, formatEvidence, libraryAddSummary, listEvidence,
  parseBench, readEvidence, type Source,
} from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green } from "../ui.ts";
import type { Command } from "./index.ts";

type V = { workspace?: string; queries?: string; source?: string; crossref?: boolean; "max-papers"?: string; "to-library"?: boolean; provider?: string; model?: string; "base-url"?: string };

async function buildModel(v: V) {
  const provider = v.provider ?? "ollama";
  const name = v.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
  // Temperature 0: the same text gives the same verdict.
  return createModel(ModelConfig.parse({ provider, name, temperature: 0, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }));
}

function sourcesFrom(spec: string | undefined): Source[] | undefined {
  if (!spec) return undefined;
  const list = spec.split(",").map((x) => x.trim()).filter(Boolean);
  const bad = list.find((x) => !(SOURCES as readonly string[]).includes(x));
  if (bad) throw new Error(`"${bad}" is not a source. Sources: ${SOURCES.join(", ")}.`);
  return list as Source[];
}

async function evidenceCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (!sub || sub === "list") {
    const list = listEvidence(workspace);
    if (!list.length) return void console.log(dim('No evidence answers yet. Ask one: urt evidence ask "Does X improve Y?"'));
    for (const r of list) console.log(`${bold(r.id)}  ${r.summary.answer.toUpperCase()}  ${r.question} ${dim(`(${r.papers} papers, ${r.date})`)}`);
    return;
  }
  if (sub === "show") {
    const id = args[0];
    if (!id) throw new Error("Usage: urt evidence show <id>");
    return void console.log(formatEvidence(readEvidence(workspace, id)));
  }
  const shared = async () => {
    const model = await buildModel(v);
    say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: the titles and abstracts of the papers found are sent to this provider)" : " (local)"}`);
    const sources = sourcesFrom(v.source);
    return {
      model,
      ...(sources ? { sources } : {}),
      crossref: !!v.crossref,
      ...(v["max-papers"] ? { maxPapers: Number(v["max-papers"]) } : {}),
      say,
    };
  };
  if (sub === "ask") {
    const question = args.join(" ").trim();
    if (!question) throw new Error('Usage: urt evidence ask "<question>" [--queries "a; b"] [--source openalex,pubmed] [--crossref] [--to-library]');
    const queries = v.queries?.split(";").map((q) => q.trim()).filter(Boolean);
    say(`Searching ${(sourcesFrom(v.source) ?? EVIDENCE_SOURCES).join(", ")}: the search words go to these databases.`);
    const run = await askEvidence(workspace, { question, ...(queries?.length ? { queries } : {}), ...(await shared()) });
    console.log(`\n${formatEvidence(run)}`);
    if (v["to-library"]) console.log(`\n${green("Library:")} ${libraryAddSummary(addEvidenceToLibrary(workspace, run.id))}`);
    return;
  }
  if (sub === "bench") {
    const file = args[0];
    if (!file) throw new Error("Usage: urt evidence bench <questions.jsonl>   one {\"question\", \"verdict\": yes|no|mixed} per line");
    const questions = parseBench(readFileSync(resolve(file), "utf8"));
    const report = await benchEvidence(workspace, questions, await shared());
    console.log(`\n${formatBench(report)}`);
    const answered = report.rows.filter((r) => r.outcome !== "too few studies").length;
    if (!answered) console.log(dim("No question had enough studies to answer."));
    return;
  }
  throw new Error("Usage: urt evidence ask|show|list|bench ...");
}

const command: Command = {
  names: ["evidence"],
  options: { queries: { type: "string" }, source: { type: "string" }, crossref: { type: "boolean" }, "max-papers": { type: "string" }, "to-library": { type: "boolean" }, provider: { type: "string" }, model: { type: "string" }, "base-url": { type: "string" } },
  order: 120,
  help: `  evidence ask "<question>"   Evidence answer: search, then each paper's verdict with its quote, design and size; retracted papers apart
                    --queries "a; b" (edit the searches)  --source openalex,pubmed,europepmc  --crossref (ask Crossref about retractions)
                    --max-papers 30  --to-library   --provider --model   show <id>   list
                    bench <questions.jsonl>   compare the summary with a given verdict per question (your own file)   --workspace <folder>`,
  run: ({ dirArg, args, values }) => evidenceCommand(dirArg, args.slice(1), values as V),
};

export default command;

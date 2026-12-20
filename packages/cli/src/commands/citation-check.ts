// `urt citation-check draft|show|work|correct|score`: does the cited paper back the sentence it is cited for?

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CITING_LABELS, CITING_RULE, DRAFT_LABELS, DRAFT_RULE, ModelConfig, PROVIDERS, checkCitationDraft, checkCitationProject, citationFlags, citationPaperOf, citingStatements, createModel, formatCitationScore,
  openLibrary, parseCitationGold, readCitationProjectReport, recordCitationCorrection, scoreCitationGold, type CitationCheckKind, type DraftReport,
} from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green, red, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = { workspace?: string; provider?: string; model?: string; "base-url"?: string; open?: boolean; json?: boolean; out?: string; note?: string; work?: string };

const need = (x: string | undefined, usage: string): string => {
  if (!x) throw new Error(`Usage: ${usage}`);
  return x;
};

async function buildModel(v: V) {
  const provider = v.provider ?? "ollama";
  const name = v.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
  // Temperature 0: the same draft and library give the same labels.
  return createModel(ModelConfig.parse({ provider, name, temperature: 0, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }));
}

const COLOR: Record<string, (s: string) => string> = { supported: green, partly: yellow, "not supported": red, "cannot check": dim };

function printReport(r: DraftReport) {
  console.log(`\n${bold(r.title)}  ${dim(`checked ${r.checked.slice(0, 10)} by ${r.model}`)}`);
  for (const f of r.findings) {
    console.log(`\n${(COLOR[f.label] ?? ((s: string) => s))(bold(f.label.toUpperCase()))}  ${dim(`[@${f.citekey}] ${f.section}, paragraph ${f.paragraph}${f.correction ? `, changed by you (was ${f.auto})` : ""}`)}`);
    console.log(`  ${f.sentence}`);
    if (f.quote) console.log(dim(`  "${f.quote}"\n  — ${f.workTitle}, ${f.passageSection || "text"}${f.page ? `, page ${f.page}` : ""} [${f.passage}]${f.basis === "abstract" ? " · abstract" : ""}`));
    if (f.reason) console.log(dim(`  cannot check: ${f.reason}`));
    if (f.missingNumbers.length) console.log(yellow(`  the passage does not have: ${f.missingNumbers.join(", ")}`));
    console.log(dim(`  id ${f.id}`));
  }
  for (const n of r.notes) console.log(yellow(`\n${n}`));
  console.log(dim(`\n${r.coverage.summary}${r.runId ? ` Run ${r.runId}.` : ""}`));
  console.log(dim("To change a label: urt citation-check correct draft <id> <label>"));
}

async function citationCheckCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (!sub) throw new Error("Usage: urt citation-check draft|show|work|correct|score ...");

  if (sub === "draft" || sub === "show") {
    const target = resolve(need(args[0], `urt citation-check ${sub} <paper-folder | draft.md>`));
    if (!existsSync(target)) throw new Error(`${target} does not exist.`);
    const isProject = statSync(target).isDirectory();
    if (sub === "show") {
      if (!isProject) throw new Error("show reads the saved report of a paper folder.");
      const r = readCitationProjectReport(workspace, target);
      if (!r) throw new Error('This paper has not been checked yet. Run: urt citation-check draft <paper-folder>');
      return void (v.json ? console.log(JSON.stringify(r, null, 2)) : printReport(r));
    }
    const model = await buildModel(v);
    say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: each sentence that cites a work and the passages of that work are sent to this provider)" : " (local)"}`);
    const lib = openLibrary(workspace);
    try {
      const options = { model, say, licensed: v.open ? ("open" as const) : ("recorded" as const) };
      const report = isProject ? await checkCitationProject(lib, target, options) : await checkCitationDraft(lib, citationPaperOf({ text: readFileSync(target, "utf8") }), { ...options, source: "text" });
      if (v.json) console.log(JSON.stringify({ report, flags: citationFlags(report) }, null, 2));
      else printReport(report);
      if (v.out) {
        writeFileSync(resolve(v.out), `${JSON.stringify({ report, flags: citationFlags(report) }, null, 2)}\n`, "utf8");
        console.log(`${green("Saved:")} ${resolve(v.out)}`);
      }
      if (!isProject) console.log(dim("A text file is not saved with a paper; use --out to keep the report."));
    } finally {
      lib.close();
    }
    return;
  }

  if (sub === "work") {
    const ref = need(args[0], "urt citation-check work <work number | citekey | doi>");
    const lib = openLibrary(workspace);
    try {
      const work = /^\d+$/.test(ref) ? lib.getWork(Number(ref)) : (lib.findWork({ citekey: ref }) ?? lib.findWork({ doi: ref }));
      if (!work) throw new Error(`"${ref}" is not in your library.`);
      say(`Asking Semantic Scholar about "${work.title}" (your own API key; only the work's identifier is sent)`);
      const r = await citingStatements(lib, work.id);
      for (const n of r.notes) console.log(yellow(n));
      if (!r.available) return;
      for (const i of r.items) {
        console.log(`\n${(i.label === "supports" ? green : i.label === "contrasts" ? red : dim)(bold(i.label.toUpperCase()))}  ${dim(`${i.citing.title}${i.citing.year ? ` (${i.citing.year})` : ""} · rule ${i.rule}${i.cues.length ? ` (${i.cues.join(", ")})` : ""}${i.intents.length ? ` · intent ${i.intents.join("/")}` : ""}${i.correction ? ` · changed by you (was ${i.auto})` : ""}`)}\n  ${i.context}\n  ${dim(`id ${i.id}`)}`);
      }
      console.log(`\n${bold("Counts:")} ${CITING_LABELS.map((l) => `${r.counts[l]} ${l}`).join(", ")}  ${dim(`of ${r.citingPapers} citing papers`)}`);
      console.log(dim(`${r.attribution}\nRule: ${CITING_RULE}`));
    } finally {
      lib.close();
    }
    return;
  }

  if (sub === "correct") {
    const kind = need(args[0], "urt citation-check correct <draft|citing> <id> <label | reset> [--note \"...\"]") as CitationCheckKind;
    const id = need(args[1], "urt citation-check correct <draft|citing> <id> <label | reset>");
    const label = need(args[2], `a label: ${(kind === "citing" ? CITING_LABELS : DRAFT_LABELS).join(", ")}, or reset`);
    const c = recordCitationCorrection(workspace, { kind, id, label: label === "reset" ? "" : label, ...(v.note ? { note: v.note } : {}) });
    console.log(c.label ? `${green("Saved:")} ${kind} ${id} is now "${c.label}". A new run keeps it.` : `${green("Taken back:")} ${kind} ${id} shows the label of the check again.`);
    return;
  }

  if (sub === "score") {
    const file = resolve(need(args[0], "urt citation-check score <gold.jsonl> [--provider --model]"));
    const items = parseCitationGold(readFileSync(file, "utf8"));
    const needsModel = items.some((i) => i.kind === "draft");
    const model = needsModel ? await buildModel(v) : undefined;
    if (model) say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: the passages of the gold file are sent to this provider)" : " (local)"}`);
    const score = await scoreCitationGold(items, { ...(model ? { model } : {}), say });
    console.log(formatCitationScore(score));
    if (v.json) console.log(JSON.stringify(score, null, 2));
    return;
  }
  throw new Error("Usage: urt citation-check draft|show|work|correct|score ...");
}

const command: Command = {
  names: ["citation-check"],
  options: { provider: { type: "string" }, model: { type: "string" }, "base-url": { type: "string" }, workspace: { type: "string" }, open: { type: "boolean" }, json: { type: "boolean" }, out: { type: "string" }, note: { type: "string" } },
  order: 120,
  help: `  citation-check draft|show|work|correct|score   Does the cited paper back the sentence it is cited for? Every label shows its quote
                    draft <paper-folder | draft.md> [--provider --model] [--open] [--json] [--out report.json]   show <paper-folder>
                    work <number | citekey | doi>   (citing sentences, needs your Semantic Scholar key)
                    correct <draft|citing> <id> <label|reset> [--note "..."]   score <gold.jsonl> [--provider --model]`,
  run: ({ dirArg, args, values }) => citationCheckCommand(dirArg, args.slice(1), values as V),
};

export default command;

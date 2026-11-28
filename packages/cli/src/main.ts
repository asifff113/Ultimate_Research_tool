#!/usr/bin/env node
// urt: you do the research, it writes the paper.

import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { z } from "zod";
import { initProject, loadProject, createModel, structured, summarize, RULES, type Flag, FIELD_PACKS, PAPER_TYPES, refCount } from "@urt/core";
import { runStep, type Step } from "./run.ts";
import { serve } from "./serve.ts";

const tty = process.stdout.isTTY;
const c = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c("1"), dim = c("2"), red = c("31"), yellow = c("33"), green = c("32"), cyan = c("36");

const HELP = `${bold("urt")}: you do the research, it writes the paper.

Usage: urt <command> [project-dir] [options]

Commands:
  init [dir]        Create a paper project (urt.yaml, notes.md, results/, refs.bib, samples/)
  write [dir]       Build the claim ledger, outline, every section and the abstract; then check and export
                    --fresh    start over instead of reusing the saved ledger/outline
  ledger [dir]      Only build the claim ledger (.urt/ledger.json, which you can edit)
  outline [dir]     Only plan sections and paragraphs (.urt/outline.json)
  draft [dir]       Write sections from the saved ledger and outline
                    --section <id>   rewrite one section only
  check [dir]       Check the draft: unlinked numbers, missing citations, vague claims, filler
  export [dir]      Write out/paper.md, paper.tex, paper.docx, report.html
                    --format md,tex,docx,html
  serve [dir]       Open the local web page (http://localhost:4477)
                    --port <n>
  models [dir]      Test the configured model with a small request
  fields            List field packs and paper types

Init options: --title "..." --field <id> --type <paper-type> --provider <ollama|anthropic|openai|gemini|openrouter> --model <name>
`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      fresh: { type: "boolean" },
      section: { type: "string" },
      format: { type: "string" },
      port: { type: "string" },
      title: { type: "string" },
      field: { type: "string" },
      type: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, dirArg] = positionals;
  const dir = resolve(dirArg ?? ".");
  if (!cmd || values.help || cmd === "help") return void console.log(HELP);

  if (cmd === "init") {
    const provider = values.provider ?? "ollama";
    const model = values.model ?? (provider === "ollama" ? await pickLocalModel() : undefined);
    const files = initProject(dir, { title: values.title, field: values.field, paperType: values.type, provider, model });
    if (provider === "ollama") console.log(dim(`Model: ${model} (change model.name in urt.yaml; test it with "urt models")`));
    console.log(green("Created a paper project:"));
    for (const f of files) console.log(`  ${f}`);
    console.log(`\nNext: fill in notes.md, put your result tables in results/, your references in refs.bib, then run ${bold("urt write")}.`);
    return;
  }
  if (cmd === "fields") {
    console.log(bold("Field packs (field:)"));
    for (const f of FIELD_PACKS) console.log(`  ${f.id.padEnd(18)} ${f.label}`);
    console.log(bold("\nPaper types (paperType:)"));
    for (const t of PAPER_TYPES) console.log(`  ${t.id.padEnd(18)} ${t.label}: ${t.sections.map((s) => s.heading).join(", ")}`);
    return;
  }
  if (cmd === "serve") return serve(dir, Number(values.port ?? 4477));
  if (cmd === "models") return probe(dir);

  const steps: Step[] = ["write", "ledger", "outline", "draft", "check", "export"];
  if (!steps.includes(cmd as Step)) {
    console.error(red(`Unknown command "${cmd}".`) + "\n\n" + HELP);
    process.exitCode = 1;
    return;
  }
  const formats = values.format?.split(",").map((s) => s.trim()) as ("md" | "tex" | "docx" | "html")[] | undefined;
  const t0 = Date.now();
  const result = await runStep(dir, cmd as Step, { fresh: values.fresh, section: values.section, formats, say: (s) => console.log(`${cyan("›")} ${s}`) });
  if (result.draft && (cmd === "write" || cmd === "draft")) console.log(dim(`  ${refCount(result.draft)} values linked to your tables · ${((Date.now() - t0) / 1000).toFixed(0)}s`));
  if (result.flags) printFlags(result.flags);
  if (result.written?.length) {
    console.log(green("\nWritten:"));
    for (const f of result.written) console.log(`  ${f}`);
  }
}

function printFlags(flags: Flag[]) {
  const s = summarize(flags);
  console.log(`\n${bold("Check")}: ${s.errors ? red(`${s.errors} errors`) : "0 errors"}, ${s.warnings ? yellow(`${s.warnings} warnings`) : "0 warnings"}, ${s.info} notes`);
  for (const f of flags.filter((x) => x.severity !== "info").slice(0, 30)) {
    const tag = f.severity === "error" ? red(f.rule) : yellow(f.rule);
    console.log(`  ${tag} ${f.section} ¶${f.paragraph}: ${f.message}\n      ${dim(f.excerpt)}${f.fix ? `\n      ${dim("→ " + f.fix)}` : ""}`);
  }
  const notes = flags.filter((x) => x.severity === "info").length;
  if (notes) console.log(dim(`  …plus ${notes} style notes (${[...new Set(flags.filter((x) => x.severity === "info").map((x) => RULES[x.rule]!.title))].join(", ")}). See out/report.html.`));
}

/** Picks an installed Ollama model, preferring ones without a thinking mode (they draft much faster). */
async function pickLocalModel(): Promise<string> {
  try {
    const res = await fetch("http://localhost:11434/api/tags", { signal: AbortSignal.timeout(2000) });
    const { models = [] } = (await res.json()) as { models?: { name: string; size: number }[] };
    const thinking = /qwen3|deepseek-r1|qwq|think|reason|magistral/i;
    const usable = models.filter((m) => !/embed/i.test(m.name)).sort((a, b) => a.size - b.size);
    return (usable.find((m) => !thinking.test(m.name)) ?? usable[0])?.name ?? "llama3.1:8b";
  } catch {
    return "llama3.1:8b";
  }
}

async function probe(dir: string) {
  const p = loadProject(dir);
  const m = createModel(p.config.model);
  console.log(`Testing ${bold(`${m.provider} / ${m.model}`)} ${m.remote ? yellow("(remote)") : green("(local)")}…`);
  const t0 = Date.now();
  try {
    const r = await structured(m, z.object({ ok: z.boolean(), sentence: z.string() }), {
      system: "You are a test endpoint.",
      user: 'Return {"ok": true, "sentence": "<one short sentence about research>"}.',
    });
    console.log(green(`✓ Structured output works (${((Date.now() - t0) / 1000).toFixed(1)}s): `) + dim(r.sentence));
  } catch (e) {
    console.log(red(`✗ ${(e as Error).message}`));
    process.exitCode = 1;
  }
}

main().catch((e: Error) => {
  console.error(red(`Error: ${e.message}`));
  process.exitCode = 1;
});

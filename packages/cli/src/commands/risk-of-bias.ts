// `urt risk-of-bias new|list|show|answer|prefill|compare|export`: risk of bias from the command line.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ANSWERS, ModelConfig, PROVIDERS, assessmentView, chartRows, compareAssessments, confirmAnswer, createAssessment, createModel, listAssessments, listTools, loadQuestions, loadTool, methodsSentence, openLibrary,
  partnersOf, prefillAssessment, readAssessment, robAppVersion, robCsv, setOverride, summaryBarSvg, trafficLightSvg, updateAssessment, robWorkLabel, type AnswerValue, type ToolDef,
} from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = { reason?: string; workspace?: string; tool?: string; works?: string; tag?: string; collection?: string; all?: boolean; outcome?: string; reviewer?: string; questions?: string; redo?: boolean; format?: string; out?: string; with?: string; force?: boolean; provider?: string; model?: string; "base-url"?: string; ids?: string };

const need = (x: string | undefined, usage: string): string => {
  if (!x) throw new Error(`Usage: ${usage}`);
  return x;
};
const levelName = (t: ToolDef, id: string | null) => (id ? (t.levels.find((l) => l.id === id)?.label ?? id) : dim("pending"));

async function buildModel(v: V) {
  const provider = v.provider ?? "ollama";
  const name = v.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
  return createModel(ModelConfig.parse({ provider, name, temperature: 0, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }));
}

/** "d1:main:1.1=Y" or "1.1=Y" (the first domain that has the question and is still open). */
function parseAnswer(tool: ToolDef, a: ReturnType<typeof readAssessment>, spec: string): { key: string; value: AnswerValue } {
  const [lhs, rhs] = spec.split("=");
  const value = rhs?.trim().toUpperCase() as AnswerValue;
  if (!lhs || !ANSWERS.includes(value)) throw new Error(`"${spec}" should look like 1.1=Y. Answers: ${ANSWERS.join(", ")}.`);
  if (lhs.includes(":")) return { key: lhs, value };
  const view = assessmentView(tool, a, null);
  const hits = view.domains.flatMap((d) => d.questions.filter((q) => q.id === lhs).map((q) => ({ key: q.key, answered: !!q.answer.confirmed })));
  const open = hits.find((h) => !h.answered) ?? hits[0];
  if (!open) throw new Error(`There is no question ${lhs} in ${tool.name}.`);
  if (hits.length > 1) throw new Error(`Question ${lhs} is in more than one domain; write it as domain:variant:id, for example ${hits[0]!.key}=${value}.`);
  return { key: open.key, value };
}

async function robCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (!sub || sub === "list") {
    const list = listAssessments(workspace);
    const lib = openLibrary(workspace);
    try {
      if (!list.length) return void console.log(dim('No assessments yet. Make one: urt risk-of-bias new --tool rob2 --works 1,2 --outcome "recall"'));
      for (const a of list) console.log(`${bold(a.id)}  ${robWorkLabel(lib, a)} ${dim(`(${a.tool}, ${a.reviewer}, ${Object.values(a.answers).filter((x) => x.confirmed).length} confirmed${a.finished ? ", finished" : ""})`)}`);
    } finally {
      lib.close();
    }
    return;
  }
  if (sub === "tools") {
    for (const t of listTools()) console.log(`${bold(t.id)}  ${t.fullName} ${dim(`(${t.version})`)}\n   ${t.source}\n   ${t.designs}`);
    return;
  }
  if (sub === "new") {
    const lib = openLibrary(workspace);
    try {
      const filter = { ...(v.tag ? { tag: v.tag } : {}), ...(v.collection ? { collection: v.collection } : {}) };
      const ids = v.works ? v.works.split(",").map((n) => Number(n.trim())).filter(Number.isFinite) : v.all || v.tag || v.collection ? lib.listWorks({ ...filter, sort: "title" }).map((w) => w.id) : [];
      if (!ids.length) throw new Error("Choose works: --works 1,2,3, --tag <tag>, --collection <path> or --all.");
      for (const workId of ids) {
        const a = createAssessment(workspace, { workId, tool: v.tool ?? "rob2", outcome: v.outcome ?? "", reviewer: v.reviewer ?? "" });
        console.log(`${green("Created")} ${bold(a.id)}: ${robWorkLabel(lib, a)}`);
      }
      console.log(`Next: urt risk-of-bias show <id>   (answers: urt risk-of-bias answer <id> 1.1=Y ...)`);
    } finally {
      lib.close();
    }
    return;
  }
  const id = need(args[0], `urt risk-of-bias ${sub} <assessment-id>`);
  if (sub === "show") {
    const a = readAssessment(workspace, id);
    const tool = loadTool(a.tool);
    const texts = loadQuestions(workspace, tool, v.questions);
    const lib = openLibrary(workspace);
    try {
      const view = assessmentView(tool, a, texts);
      console.log(`${bold(robWorkLabel(lib, a))}  ${dim(`${tool.name}, ${a.reviewer}`)}`);
      if (!texts) console.log(dim(`No question file: only question ids are shown. Official guidance: ${tool.source}\nGive your own copy with --questions <file.json> or save it at the standard place (see docs/tools/risk-of-bias.md).`));
      for (const d of view.domains) {
        console.log(`\n${bold(d.name)}${d.variants.length > 1 ? dim(`  [${d.variant}]`) : ""}: ${levelName(tool, d.level)}${d.override ? yellow("  (set by you)") : ""}${d.level === null && d.provisional ? dim(`  preview from suggestions: ${levelName(tool, d.provisional)}`) : ""}`);
        if (d.manual) console.log(dim("  no algorithm is shipped for this domain: set the judgement yourself (urt risk-of-bias judge ...)"));
        for (const q of d.questions) {
          if (!q.onPath) continue;
          const c = q.answer.confirmed;
          const sg = q.answer.suggestion;
          console.log(`  ${q.id}${q.text ? ` ${q.text}` : ""}: ${c ? green(c.value) : sg ? yellow(`${sg.value} (suggestion, not confirmed)`) : dim("-")}`);
          const quote = c?.quote || sg?.quote;
          if (quote) console.log(dim(`     "${quote}" (${(c ?? sg)!.section}${(c ?? sg)!.page ? `, page ${(c ?? sg)!.page}` : ""}${(c ?? sg)!.passage ? `, ${(c ?? sg)!.passage}` : ""})`));
        }
      }
      console.log(`\n${bold("Overall:")} ${levelName(tool, view.overall.level)}${view.overall.override ? yellow("  (set by you)") : ""}`);
      for (const h of view.overall.hints) console.log(yellow(`  ${h}`));
      if (view.overall.missing.length) console.log(dim(`  waiting for confirmed answers in: ${view.overall.missing.join(", ")}`));
      const others = partnersOf(workspace, a);
      if (others.length) console.log(dim(`\nAnother reviewer has assessed this too (blind): ${others.map((o) => `${o.reviewer}${o.finished ? " (finished)" : ""}`).join(", ")}.`));
    } finally {
      lib.close();
    }
    return;
  }
  if (sub === "answer") {
    const specs = args.slice(1);
    if (!specs.length) throw new Error("Usage: urt risk-of-bias answer <id> 1.1=Y 1.2=PN ...  (or 1.1=confirm to take the model's suggestion)");
    const a0 = readAssessment(workspace, id);
    const tool = loadTool(a0.tool);
    updateAssessment(workspace, id, (a) => {
      for (const spec of specs) {
        const [lhs, rhs] = spec.split("=");
        if (rhs?.toLowerCase() === "confirm") {
          const key = lhs!.includes(":") ? lhs! : assessmentView(tool, a, null).domains.flatMap((d) => d.questions).find((q) => q.id === lhs && q.answer.suggestion)?.key;
          if (!key) throw new Error(`Question ${lhs} has no suggestion to confirm.`);
          confirmAnswer(tool, a, key);
        } else {
          const { key, value } = parseAnswer(tool, a, spec);
          confirmAnswer(tool, a, key, { value });
        }
      }
    });
    console.log(`${green("Saved")} ${specs.length} answer(s). Run: urt risk-of-bias show ${id}`);
    return;
  }
  if (sub === "judge") {
    // urt risk-of-bias judge <id> <domain|overall> <level> --reason "..."  (a judgement you set yourself)
    const target = need(args[1], "urt risk-of-bias judge <id> <domain|overall> <level> --reason ...");
    const level = need(args[2], "urt risk-of-bias judge <id> <domain|overall> <level> --reason ...");
    const tool = loadTool(readAssessment(workspace, id).tool);
    updateAssessment(workspace, id, (a) => setOverride(tool, a, target, level === "none" ? null : level, v.reason ?? ""));
    console.log(`${green("Saved.")}`);
    return;
  }
  if (sub === "finish") {
    updateAssessment(workspace, id, (a) => { a.finished = true; });
    console.log(`${green("Marked finished.")} In blind mode the other reviewer's answers can now be compared.`);
    return;
  }
  if (sub === "prefill") {
    const a = readAssessment(workspace, id);
    const tool = loadTool(a.tool);
    const texts = loadQuestions(workspace, tool, v.questions);
    if (!texts) throw new Error(`Suggestions need the official question text, which is not part of this program. Give your own copy with --questions <file.json> (see docs/tools/risk-of-bias.md).`);
    const model = await buildModel(v);
    say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: passages of the study and the question text are sent to this provider)" : " (local)"}`);
    const lib = openLibrary(workspace);
    try {
      const r = await prefillAssessment(lib, id, { model, questions: texts, redo: v.redo, say });
      console.log(`${green("Done:")} ${r.suggested} suggestion(s), ${r.dropped} dropped, ${r.calls} model call(s). Nothing counts until you confirm it: urt risk-of-bias answer ${id} 1.1=confirm`);
    } finally {
      lib.close();
    }
    return;
  }
  if (sub === "compare") {
    const other = need(args[1], "urt risk-of-bias compare <id> <other-id> [--force]");
    const a = readAssessment(workspace, id);
    const b = readAssessment(workspace, other);
    const tool = loadTool(a.tool);
    const c = compareAssessments(tool, a, b, { force: v.force });
    const f = (x: number | null) => (x === null ? "n/a" : x.toFixed(2));
    console.log(`${bold("Agreement")} ${c.reviewers.join(" / ")}: ${c.all.agree} of ${c.all.compared} answers, kappa ${f(c.all.kappa)}`);
    for (const d of c.domains) console.log(`  ${d.name}: ${d.agree} of ${d.compared}, kappa ${f(d.kappa)}`);
    for (const d of c.disagreements) console.log(`  ${d.real ? "" : dim("(same once folded) ")}${d.key.split(":").slice(0, 2).join(":")} ${d.question}: ${d.a} / ${d.b}`);
    for (const j of c.judgements) console.log(`  judgement ${j.domain}: ${levelName(tool, j.a)} / ${levelName(tool, j.b)}`);
    return;
  }
  if (sub === "export") {
    // urt risk-of-bias export <id,id,...> [--format csv|traffic|bars|methods] [--out file]
    const ids = id.split(",").map((x) => x.trim()).filter(Boolean);
    const lib = openLibrary(workspace);
    try {
      const list = ids.map((x) => readAssessment(workspace, x));
      const format = v.format ?? (v.out?.endsWith(".svg") ? "traffic" : "csv");
      let body: string;
      if (format === "csv") body = robCsv(lib, list);
      else if (format === "methods") body = `${methodsSentence(list, robAppVersion())}\n`;
      else {
        const { tool, rows } = chartRows(lib, list);
        body = format === "bars" ? summaryBarSvg(tool, rows) : trafficLightSvg(tool, rows);
      }
      if (v.out) {
        writeFileSync(resolve(v.out), body, "utf8");
        console.log(`${green("Saved:")} ${resolve(v.out)}`);
      } else process.stdout.write(body);
    } finally {
      lib.close();
    }
    return;
  }
  throw new Error("Usage: urt risk-of-bias new|list|show|answer|judge|finish|prefill|compare|export|tools ...");
}

const command: Command = {
  names: ["risk-of-bias"],
  options: { tool: { type: "string" }, outcome: { type: "string" }, reviewer: { type: "string" }, questions: { type: "string" }, reason: { type: "string" }, with: { type: "string" }, force: { type: "boolean" }, works: { type: "string" }, tag: { type: "string" }, collection: { type: "string" }, all: { type: "boolean" }, redo: { type: "boolean" }, format: { type: "string" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" } },
  order: 150,
  help: `  risk-of-bias new|show|answer|prefill|compare|export   Risk of bias (RoB 2, ROBINS-I): you confirm every answer, code gives the judgement
                    new --tool rob2|robins-i (--works 1,2 | --tag t | --all) [--outcome "..."] [--reviewer name]
                    show <id> [--questions file.json]   answer <id> 1.1=Y 1.2=confirm   judge <id> <domain|overall> <level> --reason "..."
                    prefill <id> --questions file.json [--provider --model]   (suggestions with quotes; you confirm)
                    compare <id> <other-id> [--force]   export <id,id> [--format csv|traffic|bars|methods] [--out file]   --workspace <folder>`,
  run: ({ dirArg, args, values }) => robCommand(dirArg, args.slice(1), values as V),
};

export default command;

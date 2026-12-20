// `urt screening new|next|decide|status|simulate|export` (and list, check, resolve, advance, model): screening from the command line.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ModelConfig, PROVIDERS, STAGE_LABELS, calibrateModel, conflictsCsv, createModel, createProject, decide, drawStopCheck, historyCsv, listProjects, modelExclusionSample, nextRecords,
  openLibrary, parseLabelledCsv, readProject, recordsFromCsv, recordsFromLibrary, recordsFromRis, resolveConflict, runModelReviewer, saveProject, screeningStatus, setModelReviewer,
  simulateScreening, standingsCsv, startFullText, updateProject, type ScreeningProject,
} from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green, red, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = {
  workspace?: string; title?: string; tag?: string; collection?: string; csv?: string; ris?: string; include?: string; exclude?: string; reviewers?: string; reviewer?: string; stage?: string; seed?: string;
  target?: string; confidence?: string; "no-blind"?: boolean; criterion?: string; size?: string; count?: string; format?: string; out?: string; provider?: string; model?: string; "base-url"?: string; note?: string;
};

const need = (x: string | undefined, usage: string): string => {
  if (!x) throw new Error(`Usage: ${usage}`);
  return x;
};
const num = (x: string | undefined, what: string): number | undefined => {
  if (x === undefined) return undefined;
  const n = Number(x);
  if (!Number.isFinite(n)) throw new Error(`${what} must be a number.`);
  return n;
};
const list = (x: string | undefined) => (x ?? "").split(";").map((s) => s.trim()).filter(Boolean);
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

/** The reviewer: the one named, or the only one the project has. */
function reviewerOf(p: ScreeningProject, v: V): string {
  if (v.reviewer) return v.reviewer;
  if (p.reviewers.length === 1) return p.reviewers[0]!;
  throw new Error(`This project has two reviewers: say which one with --reviewer (${p.reviewers.join(" or ")}).`);
}

async function buildModel(v: V) {
  const provider = v.provider ?? "ollama";
  const name = v.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
  // Temperature 0: the same record gives the same vote.
  return createModel(ModelConfig.parse({ provider, name, temperature: 0, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }));
}

function showRecord(p: ScreeningProject, id: number) {
  const r = p.records[id - 1]!;
  console.log(`${bold(`Record ${r.id}`)} ${dim(`${r.year}${r.doi ? `  doi:${r.doi}` : ""}`)}\n${bold(r.title)}\n${r.abstract || dim("(no abstract)")}`);
}

function showStatus(p: ScreeningProject, viewer?: string) {
  const s = screeningStatus(p, viewer ? { viewer } : {});
  console.log(`${bold(p.title)} ${dim(`(${p.id}, ${STAGE_LABELS[p.stage]}, ${p.reviewers.join(" and ")}${p.blind && p.reviewers.length === 2 ? ", blind" : ""})`)}`);
  console.log(`Screened ${s.screened} of ${s.records}: ${green(`${s.include} include`)}, ${s.maybe} maybe, ${s.exclude} exclude, ${s.pending} waiting.`);
  if (s.progress.length > 1) console.log(dim(s.progress.map((x) => `${x.reviewer}: ${x.decided} decided`).join(", ")));
  console.log(`\n${s.stop.canStop ? green(s.stop.message) : yellow(s.stop.message)}`);
  for (const w of s.stop.warnings) console.log(`${yellow("Warning:")} ${w}`);
  if (s.stop.check && !s.stop.check.test) console.log(dim(`Stop check ${s.stop.check.id}: ${s.stop.check.decided} of ${s.stop.check.size} sample records decided.`));
  if (s.stop.suggestedSample) console.log(dim(`A stop check needs a random sample of ${s.stop.suggestedSample.size} of the ${s.stop.suggestedSample.remaining} unscreened records: urt screening check ${p.id}`));
  if (s.stop.quasi?.startSampling) console.log(dim("The latest records are nearly all irrelevant: it is worth drawing the stop check now (this is a hint, not the test)."));
  if (s.agreement) console.log(`\nAgreement: ${s.agreement.n} records decided by both, ${s.agreement.percent === null ? "-" : pct(s.agreement.percent)} the same, Cohen's kappa ${s.agreement.kappa === null ? "not defined" : s.agreement.kappa.toFixed(2)}.`);
  if (s.blinded) console.log(dim("The other reviewer's results are hidden until both of you have decided every record."));
  if (s.conflicts?.length) {
    console.log(`\n${bold("Conflicts")}`);
    for (const c of s.conflicts) console.log(`  record ${c.recordId}: ${c.decisions.map((d) => `${d.reviewer} ${d.decision}`).join(", ")}${c.vote ? `, model ${c.vote}` : ""} ${c.resolved ? green("(settled)") : red("(open)")}`);
  }
  if (s.model.enabled || s.model.calibration) {
    const c = s.model.calibration;
    console.log(`\nModel reviewer: ${s.model.enabled ? "on" : "off"}${c ? `, compared on ${c.n} decisions: sensitivity ${c.sensitivity === null ? "-" : pct(c.sensitivity)}, specificity ${c.specificity === null ? "-" : pct(c.specificity)}` : ""}.`);
    if (s.model.warning) console.log(yellow(s.model.warning));
  }
  const pr = s.prisma;
  console.log(`\n${bold("PRISMA counts")} ${dim(pr.complete ? "" : "(not final)")}\n  identified ${pr.counts.databases}, screened ${pr.counts.screened}, excluded ${pr.counts.excludedScreening}, full texts assessed ${pr.counts.assessed}, included ${pr.counts.includedStudies}`);
  for (const r of pr.counts.excludedFullText) console.log(`  excluded at full text: ${r.reason} (${r.n})`);
  for (const n of pr.notes) console.log(dim(`  ${n}`));
}

async function screeningCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  if (!sub || sub === "list") {
    const all = listProjects(workspace);
    if (!all.length) return void console.log(dim('No screening projects yet. Make one: urt screening new --title "My review" --tag candidates --include "Adults"'));
    for (const s of all) console.log(`${bold(s.id)}  ${s.title} ${dim(`(${s.records} records, ${s.decisions} decisions, ${STAGE_LABELS[s.stage]})`)}`);
    return;
  }
  if (sub === "simulate") {
    const file = need(args[0], "urt screening simulate <labelled.csv>   (columns: title, abstract, label)");
    const { records } = parseLabelledCsv(readFileSync(resolve(file), "utf8"));
    const labelled = records.filter((r) => r.label !== null).map((r) => ({ title: r.title, abstract: r.abstract, label: r.label === true }));
    if (labelled.length < records.length) console.log(yellow(`${records.length - labelled.length} rows have no label and are left out.`));
    const sim = simulateScreening(labelled, { ...(num(v.seed, "--seed") === undefined ? {} : { seed: num(v.seed, "--seed")! }), ...(num(v.target, "--target") === undefined ? {} : { target: num(v.target, "--target")! }), ...(num(v.confidence, "--confidence") === undefined ? {} : { confidence: num(v.confidence, "--confidence")! }) });
    console.log(`${bold(file)}: ${sim.records} records, ${sim.relevant} relevant.`);
    if (sim.wss === null) return void console.log("No record is labelled relevant: nothing to find.");
    console.log(`Recall ${pct(num(v.target, "--target") ?? 0.95)} reached after screening ${sim.screenedAtTarget} records. Work saved over sampling (WSS): ${pct(sim.wss)}.`);
    if (sim.stop.fired) console.log(`The stopping test fired after ${sim.stop.screened} records screened (${pct(sim.stop.workSaved!)} work saved) at a true recall of ${pct(sim.stop.recall!)}.`);
    else console.log("The stopping test never passed before every record was screened.");
    for (const c of sim.stop.checks) console.log(dim(`  check after ${c.screened}: sample ${c.sample}, ${c.relevantInSample} relevant, p = ${c.test.p.toFixed(4)} ${c.test.passed ? "passed" : "not passed"}`));
    return;
  }
  if (sub === "new") {
    const lib = v.csv || v.ris ? null : openLibrary(workspace);
    try {
      const loaded = v.csv ? recordsFromCsv(readFileSync(resolve(v.csv), "utf8")) : v.ris ? recordsFromRis(readFileSync(resolve(v.ris), "utf8")) : (() => {
        if (!v.tag && !v.collection) throw new Error("Choose the records: --tag <tag>, --collection <path>, --csv <file> or --ris <file>.");
        return recordsFromLibrary(lib!, { ...(v.tag ? { tag: v.tag } : {}), ...(v.collection ? { collection: v.collection } : {}) });
      })();
      const reviewers = list(v.reviewers?.replace(/,/g, ";"));
      const p = createProject(workspace, {
        title: v.title ?? "Screening",
        criteria: [...list(v.include).map((text) => ({ kind: "include" as const, text })), ...list(v.exclude).map((text) => ({ kind: "exclude" as const, text }))],
        ...(v.stage ? { stage: v.stage as "title-abstract" | "full-text" } : {}),
        ...(reviewers.length ? { reviewers } : {}),
        ...(v["no-blind"] ? { blind: false } : {}),
        ...(num(v.seed, "--seed") === undefined ? {} : { seed: num(v.seed, "--seed")! }),
        ...(num(v.target, "--target") === undefined ? {} : { target: num(v.target, "--target")! }),
        ...(num(v.confidence, "--confidence") === undefined ? {} : { confidence: num(v.confidence, "--confidence")! }),
        records: loaded.records,
        source: { kind: v.csv ? "csv" : v.ris ? "ris" : "library", detail: v.csv ?? v.ris ?? v.tag ?? v.collection ?? "" },
      });
      console.log(`${green("Created")} ${bold(p.id)}: ${p.records.length} records${loaded.skipped ? ` (${loaded.skipped} without a title skipped)` : ""}, ${p.criteria.length} criteria, ${p.reviewers.join(" and ")}.`);
      for (const c of p.criteria) console.log(`  ${c.id} (${c.kind}) ${c.text}`);
      console.log(`Next: urt screening next ${p.id}`);
    } finally {
      lib?.close();
    }
    return;
  }
  const id = need(args[0], `urt screening ${sub} <project-id>`);
  const p = readProject(workspace, id);
  if (sub === "status") return showStatus(p, v.reviewer);
  if (sub === "next") {
    const reviewer = reviewerOf(p, v);
    const items = nextRecords(p, reviewer, num(v.count, "--count") ?? 1);
    if (!items.length) return void console.log(green("Nothing left for you to screen at this stage.") + dim(` See: urt screening status ${id}`));
    for (const it of items) {
      console.log(dim(`${it.via === "stop-check" ? "Stop check sample" : it.via === "random-sample" ? "Random sample" : `Ranked, score ${it.score.toFixed(2)}`}; your decision no. ${it.order}`));
      showRecord(p, it.record.id);
      console.log("");
    }
    console.log(dim(`Criteria: ${p.criteria.map((c) => `${c.id} ${c.kind === "include" ? "include" : "exclude"}: ${c.text}`).join(" | ") || "none"}`));
    console.log(`Decide: urt screening decide ${id} ${items[0]!.record.id} include|exclude|maybe${p.reviewers.length > 1 ? ` --reviewer ${reviewer}` : ""} [--criterion e1]`);
    return;
  }
  if (sub === "decide") {
    const record = num(args[1], "The record");
    const decision = need(args[2], `urt screening decide ${id} <record> include|exclude|maybe [--criterion e1]`);
    if (record === undefined) throw new Error("Say which record.");
    const reviewer = reviewerOf(p, v);
    updateProject(workspace, id, (q) => {
      const via = nextRecords(q, reviewer, 1)[0];
      const d = decide(q, { recordId: record, reviewer, decision: decision as "include", ...(v.criterion ? { criterionId: v.criterion } : {}), via: via?.record.id === record ? via.via : "manual" });
      console.log(`${green("Saved:")} record ${d.recordId} ${d.decision}${d.reason ? ` (${d.reason})` : ""}, no. ${d.order}.`);
    });
    return;
  }
  if (sub === "check") {
    const { project, result } = updateProject(workspace, id, (q) => drawStopCheck(q, { ...(num(v.size, "--size") === undefined ? {} : { size: num(v.size, "--size")! }) }));
    console.log(`${green("Stop check drawn:")} screen these ${result.sample.length} random records (of ${result.remaining} unscreened) to run the test. They come first in: urt screening next ${project.id}`);
    return;
  }
  if (sub === "resolve") {
    const record = num(args[1], "The record");
    const decision = need(args[2], `urt screening resolve ${id} <record> include|exclude|maybe [--criterion e1] [--note "..."] --reviewer <you>`);
    if (record === undefined) throw new Error("Say which record.");
    updateProject(workspace, id, (q) => void resolveConflict(q, { recordId: record, decision: decision as "include", ...(v.criterion ? { criterionId: v.criterion } : {}), by: v.reviewer ?? "reviewer", note: v.note ?? "" }));
    console.log(green("Conflict settled. The earlier decisions stay in the history."));
    return;
  }
  if (sub === "advance") {
    const { result } = updateProject(workspace, id, (q) => startFullText(q));
    console.log(`${green("Full-text stage started:")} ${result.carried} records go on (includes and maybes).`);
    return;
  }
  if (sub === "model") {
    const action = need(args[1], `urt screening model ${id} calibrate|run|on|off|sample [--provider --model]`);
    if (action === "on" || action === "off") {
      updateProject(workspace, id, (q) => setModelReviewer(q, action === "on"));
      console.log(`Model reviewer ${action}.`);
      return;
    }
    if (action === "sample") {
      for (const r of modelExclusionSample(p, num(v.size, "--size") ?? 20)) console.log(`${r.id}\t${r.title}`);
      console.log(dim("These are records the model would exclude. Check them: if any is relevant, do not trust its exclusions."));
      return;
    }
    const model = await buildModel(v);
    console.log(`${cyan("›")} Model: ${model.provider} / ${model.model}${model.remote ? " (remote: the titles and abstracts of the records are sent to this provider)" : " (local)"}`);
    const q = readProject(workspace, id);
    const say = (m: string) => console.log(dim(m));
    if (action === "calibrate") {
      const c = await calibrateModel(q, { model, workspace, say });
      saveProject(workspace, q);
      console.log(`Compared with your first ${c.n} decisions: sensitivity ${c.sensitivity === null ? "-" : pct(c.sensitivity)} (of what you included, what it kept), specificity ${c.specificity === null ? "-" : pct(c.specificity)}.${c.n < 100 ? yellow(" That is fewer than 100: treat the numbers with care.") : ""}\nIf you trust it: urt screening model ${id} on`);
    } else if (action === "run") {
      const r = await runModelReviewer(q, { model, workspace, say });
      saveProject(workspace, q);
      console.log(`${green("Done:")} ${r.calls} call(s).`);
    } else throw new Error("Usage: urt screening model <id> calibrate|run|on|off|sample");
    return;
  }
  if (sub === "export") {
    const format = v.format ?? (v.out?.endsWith(".json") ? "json" : "history");
    const body = format === "history" ? historyCsv(p) : format === "standings" ? standingsCsv(p) : format === "conflicts" ? conflictsCsv(p) : format === "prisma" ? `${JSON.stringify(screeningStatus(p).prisma.counts, null, 2)}\n` : format === "json" ? `${JSON.stringify(p, null, 2)}\n` : null;
    if (body === null) throw new Error("Formats: history (every decision), standings, conflicts, prisma, json.");
    if (v.out) {
      writeFileSync(resolve(v.out), body, "utf8");
      console.log(`${green("Saved:")} ${resolve(v.out)}`);
    } else process.stdout.write(body);
    return;
  }
  throw new Error("Usage: urt screening new|next|decide|status|check|resolve|advance|model|simulate|export|list ...");
}

const command: Command = {
  names: ["screening"],
  options: {
    title: { type: "string" }, tag: { type: "string" }, collection: { type: "string" }, csv: { type: "string" }, ris: { type: "string" }, include: { type: "string" }, exclude: { type: "string" },
    reviewers: { type: "string" }, reviewer: { type: "string" }, stage: { type: "string" }, seed: { type: "string" }, target: { type: "string" }, confidence: { type: "string" }, "no-blind": { type: "boolean" },
    criterion: { type: "string" }, size: { type: "string" }, count: { type: "string" }, note: { type: "string" }, format: { type: "string" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" }, workspace: { type: "string" },
  },
  order: 120,
  help: `  screening new|next|decide|status|simulate|export   Screen records for a review: ranked by what you decide, you decide every one
                    new --title "..." (--tag t | --collection c | --csv f | --ris f) --include "Adults;Sleep" --exclude "Animals;Not a trial" [--reviewers ana,ben]
                    next <id> [--reviewer r]   decide <id> <record> include|exclude|maybe [--criterion e1]   status <id>
                    check <id> (random sample for the stopping test)   resolve|advance|model <id> ...   export <id> [--format history|standings|conflicts|prisma|json]
                    simulate <labelled.csv>   (work saved at 95% recall)   --workspace <folder>`,
  run: ({ dirArg, args, values }) => screeningCommand(dirArg, args.slice(1), values as V),
};

export default command;

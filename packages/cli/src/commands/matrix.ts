// `urt matrix new|run|show|export|score`: the extraction matrix from the command line.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  COLUMN_TYPES, ModelConfig, PRESETS, PROVIDERS, cellOf, createMatrix, createModel, formatScore, listMatrices, matrixCellText, matrixCsv, matrixMarkdown, normalizeColumns, openLibrary,
  parseGold, presetColumn, readMatrix, runMatrix, scoreMatrix, type Column, type ColumnType,
} from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = { workspace?: string; title?: string; columns?: string; works?: string; tag?: string; collection?: string; all?: boolean; redo?: boolean; format?: string; out?: string; provider?: string; model?: string; "base-url"?: string };

/** "design,n,Blind:yes-no,Arm:one-of:RCT|Cohort": preset ids, or Name:type[:options]. */
function parseColumns(spec: string | undefined): Column[] {
  const items = (spec ?? "design,population,n,outcome,effect").split(",").map((x) => x.trim()).filter(Boolean);
  return normalizeColumns(items.map((item) => {
    if (PRESETS.some((p) => p.id === item)) return presetColumn(item);
    const [name, type, options] = item.split(":");
    if (type && !COLUMN_TYPES.includes(type as ColumnType)) throw new Error(`"${type}" is not a column type. Types: ${COLUMN_TYPES.join(", ")}. Presets: ${PRESETS.map((p) => p.id).join(", ")}.`);
    return { name: name!, instruction: name!, type: (type as ColumnType | undefined) ?? "text", options: options?.split("|") };
  }));
}

async function buildModel(v: V) {
  const provider = v.provider ?? "ollama";
  const name = v.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
  // Temperature 0: the same passages give the same answer.
  return createModel(ModelConfig.parse({ provider, name, temperature: 0, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }));
}

const need = (x: string | undefined, usage: string): string => {
  if (!x) throw new Error(`Usage: ${usage}`);
  return x;
};

async function matrixCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (!sub || sub === "list") {
    const list = listMatrices(workspace);
    if (!list.length) return void console.log(dim('No matrices yet. Make one: urt matrix new --title "My review" --tag include'));
    for (const m of list) console.log(`${bold(m.id)}  ${m.title} ${dim(`(${m.works} works, ${m.columns} columns, ${m.cells} cells)`)}`);
    return;
  }
  if (sub === "new") {
    const lib = openLibrary(workspace);
    try {
      const filter = { ...(v.tag ? { tag: v.tag } : {}), ...(v.collection ? { collection: v.collection } : {}) };
      const ids = v.works ? v.works.split(",").map((n) => Number(n.trim())).filter(Number.isFinite) : v.all || v.tag || v.collection ? lib.listWorks({ ...filter, sort: "title" }).map((w) => w.id) : [];
      if (!ids.length) throw new Error("Choose works: --works 1,2,3, --tag <tag>, --collection <path> or --all.");
      const m = createMatrix(workspace, { title: v.title ?? "Extraction matrix", columns: parseColumns(v.columns), works: ids });
      console.log(`${green("Created")} ${bold(m.id)}: ${m.works.length} works, ${m.columns.length} columns (${m.columns.map((c) => c.name).join(", ")}).\nRun it: urt matrix run ${m.id}`);
    } finally {
      lib.close();
    }
    return;
  }
  const id = need(args[0], `urt matrix ${sub} <matrix-id>`);
  if (sub === "run") {
    readMatrix(workspace, id);
    const model = await buildModel(v);
    say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: passages of your papers are sent to this provider)" : " (local)"}`);
    const lib = openLibrary(workspace);
    try {
      const r = await runMatrix(lib, id, { model, redo: v.redo, say });
      const counts = Object.entries(r.cells).map(([k, n]) => `${n} ${k}`).join(", ");
      console.log(`${green("Done:")} ${r.rows} row(s), ${r.calls} model call(s)${counts ? `: ${counts}` : ""}.`);
    } finally {
      lib.close();
    }
    return;
  }
  if (sub === "show") {
    const m = readMatrix(workspace, id);
    const lib = openLibrary(workspace);
    try {
      console.log(bold(m.title));
      for (const w of m.works) {
        console.log(`\n${bold(lib.getWork(w)?.title ?? `work ${w}`)} ${dim(`(work ${w})`)}`);
        for (const c of m.columns) {
          const cell = cellOf(m, w, c.id);
          console.log(`  ${c.name}: ${cell ? matrixCellText(cell) || dim("(empty)") : dim("(not extracted)")}${cell?.flags.length ? yellow(`  [${cell.flags.join("; ")}]`) : ""}${cell && cell.status !== "extracted" ? dim(`  [${cell.status}]`) : ""}`);
          if (cell?.quote) console.log(dim(`    "${cell.quote}" (${cell.section}${cell.page ? `, page ${cell.page}` : ""}, ${cell.passage})`));
        }
      }
    } finally {
      lib.close();
    }
    return;
  }
  if (sub === "export") {
    const m = readMatrix(workspace, id);
    const lib = openLibrary(workspace);
    try {
      const md = (v.format ?? (v.out?.endsWith(".md") ? "md" : "csv")) === "md";
      const body = md ? matrixMarkdown(lib, m) : matrixCsv(lib, m);
      if (v.out) {
        writeFileSync(resolve(v.out), body, "utf8");
        console.log(`${green("Saved:")} ${resolve(v.out)}`);
      } else process.stdout.write(body);
    } finally {
      lib.close();
    }
    return;
  }
  if (sub === "score") {
    const goldFile = need(args[1], "urt matrix score <matrix-id> <gold.csv>");
    const m = readMatrix(workspace, id);
    const lib = openLibrary(workspace);
    try {
      const report = scoreMatrix(m, parseGold(readFileSync(resolve(goldFile), "utf8")), (w) => {
        const work = lib.getWork(w);
        return [String(w), work?.doi ?? "", work?.citekey ?? "", work?.title ?? ""].filter(Boolean);
      });
      console.log(formatScore(report));
      const bad = report.cells.filter((c) => ["deviating", "missed", "invented"].includes(c.category));
      if (bad.length) console.log(`\n${bold("To look at:")}`);
      for (const c of bad) console.log(`  work ${c.work}, ${m.columns.find((x) => x.id === c.column)?.name}: ${c.category}  ${dim(`value "${c.value}" / gold "${c.gold}"`)}`);
    } finally {
      lib.close();
    }
    return;
  }
  throw new Error("Usage: urt matrix new|run|show|export|score|list ...");
}

const command: Command = {
  names: ["matrix"],
  options: { columns: { type: "string" }, works: { type: "string" }, tag: { type: "string" }, collection: { type: "string" }, all: { type: "boolean" }, redo: { type: "boolean" }, out: { type: "string" }, provider: { type: "string" }, model: { type: "string" } },
  order: 110,
  help: `  matrix new|run|show|export|score   Extraction matrix: the same facts from every paper, each with its quote
                    new --title "..." (--tag t | --collection c | --works 1,2 | --all) --columns design,n,"Blind:yes-no"
                    run <id> [--redo] [--provider --model]   show <id>   export <id> [--format csv|md] [--out file]
                    score <id> <gold.csv>   (counts by error type)   --workspace <folder>`,
  run: ({ dirArg, args, values }) => matrixCommand(dirArg, args.slice(1), values as V),
};

export default command;

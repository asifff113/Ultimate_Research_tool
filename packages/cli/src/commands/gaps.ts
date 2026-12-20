// `urt gaps grid|stated|contradictions`: the gap finder from the command line. It reads a matrix and never changes it.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ModelConfig, PROVIDERS, buildGrid, contradictionsCsv, createModel, findContradictions, gapsMarkdown, gridCsv, groupByTheme, openLibrary, quoteStated, readGapFile, readMatrix,
  statedCsv, statedOf, workInfos, gapWorkLabel, writeGapFile, STATED_LABEL, type Axis, type SynonymGroup,
} from "@urt/core";
import { pickLocalModel } from "../run.ts";
import { bold, cyan, dim, green } from "../ui.ts";
import type { Command } from "./index.ts";

type V = { workspace?: string; axes?: string; synonyms?: string; population?: string; outcome?: string; effect?: string; ci?: string; format?: string; out?: string; quote?: boolean; provider?: string; model?: string; "base-url"?: string };

/** "design,year:5,population": a matrix column, or Name:5 to put numbers (or "year") in bins of 5. */
function parseAxes(spec: string): Axis[] {
  return spec.split(",").map((x) => x.trim()).filter(Boolean).map((item) => {
    const [column, bin] = item.split(":");
    if (bin !== undefined && !(Number(bin) > 0)) throw new Error(`"${item}": the number after the colon is the size of a bin, for example year:5.`);
    return { column: column!, ...(bin ? { bin: Math.floor(Number(bin)) } : {}) };
  });
}

/** "students=undergraduates|pupils;exam score=exam": one group per semicolon. */
function parseSynonyms(spec: string): SynonymGroup[] {
  return spec.split(";").map((g) => g.trim()).filter(Boolean).map((g) => {
    const [canonical, aliases] = g.split("=");
    return { canonical: canonical!.trim(), aliases: (aliases ?? "").split("|").map((a) => a.trim()).filter(Boolean) };
  });
}

const need = (x: string | undefined, usage: string): string => {
  if (!x) throw new Error(`Usage: ${usage}`);
  return x;
};

async function gapsCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  if (!sub || !["grid", "stated", "contradictions"].includes(sub)) throw new Error("Usage: urt gaps grid|stated|contradictions <matrix-id> [options]");
  const id = need(args[0], `urt gaps ${sub} <matrix-id>`);
  const m = readMatrix(workspace, id);
  const file = readGapFile(workspace, id);
  const st = file.settings;
  const synonyms = v.synonyms ? parseSynonyms(v.synonyms) : st.synonyms;
  const lib = openLibrary(workspace);
  try {
    const works = workInfos(lib, m);
    const label = (w: number) => gapWorkLabel(works[w], w);
    const emit = (text: string) => {
      if (v.out) {
        writeFileSync(resolve(v.out), text, "utf8");
        console.log(`${green("Saved:")} ${resolve(v.out)}`);
      } else process.stdout.write(text);
    };
    const asCsv = (v.format ?? (v.out?.endsWith(".csv") ? "csv" : v.out?.endsWith(".md") ? "md" : "")) === "csv";
    const asMd = (v.format ?? (v.out?.endsWith(".md") ? "md" : "")) === "md";

    if (sub === "grid") {
      const axes = v.axes ? parseAxes(v.axes) : st.axes;
      if (axes.length < 2) throw new Error("Choose two or three axes: --axes design,population  (a number column or year can be binned: year:5)");
      const g = buildGrid(m, works, axes, synonyms);
      if (asCsv) return emit(gridCsv(g, works));
      if (asMd) return emit(gapsMarkdown(m, works, { grid: g }));
      console.log(`${bold(m.title)}  ${dim(g.axes.map((a) => a.name).join(" × "))}\n${g.coverage}\n`);
      const [first, second, third] = g.axes;
      const rest = third ? third.values : [null];
      for (const z of rest) {
        if (z) console.log(bold(`${third!.name} = ${z.label}`));
        const cell = (a: string, b: string) => g.cells.find((c) => c.keys[0] === a && c.keys[1] === b && (!z || c.keys[2] === z.key))!.count;
        const w = Math.max(8, ...second!.values.map((x) => x.label.length));
        console.log(`${"".padEnd(26)}${second!.values.map((x) => x.label.padStart(w + 2)).join("")}`);
        for (const a of first!.values) console.log(`${a.label.slice(0, 24).padEnd(26)}${second!.values.map((b) => String(cell(a.key, b.key)).padStart(w + 2)).join("")}`);
        console.log();
      }
      console.log(bold(`Candidate gaps (zero or one study in your matrix): ${g.gaps.length}`));
      for (const x of g.gaps) {
        console.log(`  ${x.text}`);
        console.log(dim(x.along.map((a) => `${a.axis} = ${a.value}: ${a.works.length} paper(s)`).join("; ")));
        if (x.count === 1) console.log(dim(`    the one study: ${label(x.works[0]!)}`));
        if (x.mightFill.length) console.log(dim(`    might fill it (a value is unknown): ${x.mightFill.map(label).join("; ")}`));
      }
      if (g.unknown.length) {
        console.log(`\n${bold(`Unknown, not counted (${g.unknown.length}):`)}`);
        for (const u of g.unknown) console.log(`  ${label(u.workId)}  ${dim(u.missing.map((x) => `${x.axis}: ${x.reason}`).join("; "))}`);
      }
      return;
    }

    if (sub === "stated") {
      let f = file;
      if (v.quote) {
        const provider = v.provider ?? "ollama";
        const name = v.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? ""));
        const model = createModel(ModelConfig.parse({ provider, name, temperature: 0, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }));
        console.log(`${cyan("›")} Model: ${model.provider} / ${model.model}${model.remote ? " (remote: passages of your papers are sent to this provider)" : " (local)"}`);
        const r = await quoteStated(lib, m, { model, say: (x) => console.log(`${cyan("›")} ${x}`) });
        f = writeGapFile(workspace, id, { ...file, quoted: { model: `${model.provider}:${model.model}`, time: new Date().toISOString(), dropped: r.dropped, items: r.items } });
        console.log(`${green("Done:")} ${r.items.length} quoted and checked against the papers, ${r.dropped} dropped (the quote was not in the paper).`);
      }
      const s = statedOf(m, f);
      if (asCsv) return emit(statedCsv(s.items, works));
      if (asMd) return emit(gapsMarkdown(m, works, { stated: s.items }));
      if (s.source === "none") return void console.log("This matrix has no limitations column, and no limitations have been quoted yet.\nAdd the preset column \"limitations\" to the matrix, or run: urt gaps stated " + id + " --quote --provider ollama");
      console.log(`${bold(STATED_LABEL)} ${dim(s.source === "column" ? `(matrix column: ${s.columns.join(", ")})` : "(quoted by a model, each quote checked against the paper)")}\n`);
      for (const grp of groupByTheme(s.items)) {
        console.log(bold(`${grp.theme} (${grp.items.length})`));
        for (const i of grp.items) console.log(`  ${i.kind}: ${i.text}\n${dim(`    ${i.quote ? `"${i.quote}"` : "(typed by you)"} · ${label(i.workId)}${i.section ? `, ${i.section}` : ""}${i.page ? `, page ${i.page}` : ""}`)}`);
        console.log();
      }
      return;
    }

    const r = findContradictions(m, works, { population: v.population ?? st.populationColumn, outcome: v.outcome ?? st.outcomeColumn, effect: v.effect ?? st.effectColumn, ci: v.ci ?? st.ciColumn, synonyms });
    if (asCsv) return emit(contradictionsCsv(r, works));
    if (asMd) return emit(gapsMarkdown(m, works, { contradictions: r }));
    console.log(`${r.coverage}\n`);
    for (const g of r.groups.filter((x) => x.pairs.length)) {
      console.log(bold(`${g.population} × ${g.outcome}`));
      for (const p of g.pairs) {
        console.log(`  ${p.kind}`);
        for (const side of [p.a, p.b]) console.log(`    ${label(side.workId)}: ${side.effect}\n${dim(`      ${side.quote ? `"${side.quote}"` : ""}`)}`);
      }
      console.log();
    }
    if (!r.groups.some((g) => g.pairs.length) && !r.needs.length) console.log(dim("No pair points different ways. Values that are worded differently do not match: add a synonym list (--synonyms \"students=undergraduates|pupils\")."));
  } finally {
    lib.close();
  }
}

const command: Command = {
  names: ["gaps"],
  options: { axes: { type: "string" }, synonyms: { type: "string" }, population: { type: "string" }, outcome: { type: "string" }, effect: { type: "string" }, ci: { type: "string" }, quote: { type: "boolean" }, out: { type: "string" }, format: { type: "string" }, provider: { type: "string" }, model: { type: "string" } },
  order: 230,
  help: `  gaps grid|stated|contradictions   Gap finder: what your matrix does not cover, what the authors say is missing, papers that point different ways
                    grid <matrix> --axes design,year:5 [--synonyms "students=pupils|undergraduates"]   stated <matrix> [--quote --provider --model]
                    contradictions <matrix> [--population c --outcome c --effect c --ci c]   each: [--format csv|md] [--out file]   --workspace <folder>`,
  run: ({ dirArg, args, values }) => gapsCommand(dirArg, args.slice(1), values as V),
};

export default command;

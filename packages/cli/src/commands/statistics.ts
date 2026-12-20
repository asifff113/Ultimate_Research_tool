// `urt statistics describe|test|meta|convert`: descriptives, named tests and meta-analysis on a CSV, offline.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MEASURES, MEASURE_INFO, TESTS, TEST_INFO, meanSdFromSummary, readDataset, runDescribe, runMeta, runTest, saveAnalysis, tableToCsv, type Analysis, type MetaSpecInput, type TestName } from "@urt/core";
import { bold, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = Record<string, string | boolean | undefined>;
const str = (v: V, k: string): string | undefined => (typeof v[k] === "string" ? (v[k] as string) : undefined);
const num = (v: V, k: string): number | undefined => {
  const s = str(v, k);
  if (s === undefined) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`--${k} must be a number, not "${s}".`);
  return n;
};

/** "a=tpos,b=tneg" into { a: "tpos", b: "tneg" }. */
function parseMap(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (s ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const [k, ...rest] = part.split("=");
    if (!k || !rest.length) throw new Error(`--map needs pairs like a=tpos,c=cpos (got "${part}").`);
    out[k.trim()] = rest.join("=").trim();
  }
  return out;
}

function show(a: Analysis) {
  console.log(bold(a.title));
  for (const line of a.summary) console.log(`  ${line}`);
  for (const w of a.warnings) console.log(yellow(`  Warning: ${w}`));
}

function output(a: Analysis, v: V) {
  const save = str(v, "save");
  if (save) {
    const r = saveAnalysis(resolve(save), a, { name: str(v, "name") });
    console.log(`\n${green(r.replaced ? "Replaced:" : "Saved:")} ${r.files.join(", ")}`);
    if (r.refs.length) console.log(dim(`The writer can cite these, for example ${r.refs.join(" ")}`));
  }
  const out = str(v, "out");
  if (out) {
    const file = resolve(out);
    writeFileSync(file, tableToCsv(a.table), "utf8");
    const written = [file];
    for (const f of a.figures) {
      const p = join(dirname(file), `${a.name}-${f.name}.svg`);
      writeFileSync(p, f.svg, "utf8");
      written.push(p);
    }
    console.log(`\n${green("Saved:")} ${written.join(", ")}`);
  }
}

function statisticsCommand(sub: string | undefined, args: string[], v: V) {
  const usage = `Usage:
  urt statistics describe <data.csv> [--columns a,b] [--by group]
  urt statistics test <data.csv> --test ${TESTS.join("|")} (--value col --group col | --x col --y col) [--alpha 0.05] [--yates]
  urt statistics meta <data.csv> --measure ${MEASURES.join("|")} --map a=col,... [--effects random|fixed] [--tau REML|DL|PM|ML|SJ|HE] [--ci wald|hksj|hksj-modified]
  urt statistics convert --n 40 --median 12 (--q1 8 --q3 17 | --min 2 --max 30)
Add --save <paper folder> to write results/<name>.csv (cite {{name.row.column}}), the figures and a method record, or --out <file.csv>.`;
  if (sub === "convert") {
    const n = num(v, "n");
    const median = num(v, "median");
    if (n === undefined || median === undefined) throw new Error(usage);
    const r = meanSdFromSummary(
      { n, median, min: num(v, "min"), max: num(v, "max"), q1: num(v, "q1"), q3: num(v, "q3") },
      { mean: (str(v, "mean-method") as "luo" | "wan" | undefined) ?? "luo", sd: (str(v, "sd-method") as "shi" | "wan" | undefined) ?? "shi" },
    );
    console.log(`${bold("Estimated mean")} ${r.mean.toFixed(3)}, ${bold("SD")} ${r.sd.toFixed(3)}`);
    console.log(dim(r.method));
    for (const w of r.warnings) console.log(yellow(`Warning: ${w}`));
    return;
  }
  if (sub !== "describe" && sub !== "test" && sub !== "meta") throw new Error(usage);
  const file = args[0];
  if (!file) throw new Error(usage);
  const ds = readDataset(readFileSync(resolve(file), "utf8"));
  let a: Analysis;
  if (sub === "describe") a = runDescribe(ds, { columns: str(v, "columns")?.split(",").map((x) => x.trim()).filter(Boolean), by: str(v, "by"), name: str(v, "name") });
  else if (sub === "test") {
    const test = str(v, "test") as TestName | undefined;
    if (!test) throw new Error(`Name the test with --test. Never chosen for you. Tests:\n${TESTS.map((t) => `  ${t.padEnd(13)} ${TEST_INFO[t].label}: needs ${TEST_INFO[t].needs}`).join("\n")}`);
    a = runTest(ds, { test, value: str(v, "value"), group: str(v, "group"), x: str(v, "x"), y: str(v, "y"), alpha: num(v, "alpha"), yates: v.yates === true, name: str(v, "name") });
  } else {
    const measure = str(v, "measure");
    if (!measure || !MEASURES.includes(measure as never)) throw new Error(`Name the effect measure with --measure (${MEASURES.join(", ")}). Needs by measure:\n${MEASURES.map((m) => `  ${m.padEnd(4)} ${MEASURE_INFO[m].needs}`).join("\n")}\nMap them with --map, for example --map a=tpos,b=tneg,c=cpos,d=cneg.`);
    const spec: MetaSpecInput = {
      measure: measure as (typeof MEASURES)[number],
      columns: parseMap(str(v, "map")),
      label: str(v, "label"),
      subgroup: str(v, "subgroup"),
      model: (str(v, "effects") as "fixed" | "random" | undefined) ?? "random",
      tauMethod: str(v, "tau") ?? "REML",
      ci: str(v, "ci") ?? "wald",
      level: num(v, "level"),
      predictionDf: str(v, "pi-df") as "k-2" | "k-1" | "z" | undefined,
      variance: str(v, "variance") as "unequal" | "pooled" | undefined,
      leaveOneOut: v.loo === true,
      name: str(v, "name"),
      title: str(v, "title"),
    };
    a = runMeta(ds, Object.fromEntries(Object.entries(spec).filter(([, x]) => x !== undefined)) as MetaSpecInput);
  }
  show(a);
  output(a, v);
}

const command: Command = {
  names: ["statistics", "stats"],
  options: {
    columns: { type: "string" }, by: { type: "string" }, test: { type: "string" }, value: { type: "string" }, group: { type: "string" }, x: { type: "string" }, y: { type: "string" },
    alpha: { type: "string" }, yates: { type: "boolean" }, measure: { type: "string" }, map: { type: "string" }, effects: { type: "string" }, tau: { type: "string" }, ci: { type: "string" },
    level: { type: "string" }, "pi-df": { type: "string" }, variance: { type: "string" }, subgroup: { type: "string" }, label: { type: "string" }, loo: { type: "boolean" }, save: { type: "string" },
    name: { type: "string" }, out: { type: "string" }, title: { type: "string" }, n: { type: "string" }, median: { type: "string" }, q1: { type: "string" }, q3: { type: "string" }, min: { type: "string" },
    max: { type: "string" }, "mean-method": { type: "string" }, "sd-method": { type: "string" },
  },
  order: 160,
  help: `  statistics describe|test|meta|convert   Descriptives, named tests with assumption checks, and meta-analysis on a CSV (offline)
                    describe data.csv [--columns a,b] [--by group]
                    test data.csv --test welch|student|paired|mann-whitney|pearson|spearman|anova|welch-anova|kruskal|chi-square|fisher
                         (--value col --group col | --x col --y col)   the test is never chosen for you
                    meta data.csv --measure OR|RR|RD|MD|SMD|GEN --map a=col,b=col,c=col,d=col [--effects fixed] [--tau REML|DL|PM|ML|SJ|HE]
                         [--ci wald|hksj|hksj-modified] [--subgroup col] [--loo] [--variance unequal|pooled]
                    convert --n 40 --median 12 --q1 8 --q3 17      mean and SD from a median and quartiles or range (Luo, Shi, Wan)
                    --save <paper folder> writes results/, out/figures/ and a method record   --out <file.csv>`,
  run: ({ dirArg, args, values }) => statisticsCommand(dirArg, args.slice(1), values as V),
};

export default command;

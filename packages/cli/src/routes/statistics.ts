// Statistics: /api/statistics/*. Everything is computed here on the computer; nothing is sent anywhere. The data is a
// CSV from one of the papers' results/ folders, or text pasted into the page.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  CI_METHODS, MEASURE_INFO, TAU_METHODS, TEST_INFO, meanSdFromSummary, paths, readDataset, runDescribe, runMeta, runTest, saveAnalysis, toNumber, type Analysis, type Dataset, type DescribeSpec, type FiveNumber, type MetaSpecInput, type TestSpec,
} from "@urt/core";
import type { RouteFactory } from "./index.ts";

interface Source {
  /** A paper of the workspace, and a .csv in its results/ folder. */
  dir?: string;
  file?: string;
  /** Or the CSV text itself. */
  text?: string;
}

const statisticsRoutes: RouteFactory = (s) => {
  const known = (dir: string | undefined): string => {
    if (!dir || !s.projects().some((p) => p.dir === dir)) throw new Error("Unknown paper.");
    return dir;
  };
  const resultFiles = (dir: string): string[] => {
    const r = paths(dir).results;
    return existsSync(r) ? readdirSync(r).filter((f) => f.toLowerCase().endsWith(".csv")).sort() : [];
  };
  const dataset = (src: Source): Dataset => {
    if (src.text !== undefined && src.text.trim()) return readDataset(src.text);
    const dir = known(src.dir);
    const file = basename(src.file ?? "");
    if (!file || !resultFiles(dir).includes(file)) throw new Error("Choose a data file from the paper's results folder, or paste the data.");
    return readDataset(readFileSync(join(paths(dir).results, file), "utf8"));
  };
  const view = (a: Analysis) => ({ kind: a.kind, name: a.name, title: a.title, summary: a.summary, warnings: a.warnings, table: a.table, figures: a.figures, result: a.result });

  return async ({ res, route, json }) => {
    if (route === "GET state") {
      s.send(res, 200, {
        papers: s.projects().map((p) => ({ dir: p.dir, title: p.title, files: resultFiles(p.dir) })),
        tests: TEST_INFO,
        measures: MEASURE_INFO,
        tauMethods: TAU_METHODS,
        ciMethods: CI_METHODS,
      });
      return true;
    }
    if (route === "POST columns") {
      const ds = dataset(await json<Source>());
      const cols = ds.columns.map((name, i) => {
        const filled = ds.rows.map((r) => r[i]!.trim()).filter(Boolean);
        return { name, numeric: filled.length > 0 && filled.every((v) => toNumber(v) !== null), missing: ds.rows.length - filled.length };
      });
      s.send(res, 200, { columns: cols, rows: ds.rows.length, preview: ds.rows.slice(0, 8) });
      return true;
    }
    if (route === "POST analyze") {
      const b = await json<{ source: Source; kind: "describe" | "test" | "meta"; spec: unknown; save?: { dir: string; name?: string } }>();
      const ds = dataset(b.source);
      const a = b.kind === "describe" ? runDescribe(ds, b.spec as DescribeSpec) : b.kind === "test" ? runTest(ds, b.spec as TestSpec) : runMeta(ds, b.spec as MetaSpecInput);
      const saved = b.save ? saveAnalysis(known(b.save.dir), a, { name: b.save.name }) : null;
      s.send(res, 200, { ...view(a), saved });
      return true;
    }
    if (route === "POST convert") {
      const b = await json<FiveNumber & { meanMethod?: "luo" | "wan"; sdMethod?: "shi" | "wan" }>();
      s.send(res, 200, meanSdFromSummary(b, { mean: b.meanMethod, sd: b.sdMethod }));
      return true;
    }
    return false;
  };
};

export default statisticsRoutes;

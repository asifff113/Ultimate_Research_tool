import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const MAIN = join(here, "..", "src", "main.ts");
const DEMO = join(here, "..", "..", "..", "examples", "figure-demo");

const urt = (...args: string[]) => spawnSync(process.execPath, [MAIN, ...args], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
const copyDemo = () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-fig-"));
  cpSync(DEMO, dir, { recursive: true, filter: (src) => !/[\\/]out([\\/]|$)/.test(src) });
  return dir;
};

test("urt figure draws every chart type in the demo and writes SVG, source data, pgfplots and pages", () => {
  const dir = copyDemo();
  try {
    const r = urt("figure", dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const files = readdirSync(join(dir, "out", "figures"));
    assert.ok(files.filter((f) => f.endsWith(".svg")).length >= 7, files.join(", "));
    assert.ok(files.some((f) => f.endsWith("_source_data.csv")));
    assert.ok(files.some((f) => f.endsWith(".tex")));
    assert.ok(existsSync(join(dir, "out", "figures.html")) && existsSync(join(dir, "out", "figures.md")));
    const html = readFileSync(join(dir, "out", "figures.html"), "utf8");
    assert.match(html, /<svg[^>]+width="\d+(\.\d+)?mm"/);
    const tex = files.filter((f) => f.endsWith(".tex")).map((f) => readFileSync(join(dir, "out", "figures", f), "utf8")).join("\n");
    assert.match(tex, /\\begin\{axis\}/);
    assert.doesNotMatch(tex, /inkscape/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urt figure --list validates without writing files, and --profiles lists the journal sizes", () => {
  const dir = copyDemo();
  try {
    const r = urt("figure", dir, "--list");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Figure 1/);
    assert.ok(!existsSync(join(dir, "out", "figures")));
    const p = urt("figure", "--profiles");
    assert.match(p.stdout, /nature/i);
    assert.match(p.stdout, /89/);
    assert.match(p.stdout, /check the journal site/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urt figure with no saved specs infers one per table and saves figures.json", () => {
  const dir = copyDemo();
  try {
    rmSync(join(dir, "figures.json"));
    const r = urt("figure", dir, "--list");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(existsSync(join(dir, "figures.json")));
    const saved = JSON.parse(readFileSync(join(dir, "figures.json"), "utf8"));
    const specs = Array.isArray(saved) ? saved : saved.figures;
    assert.ok(specs.length >= 6);
    assert.ok(specs.every((s: { chartBy?: string }) => s.chartBy === undefined || s.chartBy === "rules"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a figure that breaks a rule is not drawn and the exit code says so", () => {
  const dir = copyDemo();
  try {
    const file = join(dir, "figures.json");
    const saved = JSON.parse(readFileSync(file, "utf8"));
    const specs: { id: string; chart: string; range?: number[] }[] = Array.isArray(saved) ? saved : saved.figures;
    const bar = specs.find((s) => s.chart === "bar")!;
    bar.range = [40, 80]; // a bar axis that does not start at zero (FIG003)
    writeFileSync(file, JSON.stringify(Array.isArray(saved) ? specs : { ...saved, figures: specs }, null, 2));
    const r = urt("figure", dir, "--list");
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /FIG003/);
    assert.match(r.stdout, /Not drawn/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

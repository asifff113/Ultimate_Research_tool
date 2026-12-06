import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const MAIN = join(here, "..", "src", "main.ts");
const DEMO = join(here, "..", "..", "..", "examples", "diagram-demo");

const urt = (...args: string[]) => spawnSync(process.execPath, [MAIN, ...args], { encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
const copyDemo = () => {
  const dir = mkdtempSync(join(tmpdir(), "urt-dgm-"));
  cpSync(DEMO, dir, { recursive: true, filter: (src) => !/[\/]out([\/]|$)/.test(src) });
  return dir;
};

test("urt diagram draws the demo diagrams: SVG, 600 dpi PNG, LaTeX, caption, and a page", () => {
  const dir = copyDemo();
  try {
    const r = urt("diagram", dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Figure 1 survey-pipeline/);
    assert.match(r.stdout, /Figure 3 training-loop/);
    for (const id of ["survey-pipeline", "rag-pipeline", "training-loop"]) for (const ext of ["svg", "png", "tex", "caption.md"]) assert.ok(existsSync(join(dir, "out", "figures", `${id}.${ext}`)), `${id}.${ext}`);
    assert.ok(existsSync(join(dir, "out", "diagrams.html")));
    assert.match(readFileSync(join(dir, "out", "figures", "training-loop.caption.md"), "utf8"), /\*\*Alt text:\*\* Flow diagram/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urt diagram gallery writes one page with every theme, and urt diagram theme saves the pick", () => {
  const dir = copyDemo();
  try {
    const g = urt("diagram", "gallery", dir);
    assert.equal(g.status, 0, g.stdout + g.stderr);
    const html = readFileSync(join(dir, "out", "diagrams-gallery.html"), "utf8");
    for (const theme of ["classic", "clean", "illustrated", "3d", "sketch"]) assert.ok(html.includes(`urt diagram theme rag-pipeline ${theme} LR`), theme);
    const t = urt("diagram", "theme", "survey-pipeline", "sketch", "LR", dir);
    assert.equal(t.status, 0, t.stdout + t.stderr);
    const saved = JSON.parse(readFileSync(join(dir, "diagrams.json"), "utf8")) as { diagrams: { id: string; theme: string; direction: string }[] };
    const s = saved.diagrams.find((d) => d.id === "survey-pipeline")!;
    assert.deepEqual([s.theme, s.direction], ["sketch", "LR"]);
    assert.equal(urt("diagram", "theme", "survey-pipeline", "neon", dir).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urt diagram add reads Mermaid and the text form, and urt diagram --list checks without drawing", () => {
  const dir = copyDemo();
  try {
    const mmd = join(dir, "flow.mmd");
    writeFileSync(mmd, "flowchart LR\n  A[Raw notes] --> B[Claim ledger]\n  B -->|method claims| C[(Diagram)]\n");
    const a = urt("diagram", "add", mmd, dir);
    assert.equal(a.status, 0, a.stdout + a.stderr);
    assert.match(a.stdout, /Saved diagram flow \(3 steps, 2 arrows\)/);
    assert.ok(existsSync(join(dir, "out", "figures", "flow.svg")));
    const txt = join(dir, "small.txt");
    writeFileSync(txt, "title: Small\nx: Data | 3 files\ny: Model\nx -> y : trains\n");
    assert.equal(urt("diagram", "add", txt, dir, "--id", "tiny").status, 0);
    const l = urt("diagram", dir, "--list");
    assert.equal(l.status, 0, l.stdout + l.stderr);
    const bad = urt("diagram", "add", join(dir, "notes.md"), dir);
    assert.notEqual(bad.status, 0, "a notes file is not a diagram");
    const list = urt("diagram", "list", dir);
    assert.match(list.stdout, /flow {2}3 steps, 2 arrows/);
    assert.match(list.stdout, /tiny {2}2 steps, 1 arrows/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urt diagram icons lists the vocabulary and maps a word to the nearest icon", () => {
  const all = urt("diagram", "icons");
  assert.equal(all.status, 0);
  assert.match(all.stdout, /1\d\d icons/);
  const one = urt("diagram", "icons", "retriever");
  assert.match(one.stdout, /retriever is drawn as retrieval/);
  assert.match(urt("diagram", "--text-form").stdout, /Text form/);
});

test("urt diagram propose needs a ledger, because a diagram shows only what the method claims state", () => {
  const dir = copyDemo();
  try {
    const r = urt("diagram", "propose", dir);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /no claim ledger/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("urt diagram flow prints a counts template, checks the sums, and draws a PRISMA or CONSORT chart that cites a method claim", () => {
  const t = urt("diagram", "flow", "prisma", "--template");
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /databases: 1200/);
  assert.equal(urt("diagram", "flow", "nonsense").status, 1);
  const dir = copyDemo();
  try {
    const counts = join(dir, "counts.yaml");
    writeFileSync(counts, t.stdout);
    const ok = urt("diagram", "flow", "prisma", counts, dir);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /Saved flow chart prisma-flow/);
    assert.doesNotMatch(ok.stdout, /minus/, "the template's sums add up");
    assert.ok(existsSync(join(dir, "out", "figures", "prisma-flow.svg")));
    writeFileSync(counts, t.stdout.replace("screened: 1030", "screened: 1000"));
    const bad = urt("diagram", "flow", "prisma", counts, dir);
    assert.match(bad.stdout, /Records identified \(1,240\) minus records removed before screening \(210\) is 1,030, but records screened is 1,000/);
    assert.match(bad.stdout, /fix these counts before it goes in a paper/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

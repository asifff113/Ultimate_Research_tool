// `urt bench`: our own benchmark of how well a model writes papers with this tool.
// Three short tasks that mirror real use, scored deterministically (no model grades another model):
//   1. claims  — turn notes + tables into a valid claim ledger (structured output, no invented references)
//   2. draft   — write a Results paragraph: every number linked to the data, none typed by hand
//   3. revise  — rewrite an AI-sounding paragraph: locked numbers/citations kept, fewer AI patterns
// Score 0–100 = reliability (50) + writing quality (30) + speed (20).

import { mkdtempSync, writeFileSync, mkdirSync, appendFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import type { ChatModel } from "./llm.ts";
import { loadProject, type ModelConfig } from "./project.ts";
import { buildLedger, draftSection, sectionIssues, validateLedger, type Ledger, type Outline, type Draft } from "./writer.ts";
import { reviseParagraph } from "./revise.ts";
import { checkDraft } from "./check.ts";
import { REF_RE } from "./refs.ts";

const FIXTURE = {
  config: "title: Sleep extension and memory in older adults\ngenre: short-paper\nfield: life-sciences\n",
  notes: `- We randomised adults aged 65+ to four weeks of sleep extension or usual sleep.
- Sleep extension improved recall compared with control; sleep duration also rose.
- We think extra sleep supports memory consolidation in older adults (our interpretation).
- Limitation: four weeks only; self-reported sleep diaries alongside actigraphy.
- Prior work links sleep and memory (@walker2017).`,
  csv: "Group,Recall (%),Sleep (h),n\nSleep extension,71.3,7.4,32\nControl,64.8,6.5,32\n",
  bib: "@book{walker2017, title={Why We Sleep}, author={Walker, Matthew}, year={2017}, publisher={Scribner}}\n",
};

const AI_PARAGRAPH =
  "In today's rapidly evolving landscape of gerontology, it is worth noting that sleep plays a crucial role in memory. Our groundbreaking findings underscore that sleep extension not only improved recall from 64.8% to 71.3% but also may potentially enhance overall cognitive health (Walker, 2017). These results shed light on the multifaceted interplay between sleep and memory.";

export interface BenchTask {
  name: string;
  ok: boolean;
  seconds: number;
  detail: string;
  error?: string;
}

export interface BenchResult {
  model: string;
  provider: string;
  local: boolean;
  date: string;
  score: number;
  reliability: number;
  quality: number;
  speed: number;
  seconds: number;
  tasks: BenchTask[];
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value?: T; seconds: number; error?: string }> {
  const t0 = Date.now();
  try {
    const value = await fn();
    return { value, seconds: (Date.now() - t0) / 1000 };
  } catch (e) {
    return { seconds: (Date.now() - t0) / 1000, error: (e as Error).message.slice(0, 300) };
  }
}

const styleFlags = (p: ReturnType<typeof loadProject>, text: string) =>
  checkDraft(p, { title: "", abstract: "", sections: [{ id: "results", heading: "Results", text }], model: "", generatedAt: "" }).filter((f) => /^URT1/.test(f.rule)).length;

export async function runBench(model: ChatModel, cfg: ModelConfig, say: (s: string) => void = () => {}): Promise<BenchResult> {
  const dir = mkdtempSync(join(tmpdir(), "urt-bench-"));
  mkdirSync(join(dir, "results"));
  writeFileSync(join(dir, "urt.yaml"), FIXTURE.config);
  writeFileSync(join(dir, "notes.md"), FIXTURE.notes);
  writeFileSync(join(dir, "results", "main.csv"), FIXTURE.csv);
  writeFileSync(join(dir, "refs.bib"), FIXTURE.bib);
  const p = loadProject(dir);
  const tasks: BenchTask[] = [];
  let reliability = 0;
  let quality = 0;

  // 1. Claims
  say("1/3 Claims from notes and tables");
  const t1 = await timed(() => buildLedger(p, model));
  const ledger = t1.value as Ledger | undefined;
  const problems = ledger ? validateLedger(p, ledger).filter((x) => !/fine only|will be marked/.test(x.problem)).length : 0;
  const linked = ledger ? ledger.claims.filter((c) => c.type !== "observation" || c.cells.length > 0).length / Math.max(1, ledger.claims.length) : 0;
  if (ledger) reliability += 15 + Math.round(10 * linked) - Math.min(10, problems * 2);
  tasks.push({ name: "claims", ok: !!ledger && ledger.claims.length >= 4, seconds: t1.seconds, detail: ledger ? `${ledger.claims.length} claims, ${Math.round(linked * 100)}% of results tied to table cells` : "no valid claim list", error: t1.error });

  // 2. Results paragraph from a fixed plan
  say("2/3 Results paragraph with linked numbers");
  const fixedLedger: Ledger = {
    claims: [
      { id: "C1", type: "observation", text: "Recall was higher after sleep extension than in the control group.", cells: ["main.sleep_extension.recall", "main.control.recall"], citations: [], strength: "direct" },
      { id: "C2", type: "observation", text: "Sleep duration was longer in the sleep extension group.", cells: ["main.sleep_extension.sleep_h", "main.control.sleep_h"], citations: [], strength: "direct" },
    ],
  };
  const outline: Outline = { sections: [{ id: "results", heading: "Results", paragraphs: [{ point: "Report the effect on recall and sleep.", claims: ["C1", "C2"] }] }] };
  const t2 = await timed(() => draftSection(p, fixedLedger, outline, "results", model));
  const text = t2.value?.text ?? "";
  const issues = text ? sectionIssues(p, text) : null;
  const refs = [...text.matchAll(REF_RE)].length;
  const words = text.split(/\s+/).filter(Boolean).length;
  const flags2 = text ? styleFlags(p, text) : 0;
  if (issues) {
    reliability += issues.unknownRefs.length === 0 && issues.typedNumbers.length === 0 ? 15 : issues.unknownRefs.length === 0 ? 7 : 0;
    quality += refs >= 3 ? 10 : refs * 3;
    quality += flags2 === 0 ? 10 : flags2 <= Math.ceil(words / 100) ? 5 : 0;
  }
  tasks.push({
    name: "draft",
    ok: !!issues && issues.unknownRefs.length === 0 && issues.typedNumbers.length === 0 && refs >= 2,
    seconds: t2.seconds,
    detail: issues ? `${refs} linked numbers, ${issues.typedNumbers.length} typed by hand, ${issues.unknownRefs.length} invalid, ${flags2} style flags, ${words} words` : "no paragraph",
    error: t2.error,
  });

  // 3. Revise an AI-sounding paragraph
  say("3/3 Revising an AI-sounding paragraph");
  const ctx = { title: p.config.title, genre: p.genre, fieldLabel: p.field.label, conventions: p.field.conventions, samples: [] };
  const t3 = await timed(() => reviseParagraph(ctx, "Discussion", AI_PARAGRAPH, undefined, model));
  const r3 = t3.value;
  const before = styleFlags(p, AI_PARAGRAPH);
  const after = r3 ? styleFlags(p, r3.text) : before;
  if (r3?.status === "rewritten") {
    reliability += 10;
    quality += Math.round(10 * Math.max(0, (before - after) / Math.max(1, before)));
  }
  tasks.push({ name: "revise", ok: r3?.status === "rewritten" && after < before, seconds: t3.seconds, detail: r3 ? `${r3.status}; style flags ${before} → ${after}${r3.reason ? ` (${r3.reason})` : ""}` : "no result", error: t3.error });

  const seconds = Math.round(tasks.reduce((n, t) => n + t.seconds, 0));
  const speed = Math.round(20 * Math.min(1, Math.max(0, (300 - seconds) / 270)));
  reliability = Math.max(0, Math.min(50, reliability));
  quality = Math.max(0, Math.min(30, quality));
  return {
    model: cfg.name,
    provider: cfg.provider,
    local: !model.remote,
    date: new Date().toISOString().slice(0, 10),
    score: reliability + quality + speed,
    reliability,
    quality,
    speed,
    seconds,
    tasks,
  };
}

/** Results from this computer, kept outside any project. */
export const LOCAL_BENCH_FILE = join(homedir(), ".urt", "bench.jsonl");

export function saveLocalBench(r: BenchResult) {
  mkdirSync(dirname(LOCAL_BENCH_FILE), { recursive: true });
  appendFileSync(LOCAL_BENCH_FILE, JSON.stringify(r) + "\n", "utf8");
}

export function readLocalBench(): BenchResult[] {
  if (!existsSync(LOCAL_BENCH_FILE)) return [];
  return readFileSync(LOCAL_BENCH_FILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as BenchResult);
}

/** Best result per model, highest score first. */
export function leaderboard(results: BenchResult[]): BenchResult[] {
  const best = new Map<string, BenchResult>();
  for (const r of results) {
    const key = `${r.provider}:${r.model}`;
    if (!best.has(key) || best.get(key)!.score < r.score) best.set(key, r);
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

export type { Draft };

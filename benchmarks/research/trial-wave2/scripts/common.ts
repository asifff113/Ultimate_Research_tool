// Shared helpers for the wave-2 trial. Every model call goes through the real `urt` command (the same path a user takes),
// with the local Ollama model named on the command line. Run from the repository root.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

export const MODEL = process.env.TRIAL_MODEL ?? "gemma4:12b";
export const WORKSPACE = resolve(process.env.TRIAL_WORKSPACE ?? join(tmpdir(), "urt-wave2-trial"));
export const CORPUS = resolve("packages/core/test/fixtures/corpus");
export const RESULTS = resolve(process.env.TRIAL_RESULTS ?? "benchmarks/research/trial-wave2/results");

export function ensureDir(p: string): string {
  mkdirSync(p, { recursive: true });
  return p;
}

/** Runs `urt <args>` with the repository CLI. Returns stdout, stderr and the wall-clock seconds. */
export function urt(args: string[]): { stdout: string; stderr: string; status: number; seconds: number } {
  const started = Date.now();
  try {
    const stdout = execFileSync(process.execPath, ["packages/cli/src/main.ts", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
    return { stdout, stderr: "", status: 0, seconds: (Date.now() - started) / 1000 };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; status?: number };
    return { stdout: err.stdout ?? "", stderr: err.stderr ?? String(e), status: err.status ?? 1, seconds: (Date.now() - started) / 1000 };
  }
}

export const urtArgs = (...extra: string[]) => ["--workspace", WORKSPACE, ...extra];

export function loadQuestions(): { id: string; type: string; question: string; answer: string; papers: string[] }[] {
  return JSON.parse(readFileSync(join(CORPUS, "gold-questions.json"), "utf8"));
}

export function csv(rows: (string | number | boolean)[][]): string {
  return rows.map((r) => r.map((c) => {
    const s = String(c);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(",")).join("\n") + "\n";
}

export { existsSync };

/** The YAML header of a corpus paper: only the flat `key: value` lines (the authors list is read by the caller). */
export function readHeader(text: string): Record<string, string> {
  const block = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const out: Record<string, string> = {};
  for (const line of block.split("\n")) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) out[m[1]!] = m[2]!.replace(/^"(.*)"$/, "$1");
  }
  return out;
}

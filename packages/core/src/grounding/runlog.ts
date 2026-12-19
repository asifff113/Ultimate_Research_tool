// The run log: one JSON line per model run in <workspace>/library/runs.jsonl, so an answer from "ask your
// library" or the extraction matrix can be reproduced and checked later: what was asked, of which model, with
// what prompt (kept in full, with its hash), which chunks were shown, and which claims were kept and which were dropped and why.
// It stays on this computer, like the library. It holds your questions and the claims, never keys.

import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { libraryPaths } from "../library/db.ts";
import type { DropReason, GroundedClaim } from "./index.ts";

export interface RunInput {
  /** The tool that made the run: "ask-library", "matrix", "reader-explain" … */
  tool: string;
  provider: string;
  model: string;
  temperature?: number;
  /** The prompt as sent. It is stored in full, so the run can be repeated exactly, and hashed. */
  prompt?: string;
  /** Its hash, when the caller has only that. Ignored when `prompt` is given. */
  promptHash?: string;
  /** The question or task in the user's words. */
  query: string;
  /** Ids of the chunks the model was shown (`ChunkHit.chunkId`). */
  chunks: number[];
  /** What grounding made of the model's claims. */
  claims: GroundedClaim[];
  /** Anything else worth keeping (the prompt's version, the retrieval settings). */
  extra?: Record<string, unknown>;
}

export interface RunRecord {
  /** Shown to the user so an answer can name the run it came from. */
  id: string;
  time: string;
  tool: string;
  provider: string;
  model: string;
  temperature: number | null;
  promptHash: string;
  /** The full prompt; absent when the caller gave only a hash. */
  prompt?: string;
  query: string;
  chunks: number[];
  kept: { sentence: string; quote: string; workId: number; passage: string; fileId: number | null }[];
  dropped: { sentence: string; quote: string; workId: number; reason: DropReason; detail: string }[];
  extra?: Record<string, unknown>;
}

/** Where the log is: the workspace folder, or a library (anything with a `dir`). */
export type RunLogPlace = string | { dir: string };

const fileOf = (where: RunLogPlace) => join(typeof where === "string" ? libraryPaths(where).dir : where.dir, "runs.jsonl");

export const hashPrompt = (prompt: string) => createHash("sha256").update(prompt).digest("hex");

/** Appends the run to the log and returns it (with its id). */
export function recordRun(where: RunLogPlace, input: RunInput, now: Date = new Date()): RunRecord {
  const stamp = now.toISOString();
  const record: RunRecord = {
    id: `run-${stamp.replace(/\D/g, "").slice(0, 14)}-${randomBytes(3).toString("hex")}`,
    time: stamp,
    tool: input.tool,
    provider: input.provider,
    model: input.model,
    temperature: input.temperature ?? null,
    promptHash: input.prompt === undefined ? (input.promptHash ?? "") : hashPrompt(input.prompt),
    ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
    query: input.query,
    chunks: input.chunks,
    kept: input.claims.filter((c) => c.status === "kept" && c.passage).map((c) => ({ sentence: c.sentence, quote: c.quote, workId: c.passage!.workId, passage: c.passage!.passage, fileId: c.passage!.fileId })),
    dropped: input.claims.filter((c) => c.status === "dropped").map((c) => ({ sentence: c.sentence, quote: c.quote, workId: c.claim.workId, reason: c.reason!, detail: c.detail })),
    ...(input.extra ? { extra: input.extra } : {}),
  };
  const file = fileOf(where);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
  return record;
}

/** The runs in the log, oldest first; a line that cannot be read is skipped. */
export function readRuns(where: RunLogPlace): RunRecord[] {
  const file = fileOf(where);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    if (!line.trim()) return [];
    try {
      return [JSON.parse(line) as RunRecord];
    } catch {
      return [];
    }
  });
}

export const findRun = (where: RunLogPlace, id: string): RunRecord | undefined => readRuns(where).find((r) => r.id === id);

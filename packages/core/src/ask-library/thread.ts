// Conversations with the library, saved in <workspace>/library/threads/<id>.json. A thread keeps each question
// with its full answer (sentences, citations, what was dropped, the run id), so it can be reopened and its
// quotes seen again. A follow-up sends the earlier questions and the kept sentences to the model, and every new
// sentence is checked again against the stored text.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Library } from "../library/index.ts";
import { askLibrary, type AskOptions, type AskScope, type HistoryTurn, type LibraryAnswer } from "./index.ts";

export interface Thread {
  id: string;
  /** The first question. */
  title: string;
  created: string;
  updated: string;
  scope: AskScope;
  turns: LibraryAnswer[];
}

export interface ThreadSummary {
  id: string;
  title: string;
  updated: string;
  turns: number;
}

const ID = /^t-\d{14}-[0-9a-f]{6}$/;
/** How many earlier turns the model is shown. */
const KEEP_TURNS = 4;

const dirOf = (lib: Library) => join(lib.dir, "threads");
const fileOf = (lib: Library, id: string) => {
  if (!ID.test(id)) throw new Error("Unknown conversation.");
  return join(dirOf(lib), `${id}.json`);
};

export function newThreadId(now: Date = new Date()): string {
  return `t-${now.toISOString().replace(/\D/g, "").slice(0, 14)}-${randomBytes(3).toString("hex")}`;
}

export function loadThread(lib: Library, id: string): Thread | undefined {
  const file = fileOf(lib, id);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Thread;
  } catch {
    return undefined;
  }
}

export function saveThread(lib: Library, thread: Thread): void {
  const file = fileOf(lib, thread.id);
  mkdirSync(dirOf(lib), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(thread, null, 1)}\n`, "utf8");
  renameSync(tmp, file);
}

/** The conversations, newest first. */
export function listThreads(lib: Library): ThreadSummary[] {
  const dir = dirOf(lib);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      const t = loadThread(lib, f.slice(0, -5));
      return t ? [{ id: t.id, title: t.title, updated: t.updated, turns: t.turns.length }] : [];
    })
    .sort((a, b) => b.updated.localeCompare(a.updated) || b.id.localeCompare(a.id));
}

export function deleteThread(lib: Library, id: string): void {
  rmSync(fileOf(lib, id), { force: true });
}

/** What the model is told of the earlier turns: each question and the sentences that were kept (not the ones dropped). */
export function historyOf(thread: Thread): HistoryTurn[] {
  return thread.turns.slice(-KEEP_TURNS).map((t) => ({ question: t.question, answer: t.found ? t.sentences.map((s) => s.text).join(" ") : "The library did not answer this." }));
}

/**
 * Asks a question in a conversation (a new one when `threadId` is not given) and saves the turn. A follow-up
 * keeps the scope of the conversation unless a new one is given.
 */
export async function askInThread(lib: Library, question: string, opts: AskOptions & { threadId?: string }): Promise<{ thread: Thread; turn: LibraryAnswer }> {
  const now = new Date().toISOString();
  const existing = opts.threadId ? loadThread(lib, opts.threadId) : undefined;
  if (opts.threadId && !existing) throw new Error("Unknown conversation.");
  const thread: Thread = existing ?? { id: newThreadId(), title: question.trim().slice(0, 120), created: now, updated: now, scope: opts.scope ?? {}, turns: [] };
  const scope = opts.scope ?? thread.scope;
  const turn = await askLibrary(lib, question, { ...opts, scope, threadId: thread.id, history: existing ? historyOf(existing) : [] });
  thread.turns.push(turn);
  thread.scope = scope;
  thread.updated = new Date().toISOString();
  saveThread(lib, thread);
  return { thread, turn };
}

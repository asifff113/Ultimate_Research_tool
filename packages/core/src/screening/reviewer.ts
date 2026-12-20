// The model as a second reviewer. It sees one record at a time: the title, the abstract and the criteria, nothing
// else. It answers include, exclude or unsure with a quote from the title or abstract. A vote whose quote is not
// in the record becomes "unsure", and "unsure" counts as include. The model never excludes a record by itself:
// its votes only keep records in, and a sample of its exclusions is shown to a person.

import { z } from "zod";
import { flat } from "../grounding/quotes.ts";
import { hashPrompt, recordRun } from "../grounding/runlog.ts";
import type { ChatModel } from "../llm.ts";
import { structured } from "../llm.ts";
import { finalStandings, latestVotes } from "./decisions.ts";
import { isRelevant, screeningScopeOf, type Calibration, type ModelVote, type ScreeningProject, type ScreenRecord } from "./model.ts";

const Reply = z.object({ vote: z.enum(["include", "exclude", "unsure"]), quote: z.string().default(""), reason: z.string().default("") });

const SYSTEM = "You are a second reviewer in a systematic review. You decide from the title and abstract you are given and nothing else: never from outside knowledge. For an include or an exclude you copy, word for word, the part of the title or abstract that supports it. If the title and abstract do not let you decide, you answer unsure. You never guess.";

export const MIN_QUOTE = 12;

export function promptFor(p: ScreeningProject, r: ScreenRecord): { system: string; user: string } {
  const list = (kind: "include" | "exclude") => p.criteria.filter((c) => c.kind === kind).map((c) => `- ${c.text}`).join("\n") || "- (none given)";
  return {
    system: SYSTEM,
    user: `Include a record that meets the inclusion criteria and none of the exclusion criteria.

Inclusion criteria:
${list("include")}

Exclusion criteria:
${list("exclude")}

Title: ${r.title}
Abstract: ${r.abstract || "(no abstract)"}

Answer with: vote (include, exclude or unsure), quote (the exact words from the title or abstract that support the vote, copied character for character; empty for unsure), reason (one short sentence).`,
  };
}

/** The vote after checking the quote: a vote without a quote that is really in the record is "unsure". */
export function checkVote(r: ScreenRecord, raw: z.infer<typeof Reply>): Pick<ModelVote, "vote" | "quote" | "reason" | "claimed"> {
  if (raw.vote === "unsure") return { vote: "unsure", quote: "", reason: raw.reason, claimed: "" };
  const quote = raw.quote.trim();
  const inRecord = quote.length >= MIN_QUOTE && flat(`${r.title}\n${r.abstract}`).includes(flat(quote));
  if (inRecord) return { vote: raw.vote, quote, reason: raw.reason, claimed: "" };
  return { vote: "unsure", quote: "", reason: quote ? "The quote is not in the title or abstract." : "No quote was given.", claimed: raw.vote };
}

export interface ReviewRun {
  calls: number;
  votes: ModelVote[];
  runId: string;
}

/**
 * One call per record, in order, at the model's own temperature (build it with 0). The votes are added to the project.
 * `workspace` is given to keep the run in the run log of the library.
 */
export async function runModelReviewer(p: ScreeningProject, o: { model: ChatModel; recordIds?: number[]; workspace?: string; say?: (s: string) => void; now?: () => Date }): Promise<ReviewRun> {
  const now = o.now ?? (() => new Date());
  const ids = new Set(o.recordIds ?? screeningScopeOf(p).map((r) => r.id));
  const have = latestVotes(p);
  const todo = screeningScopeOf(p).filter((r) => ids.has(r.id) && !have.has(r.id));
  const votes: ModelVote[] = [];
  let calls = 0;
  for (const r of todo) {
    o.say?.(`Model reviewer: ${votes.length + 1} of ${todo.length}`);
    const req = promptFor(p, r);
    let vote: ModelVote;
    try {
      calls++;
      const raw = await structured(o.model, Reply, req);
      vote = { recordId: r.id, stage: p.stage, ...checkVote(r, raw), at: now().toISOString() };
    } catch (e) {
      vote = { recordId: r.id, stage: p.stage, vote: "unsure", quote: "", reason: `The model gave no usable answer: ${(e as Error).message.slice(0, 120)}`, claimed: "", at: now().toISOString() };
    }
    votes.push(vote);
    p.model.votes.push(vote);
  }
  p.model.provider = o.model.provider;
  p.model.name = o.model.model;
  const runId = o.workspace
    ? recordRun(o.workspace, {
        tool: "screening",
        provider: o.model.provider,
        model: o.model.model,
        temperature: 0,
        prompt: `${SYSTEM}\n\n${promptFor(p, { id: 0, title: "{title}", abstract: "{abstract}", authors: [], year: "", doi: "" }).user}`,
        query: `Screening "${p.title}", ${p.stage}: ${todo.length} records`,
        chunks: [],
        claims: [],
        extra: { project: p.id, stage: p.stage, records: todo.length, unsure: votes.filter((v) => v.vote === "unsure").length, quoteNotFound: votes.filter((v) => v.claimed).length, criteriaHash: hashPrompt(JSON.stringify(p.criteria)) },
      }).id
    : "";
  return { calls, votes, runId };
}

/** How the model's votes compare with what the humans decided (unsure counts as include, as in the rule). */
export function calibrationOf(p: ScreeningProject, now: Date = new Date(), limit = 100): Calibration {
  const standing = finalStandings(p);
  const votes = latestVotes(p);
  // The first decisions in the order they were made.
  const order: number[] = [];
  for (const d of p.decisions) if (d.stage === p.stage && !order.includes(d.recordId)) order.push(d.recordId);
  let tp = 0;
  let fn = 0;
  let tn = 0;
  let fp = 0;
  let n = 0;
  for (const id of order) {
    if (n >= limit) break;
    const f = standing.get(id);
    const v = votes.get(id);
    if (!f || !v || f.standing === "pending" || f.standing === "conflict") continue;
    const human = isRelevant(f.standing);
    const model = v.vote !== "exclude";
    n++;
    if (human && model) tp++;
    else if (human) fn++;
    else if (model) fp++;
    else tn++;
  }
  return { n, tp, fn, tn, fp, sensitivity: tp + fn ? tp / (tp + fn) : null, specificity: tn + fp ? tn / (tn + fp) : null, at: now.toISOString() };
}

/** Runs the model on the first human decisions (up to `limit`), stores how it compares, and returns that. */
export async function calibrateModel(p: ScreeningProject, o: { model: ChatModel; limit?: number; workspace?: string; say?: (s: string) => void; now?: () => Date }): Promise<Calibration> {
  const limit = o.limit ?? 100;
  const order: number[] = [];
  for (const d of p.decisions) if (d.stage === p.stage && !order.includes(d.recordId)) order.push(d.recordId);
  await runModelReviewer(p, { model: o.model, recordIds: order.slice(0, limit), ...(o.workspace ? { workspace: o.workspace } : {}), ...(o.say ? { say: o.say } : {}), ...(o.now ? { now: o.now } : {}) });
  p.model.calibration = calibrationOf(p, (o.now ?? (() => new Date()))(), limit);
  return p.model.calibration;
}

export const CALIBRATION_ENOUGH = 100;

/** The model's second vote counts only after it has been compared with human decisions. */
export function setModelReviewer(p: ScreeningProject, on: boolean) {
  if (on && !p.model.calibration) throw new Error("Compare the model with your own decisions first (calibrate): its vote is not used before that.");
  if (on && p.model.calibration!.n === 0) throw new Error("Calibration found no record that both you and the model decided.");
  p.model.enabled = on;
}

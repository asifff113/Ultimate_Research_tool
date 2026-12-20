// Pre-filling: a model proposes an answer to each signalling question with a quote from the study. This is a
// suggestion, never a result: it is stored apart from the answer, shown as a suggestion, and counts for nothing
// until a person confirms it. Same checks as everywhere ("grounded or dropped"): a quote that is not in the
// work drops the suggestion, and so does an answer that is not one of the question's allowed answers. The model
// is built by the caller with temperature 0. It needs the official question text, which a person supplies
// (questions.ts): without it there is nothing the model could be asked.

import { z } from "zod";
import { groundClaims, hashPrompt, recordRun, type ClaimInput, type GroundedClaim } from "../grounding/index.ts";
import type { Library, LicenseFilter } from "../library/index.ts";
import type { LibraryWork } from "../library/model.ts";
import { structured, type ChatModel } from "../llm.ts";
import { answerAt } from "./answers.ts";
import { ANSWER_LABELS, questionKey, type Assessment, type AnswerValue, type Variant } from "./model.ts";
import type { QuestionTexts } from "./questions.ts";
import { readAssessment, updateAssessment } from "./store.ts";
import { loadTool, variantOf } from "./tools.ts";

export interface PrefillOptions {
  model: ChatModel;
  questions: QuestionTexts;
  /** Only these domains (default: all). */
  domains?: string[];
  /** Ask again for questions that already have a suggestion. Confirmed answers are never touched. */
  redo?: boolean;
  /** Chunks fetched for each question (default 3). */
  perQuestion?: number;
  /** Characters of text shown to the model per call (default 12000). */
  budget?: number;
  licensed?: LicenseFilter;
  say?: (s: string) => void;
  now?: () => Date;
}

export interface PrefillSummary {
  calls: number;
  suggested: number;
  dropped: number;
  skipped: number;
  runIds: string[];
}

const Reply = z.object({ answers: z.array(z.object({ id: z.string(), answer: z.string(), quote: z.string(), passage: z.string() })) });

const SYSTEM =
  "You help a reviewer fill in a risk-of-bias assessment of one study. You use only the passages given, never outside knowledge. For every question you give one of the allowed answers and, when the answer rests on the study's own words, the exact words copied from one passage. When the passages do not say, you answer NI (no information) and leave the quote empty. You never guess; a person will check every answer.";

interface Context {
  listing: string;
  chunkIds: number[];
  empty: boolean;
}

function contextFor(lib: Library, work: LibraryWork, texts: string[], o: { perQuestion: number; budget: number; licensed?: LicenseFilter }): Context {
  const lists = texts.map((t) => lib.search(t, { workIds: [work.id], limit: o.perQuestion, ...(o.licensed === undefined ? {} : { licensed: o.licensed }) }));
  const picked = new Map<number, (typeof lists)[number][number]>();
  let chars = 0;
  for (let rank = 0; rank < o.perQuestion; rank++) {
    for (const list of lists) {
      const hit = list[rank];
      if (!hit || picked.has(hit.chunkId) || chars + hit.text.length > o.budget) continue;
      picked.set(hit.chunkId, hit);
      chars += hit.text.length;
    }
  }
  const hits = [...picked.values()].sort((a, b) => a.fileId - b.fileId || a.passageIds[0]!.localeCompare(b.passageIds[0]!, undefined, { numeric: true }));
  const seen = new Set<string>();
  const blocks = hits.map((h) =>
    h.passages
      .filter((p) => !seen.has(`${h.fileId}:${p.id}`) && seen.add(`${h.fileId}:${p.id}`))
      .map((p) => `[${p.id}] (${p.section}${p.page ? `, page ${p.page}` : ""}) ${p.text}`)
      .join("\n"),
  );
  if (!hits.length) {
    let used = 0;
    for (const { doc } of lib.documentsOf(work.id, o.licensed === undefined ? {} : { licensed: o.licensed }).slice(0, 1)) {
      const lines: string[] = [];
      for (const p of doc.passages) {
        if (used + p.text.length > o.budget / 3) break;
        used += p.text.length;
        lines.push(`[${p.id}] (${p.section}${p.page ? `, page ${p.page}` : ""}) ${p.text}`);
      }
      blocks.push(lines.join("\n"));
    }
  }
  if (work.abstract) blocks.push(`[Title] ${work.title}\n[Abstract] ${work.abstract}`);
  return { listing: blocks.filter(Boolean).join("\n\n"), chunkIds: hits.map((h) => h.chunkId), empty: !blocks.filter(Boolean).length };
}

interface Asked {
  id: string;
  key: string;
  text: string;
  answers: AnswerValue[];
}

function promptFor(work: LibraryWork, outcome: string, asked: Asked[], ctx: Context): { system: string; user: string } {
  const list = asked.map((q, i) => `${i + 1}. question id "${q.id}": ${q.text}\n   Allowed answers: ${q.answers.filter((a) => a !== "NA").map((a) => `${a} (${ANSWER_LABELS[a].toLowerCase()})`).join(", ")}.`).join("\n");
  return {
    system: SYSTEM,
    user: `Study: ${work.title}${outcome ? `\nResult being assessed: ${outcome}` : ""}

Passages (the only text you may use):
${ctx.listing}

Questions:
${list}

For every question give: id (the question id), answer (one of its allowed answers), quote, passage.
- quote: the exact words from ONE passage that support the answer, copied character for character (at least 20 characters). Never paraphrase inside "quote".
- passage: the id of that passage, for example "P7" (empty for the title or abstract).
- If the passages do not say, answer NI and leave quote and passage empty.`,
  };
}

/** What the model said about one question, checked. */
type Checked = { ok: true; value: AnswerValue; claim?: GroundedClaim } | { ok: false; reason: string; detail: string };

/**
 * Asks the model about the questions of every domain (one call per domain), keeps the answers whose quote is in
 * the work, and stores them as suggestions. Saved after each domain. A confirmed answer is never changed.
 */
export async function prefillAssessment(lib: Library, id: string, opts: PrefillOptions): Promise<PrefillSummary> {
  const say = opts.say ?? (() => {});
  const now = opts.now ?? (() => new Date());
  const sizes = { perQuestion: opts.perQuestion ?? 3, budget: opts.budget ?? 12_000, licensed: opts.licensed };
  const start = readAssessment(lib.workspace, id);
  const tool = loadTool(start.tool);
  const work = lib.getWork(start.workId);
  const summary: PrefillSummary = { calls: 0, suggested: 0, dropped: 0, skipped: 0, runIds: [] };
  if (!work || work.removed) throw new Error("This work is not in the library any more.");
  for (const d of tool.domains) {
    if (opts.domains && !opts.domains.includes(d.id)) continue;
    const current = readAssessment(lib.workspace, id);
    const v: Variant = variantOf(tool, d.id, current.variants);
    const asked: Asked[] = [];
    for (const q of v.questions) {
      const key = questionKey(d.id, v.id, q.id);
      const have = current.answers[key];
      const text = opts.questions.get(d.id, v.id, q.id);
      if (have?.confirmed || (have?.suggestion && !opts.redo) || !text) {
        summary.skipped++;
        continue;
      }
      asked.push({ id: q.id, key, text, answers: q.answers });
    }
    say(`${d.name}${asked.length ? `: ${asked.length} question(s)` : ": nothing to ask"}`);
    if (!asked.length) continue;
    const time = now().toISOString();
    const ctx = contextFor(lib, work, asked.map((q) => q.text), sizes);
    const results = new Map<string, Checked>();
    const said = new Map<string, z.infer<typeof Reply>["answers"][number]>();
    let runId = "";
    if (ctx.empty) {
      for (const q of asked) results.set(q.key, { ok: false, reason: "no-text", detail: "This work has no stored text or abstract in your library." });
    } else {
      const prompt = promptFor(work, current.outcome, asked, ctx);
      summary.calls++;
      let reply: z.infer<typeof Reply> | null = null;
      let error = "";
      try {
        reply = await structured(opts.model, Reply, prompt);
      } catch (e) {
        error = (e as Error).message.slice(0, 200);
      }
      if (!reply) {
        for (const q of asked) results.set(q.key, { ok: false, reason: "model-error", detail: `The model did not answer: ${error}` });
      } else {
        const claims: ClaimInput[] = [];
        const claimOf = new Map<string, number>();
        for (const q of asked) {
          const s = reply.answers.find((x) => x.id === q.id);
          if (!s) {
            results.set(q.key, { ok: false, reason: "no-answer", detail: "The model gave no answer to this question." });
            continue;
          }
          said.set(q.key, s);
          const value = s.answer.trim().toUpperCase() as AnswerValue;
          if (!q.answers.includes(value)) {
            results.set(q.key, { ok: false, reason: "not-allowed", detail: `"${s.answer}" is not an allowed answer to this question (${q.answers.join(", ")}).` });
          } else if (value === "NI" || value === "NA") {
            results.set(q.key, { ok: true, value });
          } else if (!s.quote.trim()) {
            results.set(q.key, { ok: false, reason: "no-quote", detail: "The answer has no quote from the study to support it." });
          } else {
            claimOf.set(q.key, claims.length);
            // The quote stands for the sentence: what is checked is that these words are in this work.
            claims.push({ sentence: s.quote.trim(), workId: work.id, quote: s.quote, ...(/^P\d+$/i.test(s.passage.trim()) ? { passage: s.passage.trim() } : {}) });
          }
        }
        const grounded = groundClaims(lib, claims, opts.licensed === undefined ? {} : { licensed: opts.licensed });
        const run = recordRun(
          lib,
          {
            tool: "risk-of-bias",
            provider: opts.model.provider,
            model: opts.model.model,
            temperature: 0,
            prompt: `${prompt.system}\n\n${prompt.user}`,
            query: `${tool.name} ${d.name} / ${work.title}`,
            chunks: ctx.chunkIds,
            claims: grounded,
            extra: { assessment: id, workId: work.id, tool: tool.id, domain: d.id, promptHash: hashPrompt(prompt.user) },
          },
          now(),
        );
        runId = run.id;
        summary.runIds.push(run.id);
        for (const [key, at] of claimOf) {
          const g = grounded[at]!;
          const value = said.get(key)!.answer.trim().toUpperCase() as AnswerValue;
          results.set(key, g.status === "kept" ? { ok: true, value, claim: g } : { ok: false, reason: g.reason ?? "no-answer", detail: g.detail });
        }
      }
    }
    // Written against the file as it is now: an answer confirmed while the model was working is left alone.
    updateAssessment(lib.workspace, id, (a) => {
      a.model = `${opts.model.provider}:${opts.model.model}`;
      for (const q of asked) {
        const r = results.get(q.key);
        if (!r) continue;
        const cur = answerAt(a, q.key);
        if (cur.confirmed) continue;
        if (r.ok) {
          const p = r.claim?.passage;
          cur.suggestion = { value: r.value, time, runId, quote: r.claim?.quote ?? "", passage: p?.passage ?? "", section: p?.section ?? "", page: p?.page ?? 0, fileId: p?.fileId ?? null, fileName: p?.fileName ?? "", fromAbstract: p?.fromAbstract ?? false };
          cur.rejected = null;
          summary.suggested++;
        } else {
          const s = said.get(q.key);
          cur.suggestion = null;
          cur.rejected = { value: s?.answer ?? "", quote: s?.quote ?? "", reason: r.reason, detail: r.detail, runId };
          summary.dropped++;
        }
      }
    }, now());
  }
  return summary;
}

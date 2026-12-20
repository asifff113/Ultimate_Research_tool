// PaperReading one paper for one question. The model answers { verdict, finding, quote, design, sample size } and
// every part is checked with the grounding service: the verdict stands only if its quote is in the paper and
// the numbers of its finding are in the quoted paragraph. A design or sample size whose quote is not found is
// shown as "not stated", never guessed. The model runs at temperature 0 (the caller builds it that way).

import { z } from "zod";
import { groundClaims, hashPrompt, recordRun, type ClaimInput, type GroundedClaim } from "../grounding/index.ts";
import type { Library } from "../library/index.ts";
import { structured, type ChatModel } from "../llm.ts";
import { DESIGNS, VERDICTS, type Design, type PaperResult, type Verdict } from "./model.ts";
import type { Work } from "../sources/types.ts";

const Reply = z.object({
  verdict: z.enum(VERDICTS),
  finding: z.string(),
  quote: z.string(),
  passage: z.string().default(""),
  design: z.enum([...DESIGNS, "not stated"]),
  design_quote: z.string().default(""),
  sample_size: z.string().default(""),
  sample_quote: z.string().default(""),
});

const SYSTEM = "You read one research paper to say what it found about a question. You use only the text you are given, never outside knowledge. For every point you copy the exact words from the text that show it. When the text does not say, you say so. You never guess.";

/** Where a paper's text is read and quotes are checked: a library and the work in it. */
export interface PaperReading {
  lib: Library;
  workId: number;
  basis: PaperResult["basis"];
}

function listing(r: PaperReading, work: Work, question: string): string {
  const blocks: string[] = [];
  if (r.basis === "full text") {
    // Best passages of the licensed full text first; the abstract follows.
    const seen = new Set<string>();
    for (const hit of r.lib.search(question, { workIds: [r.workId], licensed: true, limit: 4 })) {
      for (const p of hit.passages) if (!seen.has(`${hit.fileId}:${p.id}`) && seen.add(`${hit.fileId}:${p.id}`)) blocks.push(`[${p.id}] (${p.section}${p.page ? `, page ${p.page}` : ""}) ${p.text}`);
    }
  }
  blocks.push(`[Title] ${work.title}`);
  if (work.abstract) blocks.push(`[Abstract] ${work.abstract}`);
  return blocks.join("\n");
}

function promptFor(work: Work, question: string, text: string): { system: string; user: string } {
  return {
    system: SYSTEM,
    user: `Question: ${question}

Paper: ${work.title}

Text (the only text you may use):
${text}

EvidenceAnswer for this paper:
- verdict: "supports" if the paper reports that the answer to the question is yes (the effect or link the question asks about was found); "opposes" if it reports that it was not found, or the opposite; "mixed" if the paper itself reports mixed results (some outcomes yes, some no); "no finding" if it is about this topic but reports no result on the question (a plan, a description, an opinion); "not relevant" if it is not about the question.
- finding: one sentence on what the paper found. Copy any number exactly as the text writes it.
- quote: the exact words from ONE passage that show the verdict, copied character for character (at least 20 characters). For "not relevant", quote the words of the title or abstract that show what the paper is about. Never paraphrase inside "quote".
- passage: the id of that passage, for example "P7" (empty for the title or abstract).
- design: one of ${DESIGNS.join(", ")}, or "not stated". "meta-analysis" also covers a systematic review.
- design_quote: the exact words that show the design, at least 20 characters ("" when not stated).
- sample_size: the total number of participants as digits ("" when the text gives none).
- sample_quote: the exact words that contain that number, at least 20 characters ("" when not stated).`,
  };
}

const toNumber = (s: string): number | null => {
  const m = /\d[\d,]*/.exec(s.replace(/(\d)\s(?=\d{3}\b)/g, "$1"));
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export interface ReadOptions {
  model: ChatModel;
  /** Where the run log is written (the workspace), with the run's id for its record. */
  workspace: string;
  evidenceId: string;
  now?: () => Date;
}

const blank = (work: Work, basis: PaperResult["basis"], status: PaperResult["status"], note: string, runId = ""): PaperResult => ({
  work, status, verdict: null, finding: "", quote: "", passage: "", section: "", page: 0, design: null, designQuote: "", n: null, nQuote: "", basis, note, rejected: null, retractedBy: [], runId,
});

/** One paper, read and checked. Never throws: a failure becomes a dropped paper with its reason. */
export async function readPaper(work: Work, question: string, r: PaperReading, o: ReadOptions): Promise<PaperResult> {
  const text = listing(r, work, question);
  const prompt = promptFor(work, question, text);
  let reply: z.infer<typeof Reply>;
  try {
    reply = await structured(o.model, Reply, prompt);
  } catch (e) {
    return blank(work, r.basis, "dropped", `The model did not answer: ${(e as Error).message.slice(0, 200)}`);
  }
  const claims: ClaimInput[] = [{ sentence: reply.finding.trim() || `The paper is ${reply.verdict} for this question.`, workId: r.workId, quote: reply.quote, ...(/^P\d+$/i.test(reply.passage.trim()) ? { passage: reply.passage.trim() } : {}) }];
  const wantDesign = reply.design !== "not stated" && !!reply.design_quote.trim();
  const size = toNumber(reply.sample_size);
  const wantSize = size !== null && !!reply.sample_quote.trim();
  if (wantDesign) claims.push({ sentence: `Study design: ${reply.design}`, workId: r.workId, quote: reply.design_quote });
  if (wantSize) claims.push({ sentence: `Sample size: ${size}`, workId: r.workId, quote: reply.sample_quote });
  const grounded = groundClaims(r.lib, claims, r.basis === "full text" ? { licensed: true } : {});
  const run = recordRun(o.workspace, {
    tool: "evidence",
    provider: o.model.provider,
    model: o.model.model,
    temperature: 0,
    prompt: `${prompt.system}\n\n${prompt.user}`,
    query: question,
    chunks: [],
    claims: grounded,
    extra: { evidence: o.evidenceId, work: work.id, basis: r.basis, promptHash: hashPrompt(prompt.user) },
  }, o.now?.());
  const [g, d, n] = [grounded[0]!, wantDesign ? grounded[1]! : undefined, wantSize ? grounded[wantDesign ? 2 : 1]! : undefined] as [GroundedClaim, GroundedClaim | undefined, GroundedClaim | undefined];
  if (g.status === "dropped") {
    return { ...blank(work, r.basis, "dropped", `No verdict: ${g.detail}`, run.id), rejected: { verdict: reply.verdict, quote: reply.quote.trim() } };
  }
  const left: string[] = [];
  if (!wantDesign) left.push("design not stated");
  else if (d!.status === "dropped") left.push(`design not shown by a quote (${d!.detail})`);
  if (!wantSize) left.push("sample size not stated");
  else if (n!.status === "dropped") left.push(`sample size not shown by a quote (${n!.detail})`);
  const p = g.passage!;
  return {
    work, status: "kept", verdict: reply.verdict as Verdict, finding: g.sentence, quote: g.quote, passage: p.passage, section: p.section, page: p.page,
    design: wantDesign && d!.status === "kept" ? (reply.design as Design) : null, designQuote: wantDesign && d!.status === "kept" ? d!.quote : "",
    n: wantSize && n!.status === "kept" ? size : null, nQuote: wantSize && n!.status === "kept" ? n!.quote : "",
    basis: p.fromAbstract ? "abstract" : r.basis, note: left.join("; "), rejected: null, retractedBy: [], runId: run.id,
  };
}

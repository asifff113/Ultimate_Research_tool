// Filling the matrix. One model call per work and group of columns, at temperature 0 (the model is built by the
// caller with temperature 0; ChatModel has no per-call setting). For each column the work's best chunks are
// found with Library.search scoped to that work, the model answers { value, quote, passage } or "not found",
// and every answer is checked: groundClaims (quote in the work, numbers in the passage), then the column type.
// What fails becomes "dropped" with the reason, never a guess. A cell you ticked or edited is never touched.

import { z } from "zod";
import { groundClaims, hashPrompt, normalizeNumberUnit, overclaimFlag, recordRun, type ClaimInput, type GroundedClaim } from "../grounding/index.ts";
import type { Library, LicenseFilter } from "../library/index.ts";
import type { LibraryWork } from "../library/model.ts";
import type { ChatModel } from "../llm.ts";
import { structured } from "../llm.ts";
import { FLAG_TABLE, FOLLOW_UP_TERMS, SAMPLE_SIZE_TERMS, extractionInstruction, isYours, typeHint, type ExtractedCell, type Column, type Matrix } from "./model.ts";
import { readMatrix, updateMatrix } from "./store.ts";
import { looksLikeTableOrFigure } from "./table.ts";

export interface ExtractOptions {
  model: ChatModel;
  /** Only these works (default: all rows). */
  workIds?: number[];
  /** Extract again every cell that is not yours. Default: only cells that are missing or failed to run. */
  redo?: boolean;
  /** Columns asked in one call (default 3). */
  perCall?: number;
  /** Chunks fetched for each column (default 3). */
  perColumn?: number;
  /** Characters of text shown to the model per call (default 12000). */
  budget?: number;
  /** Use only text whose file has a recorded licence (true), an open one ("open"), or none (false). Default: any stored text. */
  licensed?: LicenseFilter;
  say?: (s: string) => void;
  now?: () => Date;
}

export interface RunSummary {
  rows: number;
  calls: number;
  cells: Record<string, number>;
  runIds: string[];
}

const Reply = z.object({
  cells: z.array(z.object({ column: z.string(), found: z.boolean(), value: z.string(), quote: z.string(), passage: z.string() })),
});

const SYSTEM = "You fill one row of an evidence table from one research paper. You use only the passages given, never outside knowledge. For every value you copy the exact words that show it. When the passages do not say, you say not found. You never guess.";

interface Context {
  listing: string;
  chunkIds: number[];
  empty: boolean;
}

/** The passages shown to the model for a group of columns: the best chunks per column, in reading order, then the abstract. */
function contextFor(lib: Library, work: LibraryWork, cols: Column[], o: Required<Pick<ExtractOptions, "perColumn" | "budget">> & Pick<ExtractOptions, "licensed">): Context {
  const terms: Record<string, string> = { "sample-size": SAMPLE_SIZE_TERMS, "follow-up": FOLLOW_UP_TERMS };
  const lists = cols.map((c) => lib.search(`${c.name} ${extractionInstruction(c)} ${c.options.join(" ")} ${terms[c.id] ?? ""}`, { workIds: [work.id], limit: o.perColumn, ...(o.licensed === undefined ? {} : { licensed: o.licensed }) }));
  const picked = new Map<number, (typeof lists)[number][number]>();
  let chars = 0;
  for (let rank = 0; rank < o.perColumn; rank++) {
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
    // The words of the columns match nothing in the text: show the beginning of the paper, and let the model say "not found".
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

function promptFor(work: LibraryWork, cols: Column[], ctx: Context): { system: string; user: string } {
  const columns = cols.map((c, i) => {
    const instruction = extractionInstruction(c);
    return `${i + 1}. column id "${c.id}": ${c.name}${instruction ? ` — find ${instruction}` : ""}. Answer as ${typeHint(c)}.`;
  }).join("\n");
  return {
    system: SYSTEM,
    user: `Paper: ${work.title}

Passages (the only text you may use):
${ctx.listing}

Columns:
${columns}

For every column give: column (its id), found (true or false), value, quote, passage.
- value: short, in the form the column asks for. Copy numbers exactly as the passage writes them.
- quote: the exact words from ONE passage that show the value, copied character for character (at least 20 characters). Never paraphrase inside "quote".
- passage: the id of that passage, for example "P7" (empty for the title or abstract).
- If the passages do not say, set found to false and leave value, quote and passage empty.
- A value read from a table or a figure: quote the caption or the row exactly as it appears.`,
  };
}

/** The value in the form of the column, or the reason it does not fit. */
export function fitType(c: Column, raw: string): { ok: true; value: string } | { ok: false; detail: string } {
  const v = raw.trim();
  if (c.type === "number") return /^[-−+]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)\s*%?$/.test(v) ? { ok: true, value: v } : { ok: false, detail: `"${v}" is not a number, which this column asks for.` };
  if (c.type === "number-unit") {
    const value = normalizeNumberUnit(v);
    return /\d/.test(value) && /[\p{L}%°]/u.test(value) ? { ok: true, value } : { ok: false, detail: `"${v}" is not a number with a unit, which this column asks for.` };
  }
  if (c.type === "yes-no") {
    const t = v.toLowerCase().replace(/[.!]+$/, "");
    if (["yes", "true", "y"].includes(t)) return { ok: true, value: "yes" };
    if (["no", "false", "n"].includes(t)) return { ok: true, value: "no" };
    return { ok: false, detail: `"${v}" is not yes or no, which this column asks for.` };
  }
  if (c.type === "one-of") {
    const hit = c.options.find((o) => o.toLowerCase() === v.toLowerCase().replace(/[.!]+$/, ""));
    return hit ? { ok: true, value: hit } : { ok: false, detail: `"${v}" is not one of the allowed values (${c.options.join(", ")}).` };
  }
  return { ok: true, value: v };
}

const blank = (status: ExtractedCell["status"], reason: string, detail: string, time: string): ExtractedCell => ({ value: "", quote: "", passage: "", section: "", page: 0, fileId: null, fileName: "", fromAbstract: false, source: "", license: "", status, reason, detail, flags: [], rejected: null, runId: "", time, history: [] });

/** One model reply for one column becomes a cell. */
function cellFrom(c: Column, said: z.infer<typeof Reply>["cells"][number] | undefined, g: GroundedClaim | undefined, runId: string, time: string, typeDrop: { column: string; detail: string }[]): ExtractedCell {
  if (!said) return { ...blank("not found", "no-answer", "The model gave no answer for this column.", time), runId };
  if (!said.found || !said.value.trim()) return { ...blank("not found", "not-in-text", "Not found in the text of this work in your library: the model found nothing about it in the passages it was shown.", time), runId };
  const rejected = { value: said.value.trim(), quote: said.quote.trim() };
  if (!g || g.status === "dropped") return { ...blank("dropped", g?.reason ?? "no-answer", g?.detail ?? "The answer could not be checked.", time), rejected, runId };
  const fit = fitType(c, said.value);
  if (!fit.ok) {
    typeDrop.push({ column: c.id, detail: fit.detail });
    return { ...blank("dropped", "wrong-type", fit.detail, time), rejected, runId };
  }
  const p = g.passage!;
  const flag = g.flag ?? overclaimFlag(said.value, g.quote, p.text, c.name);
  const flags = [looksLikeTableOrFigure(g.quote, p.text, p.section) ? FLAG_TABLE : undefined, flag].filter((f) => f !== undefined);
  return { value: fit.value, quote: g.quote, passage: p.passage, section: p.section, page: p.page, fileId: p.fileId, fileName: p.fileName, fromAbstract: p.fromAbstract, source: p.source, license: p.license, status: "extracted", reason: "", detail: p.fromAbstract ? "Quoted from the title or abstract; the full text was not used." : "The quote is in the work's text and the numbers are in its passage.", flags, rejected: null, runId, time, history: [] };
}

/** Does this cell need a model run? Yours never do. */
const needsRun = (cell: ExtractedCell | undefined, redo: boolean) => !cell || (!isYours(cell.status) && (redo || (cell.status === "dropped" && cell.reason === "model-error")));

/**
 * Extracts the cells of every row that needs it, one row at a time, saving after each row so a stopped run can be
 * started again and carries on. Cells you ticked or edited are skipped, including ones you changed while the run was going.
 */
export async function runMatrix(lib: Library, id: string, opts: ExtractOptions): Promise<RunSummary> {
  const say = opts.say ?? (() => {});
  const now = opts.now ?? (() => new Date());
  const perCall = Math.max(1, opts.perCall ?? 3);
  const sizes = { perColumn: opts.perColumn ?? 3, budget: opts.budget ?? 12_000, licensed: opts.licensed };
  const start = readMatrix(lib.workspace, id);
  const wanted = opts.workIds ?? start.works;
  const summary: RunSummary = { rows: 0, calls: 0, cells: {}, runIds: [] };
  for (const [i, workId] of wanted.entries()) {
    const current = readMatrix(lib.workspace, id);
    if (!current.works.includes(workId)) continue;
    const todo = current.columns.filter((c) => needsRun(current.rows[String(workId)]?.[c.id], !!opts.redo));
    const work = lib.getWork(workId);
    say(`Row ${i + 1} of ${wanted.length}: ${work?.title ?? `work ${workId}`}${todo.length ? "" : " (nothing to do)"}`);
    if (!todo.length) continue;
    const made = new Map<string, ExtractedCell>();
    const time = now().toISOString();
    if (!work || work.removed) {
      for (const c of todo) made.set(c.id, blank("dropped", "unknown-work", "This work is not in the library any more.", time));
    } else {
      for (let k = 0; k < todo.length; k += perCall) {
        const cols = todo.slice(k, k + perCall);
        const ctx = contextFor(lib, work, cols, sizes);
        if (ctx.empty) {
          for (const c of cols) made.set(c.id, blank("not found", "no-text", "Not found: this work has no stored text or abstract in your library.", time));
          continue;
        }
        const prompt = promptFor(work, cols, ctx);
        summary.calls++;
        let reply: z.infer<typeof Reply> | null = null;
        let error = "";
        try {
          reply = await structured(opts.model, Reply, prompt);
        } catch (e) {
          error = (e as Error).message.slice(0, 200);
        }
        if (!reply) {
          for (const c of cols) made.set(c.id, blank("dropped", "model-error", `The model did not answer: ${error}`, time));
          continue;
        }
        const said = new Map(cols.map((c) => [c.id, reply!.cells.find((x) => x.column === c.id) ?? reply!.cells.find((x) => x.column.toLowerCase() === c.name.toLowerCase())]));
        const claims: ClaimInput[] = [];
        const claimOf = new Map<string, number>();
        for (const c of cols) {
          const s = said.get(c.id);
          if (s?.found && s.value.trim()) {
            claimOf.set(c.id, claims.length);
            claims.push({ sentence: s.value.trim(), workId, quote: s.quote, ...(/^P\d+$/i.test(s.passage.trim()) ? { passage: s.passage.trim() } : {}) });
          }
        }
        const grounded = groundClaims(lib, claims, opts.licensed === undefined ? {} : { licensed: opts.licensed });
        const typeDrops: { column: string; detail: string }[] = [];
        const run = recordRun(lib, {
          tool: "matrix",
          provider: opts.model.provider,
          model: opts.model.model,
          temperature: 0,
          prompt: `${prompt.system}\n\n${prompt.user}`,
          query: `${current.title}: ${cols.map((c) => c.name).join(", ")} / ${work.title}`,
          chunks: ctx.chunkIds,
          claims: grounded,
          extra: { matrix: id, workId, columns: cols.map((c) => c.id), promptHash: hashPrompt(prompt.user) },
        }, now());
        summary.runIds.push(run.id);
        for (const c of cols) made.set(c.id, cellFrom(c, said.get(c.id), grounded[claimOf.get(c.id) ?? -1], run.id, time, typeDrops));
      }
    }
    // Written against the file as it is now: a cell you changed while the model was working is left alone.
    updateMatrix(lib.workspace, id, (m) => {
      m.model = `${opts.model.provider}:${opts.model.model}`;
      m.rows[String(workId)] ??= {};
      const row = m.rows[String(workId)]!;
      for (const [colId, cell] of made) {
        if (!m.columns.some((c) => c.id === colId)) continue;
        const old = row[colId];
        if (old && isYours(old.status)) continue;
        const entry = { time: cell.time, by: "model" as const, action: cell.status as "extracted" | "not found" | "dropped", from: old?.status ?? "", status: cell.status, value: cell.value, quote: cell.quote, runId: cell.runId };
        row[colId] = { ...cell, history: [...(old?.history ?? []), entry] };
        summary.cells[cell.status] = (summary.cells[cell.status] ?? 0) + 1;
      }
    }, now());
    summary.rows++;
  }
  return summary;
}

/** The paragraph a cell's quote is in, with its section and page, for showing the quote in context. */
export function cellPassage(lib: Library, cell: ExtractedCell, workId: number): { text: string; section: string; page: number; id: string } | null {
  if (!cell.passage) return null;
  if (cell.fromAbstract) {
    const w = lib.getWork(workId);
    const front = [w?.title, w?.abstract].filter(Boolean) as string[];
    const at = Number(cell.passage.slice(1)) - 1;
    return front[at] ? { text: front[at]!, section: at ? "Abstract" : "Title", page: 0, id: cell.passage } : null;
  }
  const p = cell.fileId === null ? undefined : lib.getDocument(cell.fileId)?.passages.find((x) => x.id === cell.passage);
  return p ? { text: p.text, section: p.section, page: p.page, id: p.id } : null;
}


// The draft check: for each sentence of a draft that cites [@key], does the cited work, as stored in the library,
// back that sentence? The model labels each pair; the label stands only with a quote that is word for word in the
// work (grounding/), otherwise the pair is "cannot check (dropped: ...)". Which text may be quoted follows the same
// rule as "ask your library": full text only from a file with a recorded licence or one you supplied; else the abstract,
// and the result says so. This file does not touch check.ts: the findings are a report of their own that the
// screen and the command read, and `citationFlags` turns them into flags shaped like the existing checks.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Flag } from "../check.ts";
import { chunkListing, groundClaims, hashPrompt, recordRun, type GroundedClaim, type ResolvedPassage } from "../grounding/index.ts";
import type { ChatModel } from "../llm.ts";
import type { Library } from "../library/index.ts";
import { quotable } from "../ask-library/index.ts";
import { paperFromProject, paperFromText, type Paper } from "../paper.ts";
import { paths, readState, writeState } from "../project.ts";
import { CITE_RE, citationKeys } from "../refs.ts";
import { applyDraftCorrections, countCitationLabels, citationIdOf, readCitationCorrections, type CitationCorrection } from "./corrections.ts";
import { JUDGE_INSTRUCTIONS, JUDGE_SYSTEM, judgeCitation, judgePrompt, settleCitation, type CitationLocated } from "./judge.ts";
import { DRAFT_RULE, DraftReport, type DraftFinding } from "./model.ts";

export interface CitationDraftOptions {
  model: ChatModel;
  /** Which full text may be quoted: any recorded licence ("recorded", the default) or only an open one ("open"). */
  licensed?: "recorded" | "open";
  say?: (s: string) => void;
  /** The temperature the model was built with, for the run log (callers build it at 0). */
  temperature?: number;
  /** How many passages of the cited work go to the model (default 4). */
  passages?: number;
  /** Corrections to apply; read from the workspace when left out. */
  corrections?: Map<string, CitationCorrection>;
  /** Where the paper came from: "project <folder>" or "text". */
  source?: string;
  now?: Date;
}

const plainOf = (text: string) => text.replace(CITE_RE, " ").replace(/\s+/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim();

/** The sentence as the model sees it: the citation being checked is "this paper", the others are "another paper". */
function forModel(text: string, key: string): string {
  return text.replace(CITE_RE, (_m, inner: string) => {
    const keys = inner.split(";").map((k) => k.trim().replace(/^@/, "")).filter(Boolean);
    if (!keys.includes(key)) return "[cite: another paper]";
    return keys.length > 1 ? "[cite: this paper and others]" : "[cite: this paper]";
  });
}

/** Every (sentence, citekey) pair of the paper, in reading order, once each. */
export function citedPairsOf(paper: Paper): { sentence: Paper["sentences"][number]; key: string; id: string }[] {
  const seen = new Set<string>();
  const out: { sentence: Paper["sentences"][number]; key: string; id: string }[] = [];
  for (const s of paper.sentences) {
    for (const key of new Set(citationKeys(s.text))) {
      const id = citationIdOf(plainOf(s.text), key);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ sentence: s, key, id });
    }
  }
  return out;
}

const blank = (): Pick<DraftFinding, "quote" | "passage" | "passageSection" | "page" | "passageText" | "reason" | "why" | "missingNumbers" | "tried" | "source" | "fetchedAt" | "license" | "licenseUrl" | "correction"> => ({
  quote: "", passage: "", passageSection: "", page: 0, passageText: "", reason: "", why: "", missingNumbers: [], tried: null, source: "", fetchedAt: "", license: "", licenseUrl: "", correction: null,
});

export async function checkCitationDraft(lib: Library, paper: Paper, opts: CitationDraftOptions): Promise<DraftReport> {
  const say = opts.say ?? (() => {});
  const licensed = opts.licensed ?? "recorded";
  const wanted = opts.passages ?? 4;
  const now = opts.now ?? new Date();
  const pairs = citedPairsOf(paper);
  const claims: GroundedClaim[] = [];
  const chunks: number[] = [];
  const prompts: string[] = [];
  const pairLog: { id: string; label: string; promptHash: string }[] = [];
  const findings: DraftFinding[] = [];
  const missingKeys = new Set<string>();
  let leftOut = 0;
  let fullText = 0;
  let abstractOnly = 0;
  /** Of those, pairs whose work has quotable full text in which no passage shares a word with the sentence. */
  let noMatch = 0;
  let noText = 0;
  let notInLibrary = 0;

  for (const [i, p] of pairs.entries()) {
    const s = p.sentence;
    say(`Checking ${i + 1} of ${pairs.length}: ${p.key}`);
    const base = { id: p.id, sentenceId: s.id, section: s.section, paragraph: s.paragraph, sentence: s.text, citekey: p.key };
    const work = lib.findWork({ citekey: p.key });
    if (!work) {
      notInLibrary++;
      missingKeys.add(p.key);
      findings.push({ ...base, ...blank(), workId: null, workTitle: "", auto: "cannot check", label: "cannot check", basis: "none", reason: "not in your library: no work with this citekey" });
      continue;
    }
    const plain = plainOf(s.text);
    const found = lib.search(plain, { limit: 12, workIds: [work.id] });
    const hits = found.filter((h) => quotable(h, licensed)).slice(0, wanted);
    leftOut += found.filter((h) => !quotable(h, licensed)).length;
    chunks.push(...hits.map((h) => h.chunkId));
    const abstract = work.abstract ? `[work ${work.id}] ${work.title} (Abstract)\n[P2] ${work.abstract}` : "";
    const listing = [hits.length ? chunkListing(hits) : "", abstract].filter(Boolean).join("\n\n");
    const ofWork = { ...base, workId: work.id, workTitle: work.title };
    if (!listing) {
      noText++;
      const why = lib.listFiles(work.id).length ? "its text is not stored with a recorded licence, so it is not quoted, and the work has no abstract" : "the library holds no text for this work: no file and no abstract";
      findings.push({ ...ofWork, ...blank(), auto: "cannot check", label: "cannot check", basis: "none", reason: why });
      continue;
    }
    if (hits.length) fullText++;
    else {
      abstractOnly++;
      if (lib.listFiles(work.id).some((f) => quotable(f, licensed))) noMatch++;
    }

    const sentence = forModel(s.text, p.key);
    const prompt = judgePrompt(sentence, listing);
    prompts.push(prompt);
    let judged;
    try {
      judged = await judgeCitation(opts.model, sentence, listing);
    } catch (e) {
      findings.push({ ...ofWork, ...blank(), auto: "cannot check", label: "cannot check", basis: hits.length ? "full text" : "abstract", reason: `the model gave no usable answer (${(e as Error).message.split("\n")[0]!.slice(0, 120)})` });
      pairLog.push({ id: p.id, label: "no answer", promptHash: hashPrompt(prompt) });
      continue;
    }

    const locate = (quote: string, passage: string): CitationLocated<ResolvedPassage> => {
      const claim = { sentence: quote, workId: work.id, quote, passage };
      let g = groundClaims(lib, [claim])[0]!;
      claims.push(g);
      if (g.status !== "kept") return { ok: false, reason: g.detail };
      let r = g.passage!;
      if (!r.fromAbstract && !quotable(r, licensed)) {
        // The same words may stand in a licensed file of the work.
        g = groundClaims(lib, [claim], { licensed: licensed === "open" ? "open" : true })[0]!;
        if (g.status !== "kept") return { ok: false, reason: "the quote is only in a file that has no recorded licence, so it is not quoted in full" };
        r = g.passage!;
      }
      return { ok: true, text: r.text, info: r };
    };
    const out = settleCitation(judged, plainOf(s.text), locate);
    pairLog.push({ id: p.id, label: out.label, promptHash: hashPrompt(prompt) });
    const r = out.info;
    findings.push({
      ...ofWork,
      auto: out.label,
      label: out.label,
      quote: out.quote,
      passage: r?.passage ?? "",
      passageSection: r?.section ?? "",
      page: r?.page ?? 0,
      passageText: r?.text ?? "",
      basis: r ? (r.fromAbstract ? "abstract" : "full text") : hits.length ? "full text" : "abstract",
      reason: out.reason,
      why: out.why,
      missingNumbers: out.missingNumbers,
      tried: out.tried,
      source: r?.source ?? "",
      fetchedAt: r?.fetchedAt ?? "",
      license: r?.license ?? "",
      licenseUrl: r?.licenseUrl ?? "",
      correction: null,
    });
  }

  const log = prompts.length
    ? recordRun(lib, {
        tool: "citation-check",
        provider: opts.model.provider,
        model: opts.model.model,
        temperature: opts.temperature ?? 0,
        prompt: [JUDGE_SYSTEM, JUDGE_INSTRUCTIONS, ...prompts].join("\n\n---\n\n"),
        query: paper.title,
        chunks,
        claims,
        extra: { kind: "draft", licensed, pairs: pairLog },
      })
    : null;

  const notes: string[] = [];
  if (!pairs.length) notes.push("No sentence of this draft cites a work as [@key], so there is nothing to check.");
  if (missingKeys.size) notes.push(`${missingKeys.size} citekey${missingKeys.size === 1 ? " is" : "s are"} not in your library (${[...missingKeys].join(", ")}). Add the work to the Library tool to check it.`);
  if (abstractOnly - noMatch) notes.push(`${abstractOnly - noMatch} pair${abstractOnly - noMatch === 1 ? " rests" : "s rest"} on the work's abstract only: no full text with a recorded licence is stored for it. An abstract that does not mention a detail cannot show it either way.`);
  if (noMatch) notes.push(`${noMatch} pair${noMatch === 1 ? "" : "s"} rest${noMatch === 1 ? "s" : ""} on the abstract only, because no passage of the stored full text shares a word with the sentence.`);
  if (leftOut) notes.push(`${leftOut} passage${leftOut === 1 ? "" : "s"} of text were not read, because their file has no recorded licence and is not your own.`);
  if (pairLog.some((x) => x.label === "no answer")) notes.push("The model gave no usable answer for some pairs; they are listed as cannot check.");

  const byLabel = countCitationLabels(findings.map((f) => f.label));
  const date = now.toISOString().slice(0, 10);
  const report = DraftReport.parse({
    version: 1,
    checked: now.toISOString(),
    title: paper.title,
    source: opts.source ?? "text",
    model: `${opts.model.provider}:${opts.model.model}`,
    temperature: opts.temperature ?? 0,
    runId: log?.id ?? "",
    rule: DRAFT_RULE,
    findings,
    coverage: {
      databases: "your library",
      date,
      pairs: findings.length,
      byLabel,
      fullText,
      abstractOnly,
      noText,
      notInLibrary,
      summary: `${findings.length} citation${findings.length === 1 ? "" : "s"} checked against your library on ${date}: ${fullText} read from full text, ${abstractOnly} from the abstract only, ${noText + notInLibrary} with nothing to read.`,
    },
    notes,
  });
  return applyDraftCorrections(report, opts.corrections ?? readCitationCorrections(lib.workspace));
}

// ---------- reading a draft ----------

/** A paper project of the workspace, or a text file path's contents. */
export function citationPaperOf(input: { project: string } | { text: string; title?: string }): Paper {
  return "project" in input ? paperFromProject(input.project) : paperFromText(input.text, input.title);
}

export const citationReportFile = (projectDir: string) => join(paths(projectDir).state, "citation-check.json");

/** Runs the check on a project's draft and keeps the report in the project (`.urt/citation-check.json`), for the screen and the command. */
export async function checkCitationProject(lib: Library, projectDir: string, opts: CitationDraftOptions & { save?: boolean }): Promise<DraftReport> {
  const report = await checkCitationDraft(lib, paperFromProject(projectDir), { ...opts, source: opts.source ?? `project ${projectDir}` });
  if (opts.save !== false) writeState(citationReportFile(projectDir), { ...report, findings: report.findings.map((f) => ({ ...f, label: f.auto, correction: null })) });
  return report;
}

/** The last saved report of a project with your corrections on top, or null when it has not been checked. */
export function readCitationProjectReport(workspace: string, projectDir: string): DraftReport | null {
  if (!existsSync(citationReportFile(projectDir))) return null;
  const saved = readState(citationReportFile(projectDir), DraftReport);
  return saved ? applyDraftCorrections(saved, readCitationCorrections(workspace)) : null;
}

// ---------- flags ----------

export const CITATION_CHECK_RULES: Record<string, { title: string; severity: Flag["severity"] }> = {
  CC001: { title: "Cited work does not support the sentence", severity: "warning" },
  CC002: { title: "Cited work supports only part of the sentence", severity: "info" },
  CC003: { title: "Citation could not be checked", severity: "info" },
};

/** The findings as flags with the same fields as the checks of check.ts, so the screen can list them beside those. */
export function citationFlags(report: DraftReport): Flag[] {
  const where = (f: DraftFinding) => `${f.passageSection || "the work"}${f.page ? `, page ${f.page}` : ""}${f.basis === "abstract" ? " (abstract)" : ""}`;
  return report.findings.flatMap((f): Flag[] => {
    if (f.label === "supported") return [];
    const rule = f.label === "not supported" ? "CC001" : f.label === "partly" ? "CC002" : "CC003";
    const message =
      f.label === "cannot check"
        ? `[@${f.citekey}] could not be checked: ${f.reason || "no reason given"}.`
        : `[@${f.citekey}] ${f.label === "partly" ? "backs only part of this sentence" : "does not back this sentence"}: it says "${f.quote}" (${where(f)}).${f.missingNumbers.length ? ` The passage does not have ${f.missingNumbers.join(", ")}.` : ""}${f.correction ? " (You changed this label.)" : ""}`;
    return [{ rule, severity: CITATION_CHECK_RULES[rule]!.severity, section: f.section, paragraph: f.paragraph, excerpt: f.sentence.slice(0, 200), message }];
  });
}

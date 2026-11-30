// The writer: your research in, a structured paper out.
//   1. ledger  — the claims the paper makes, each tied to table cells, citations, or your notes
//   2. outline — sections and paragraphs, each paragraph built from ledger claims
//   3. draft   — prose per section, numbers by reference ({{cell}}) and citations by key ([@key])
//   4. abstract — written last, from the drafted sections

import { z } from "zod";
import { type ChatModel, structured, stripThinking } from "./llm.ts";
import { type Project, paths, readState, writeState } from "./project.ts";
import { fieldPack, paperType, type SectionSpec } from "./packs.ts";
import { cellText } from "./tables.ts";
import { renderRefs, sanitizeCitations, findStrayNumbers, numbersIn, percentMismatches, sampleSizeMismatches, dropBadSampleSizes, statisticMismatches, significanceConflicts, mixedMeasureMath, unnamedGroupSizes, linkTypedCitations, REF_RE } from "./refs.ts";
import { shortCite } from "./bib.ts";
import { learnedExamples, sectionKind } from "./learn.ts";

// ---------- schemas ----------

/** What the model returns for each claim. */
const ModelClaim = z.object({
  id: z.string(),
  type: z.enum(["background", "method", "observation", "interpretation", "limitation", "contribution"]),
  text: z.string(),
  cells: z.array(z.string()),
  citations: z.array(z.string()),
  strength: z.enum(["direct", "supported", "tentative"]),
});
const ModelLedger = z.object({ claims: z.array(ModelClaim) });

export const Claim = ModelClaim.extend({
  /** The sentences of the researcher's notes this claim stands for, so no setting is lost on the way. */
  source: z.string().optional(),
});
export type Claim = z.infer<typeof Claim>;

export const Ledger = z.object({ claims: z.array(Claim) });
export type Ledger = z.infer<typeof Ledger>;

export const Outline = z.object({
  sections: z.array(
    z.object({
      id: z.string(),
      heading: z.string(),
      paragraphs: z.array(z.object({ point: z.string(), claims: z.array(z.string()) })),
    }),
  ),
});
export type Outline = z.infer<typeof Outline>;

export const DraftSection = z.object({ id: z.string(), heading: z.string(), text: z.string() });
export const Draft = z.object({
  title: z.string(),
  abstract: z.string(),
  sections: z.array(DraftSection),
  /** Revise mode: the draft's own reference list, kept as written. */
  references: z.string().optional(),
  model: z.string(),
  generatedAt: z.string(),
});
export type Draft = z.infer<typeof Draft>;

export interface ClaimProblem {
  claim: string;
  problem: string;
}

// ---------- shared context ----------

const STYLE_RULES = `Writing rules:
- Write like an experienced researcher in this field: specific, direct, and plain. Prefer the concrete result over its significance.
- Every comparison names the metric, the dataset or condition, and what it is compared against.
- Match hedging to the claim's strength: "direct" = no hedge, "supported" = plain statement, "tentative" = exactly one hedge (e.g. "suggests", "may").
- Vary sentence length. Do not end paragraphs with a sentence that restates the paragraph.
- Never use: delve, pivotal, crucial, underscore, showcase, tapestry, realm, intricate, multifaceted, meticulous, groundbreaking, transformative, "it is worth noting", "plays a crucial/vital role", "in today's rapidly evolving", "not only ... but also", "sheds light on", "paves the way", stacked hedges such as "may potentially".`;

const NUMBER_RULES = `Numbers and citations (strict):
- Never mention claim ids such as C3 in the text.
- Never type a result value yourself. Insert values from the data ONLY as references in double braces, exactly as listed, e.g. {{main.ours.accuracy}}. Write the unit after it yourself, e.g. {{main.ours.accuracy}}%.
- For a difference write {{a - b}}; for a relative change in percent write {{pct(a, b)}}; a and b are references from the list.
- Counts, settings and other numbers that appear in the researcher's notes and have no reference may be written as plain numbers, exactly as the notes give them.
- Cite only with [@key] using keys from the library list, e.g. [@smith2020] or [@smith2020; @lee2021]. If a statement needs a source that is not in the library, write [citation needed]. Never invent a reference.`;

/** The data references the writer may use; `only` limits it to the cells a section needs (smaller, faster prompts). */
export function dataCatalog(p: Project, only?: Set<string>): string {
  if (p.tables.length === 0) return "(no result tables)";
  if (only && only.size === 0) return "(this section needs no result values)";
  return p.tables
    .map((t) => {
      const lines = [...p.cells.values()]
        .filter((c) => c.table === t.name && (!only || only.has(c.ref)))
        .map((c) => `  {{${c.ref}}} = ${cellText(c)}   [row "${c.row}", column "${c.col}"]`);
      return lines.length ? `Table "${t.name}"${t.caption ? ` — ${t.caption}` : ""} (rows: ${t.rowHeader || "label"}):\n${lines.join("\n")}` : "";
    })
    .filter(Boolean)
    .join("\n\n");
}

export function libraryCatalog(p: Project): string {
  if (p.bib.length === 0) return "(library is empty: write [citation needed] wherever a source is required)";
  return p.bib.map((b) => `  @${b.key} — ${shortCite(b)}: ${b.title}${b.venue ? ` (${b.venue})` : ""}`).join("\n");
}

function paperContext(p: Project): string {
  return [
    `Paper title: ${p.config.title}`,
    `Genre: ${p.genre.label}${p.genre.description ? ` (${p.genre.description})` : ""}. Field: ${p.field.label}.${p.config.venue ? ` Target venue: ${p.venue && p.venue.id === p.config.venue ? p.venue.label : p.config.venue}.` : ""} Spelling: ${p.config.spelling} English.`,
    p.genre.style.length ? `How this genre is written:\n${p.genre.style.map((c) => `- ${c}`).join("\n")}` : "",
    p.field.conventions.length ? `Field conventions:\n${p.field.conventions.map((c) => `- ${c}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function voiceExamples(p: Project, sectionHeading: string, maxChars = 1800): string {
  if (p.samples.length === 0) {
    // No writing of the author's own: use what was learned from real papers in the field, if anything.
    const learned = learnedExamples(p.field.id, sectionKind(sectionHeading), maxChars > 1000 ? 2 : 1).filter((x) => x.length <= maxChars);
    return learned.length
      ? `\nHow published ${p.field.label.toLowerCase()} papers write this kind of section (match the register, sentence rhythm and plainness; never copy their content or facts):\n${learned.map((x) => `"""${x}"""`).join("\n")}\n`
      : "";
  }
  const paras = p.samples.flatMap((s) => s.text.split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim())).filter((x) => x.length > 200 && !/^#|^\\/.test(x));
  const key = sectionHeading.toLowerCase().split(" ")[0] ?? "";
  const ranked = [...paras].sort((a, b) => Number(b.toLowerCase().includes(key)) - Number(a.toLowerCase().includes(key)));
  const picked: string[] = [];
  let used = 0;
  for (const para of ranked) {
    if (used + para.length > maxChars) continue;
    picked.push(para);
    used += para.length;
    if (picked.length >= 3) break;
  }
  return picked.length ? `\nThe author's own writing, for voice (match its tone, sentence rhythm, and word choice; do not copy its content):\n${picked.map((x) => `"""${x}"""`).join("\n")}\n` : "";
}

// ---------- 1. ledger ----------

/** The notes as single statements: headings, table rows and bracketed asides about the file are left out. */
export function noteSentences(notes: string): string[] {
  return notes
    .split(/\n\s*\n/)
    .flatMap((block) =>
      block
        .split("\n")
        .filter((l) => !/^\s*(?:#{1,6}\s|\|)/.test(l) && !/^\s*\(.*\)\s*$/.test(l))
        .join("\n")
        // Wrapped lines belong together; list items stay apart.
        .replace(/\n(?!\s*(?:[-*•]|\d+[.)])\s)/g, " ")
        .split(/\n|(?<!\b(?:e\.g|i\.e|vs|al|cf|approx|Fig|no)\.)(?<=[.!?])\s+(?=[\p{L}\d(])/u),
    )
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter((s) => s.length > 12);
}

const METHOD_CUE =
  /\b(?:survey\w*|sampl\w+|participants?|recruit\w*|enrol\w*|measur\w+|assess\w+|instruments?|inventory|questionnaires?|subscale|interview\w*|dataset|corpus|collect\w*|randomi[sz]\w*|procedure|protocol|trained|fine-?tun\w*|implement\w*|annotat\w+|coded|asked|groups?|conditions?|baselines?|hyperparameters?|regression|anova|t-tests?|mixed (?:effects )?models?|we (?:used|ran|built|compared|analy[sz]ed|recorded|extracted|split))\b/i;
const NOT_METHOD =
  /\bp\s*[<=>]|\b(?:significan\w*|higher|lower|lowest|highest|increas\w*|decreas\w*|improv\w*|outperform\w*|reduc\w*|mediat\w+|effect size|results?|found|finding\w*|we (?:think|believe|suspect|expect|wanted)|suggests?|might|because|limitations?|contributions?|future work|whether|hypothes\w+)\b/i;

const stemsOf = (s: string) => new Set((s.toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 5)));

/**
 * Models tend to boil the methods down to a few bare sentences. Every note sentence that describes what was
 * done is attached to the method claim it belongs to, or becomes a method claim of its own, so settings,
 * group definitions, scales and counts reach the Methods section.
 */
export function coverMethods(notes: string, claims: Claim[]): Claim[] {
  const out = claims.map((c) => ({ ...c }));
  const methods = out.filter((c) => c.type === "method").map((c) => ({ claim: c, stems: stemsOf(c.text), numbers: numbersIn(c.text) }));
  const added: Claim[] = [];
  for (const sentence of noteSentences(notes)) {
    if (!METHOD_CUE.test(sentence) || NOT_METHOD.test(sentence)) continue;
    const words = stemsOf(sentence);
    const numbers = numbersIn(sentence);
    let best: (typeof methods)[number] | undefined;
    let score = 0;
    for (const m of methods) {
      const shared = [...words].filter((w) => m.stems.has(w)).length + 2 * [...numbers].filter((n) => m.numbers.has(n)).length;
      if (shared > score) [best, score] = [m, shared];
    }
    // Two shared words (or one shared number) mean the claim is about this sentence.
    if (best && score >= 2) best.claim.source = best.claim.source ? `${best.claim.source} ${sentence}` : sentence;
    else added.push({ id: "", type: "method", text: sentence, cells: [], citations: [], strength: "direct" });
  }
  const lastMethod = out.map((c) => c.type).lastIndexOf("method");
  // (method sentences first, so ids stay in reading order)
  const at = lastMethod >= 0 ? lastMethod + 1 : out.findIndex((c) => c.type === "observation");
  out.splice(at < 0 ? out.length : at, 0, ...added);
  return out.map((c, i) => ({ ...c, id: `C${i + 1}` }));
}

/**
 * A result number that is in the notes but in no table (say, "41% of the effect") has no reference to carry it.
 * Its sentence is attached to the claim about it, so the number is not silently lost.
 */
export function keepLooseNumbers(notes: string, claims: Claim[], inTables: string[]): Claim[] {
  const known = new Set(inTables.flatMap((v) => [...numbersIn(v)]));
  const out = claims.map((c) => ({ ...c }));
  const about = out.filter((c) => c.type === "observation" || c.type === "interpretation");
  for (const sentence of noteSentences(notes)) {
    const loose = [...numbersIn(sentence)].filter((n) => !known.has(n) && !/^\d$/.test(n) && !out.some((c) => numbersIn(`${c.text} ${c.source ?? ""}`).has(n)));
    if (!loose.length) continue;
    const words = stemsOf(sentence);
    const best = about.map((c) => ({ c, shared: [...words].filter((w) => stemsOf(c.text).has(w)).length })).sort((a, b) => b.shared - a.shared)[0];
    if (best && best.shared >= 2) best.c.source = best.c.source ? `${best.c.source} ${sentence}` : sentence;
  }
  return out;
}

export function validateLedger(p: Project, ledger: Ledger): ClaimProblem[] {
  const problems: ClaimProblem[] = [];
  for (const c of ledger.claims) {
    for (const ref of c.cells) if (!p.cells.has(ref)) problems.push({ claim: c.id, problem: `unknown table cell "${ref}"` });
    for (const key of c.citations) if (!p.bibKeys.has(key)) problems.push({ claim: c.id, problem: `citation "${key}" is not in refs.bib` });
    if (c.type === "observation" && c.cells.length === 0) problems.push({ claim: c.id, problem: "observation with no table cell behind it (fine only if the number is in your notes)" });
    if (c.type === "background" && c.citations.length === 0) problems.push({ claim: c.id, problem: "background claim with no citation: it will be marked [citation needed]" });
  }
  return problems;
}

export async function buildLedger(p: Project, model: ChatModel): Promise<Ledger> {
  const raw = await structured(model, ModelLedger, {
    system: "You turn a researcher's notes and results into the list of claims their paper will make. You never add information that is not in the notes, the tables, or the library.",
    user: `${paperContext(p)}

Researcher's notes:
"""
${p.notes.trim() || "(no notes)"}
"""

Result data (cell references):
${dataCatalog(p)}

Library (citation keys):
${libraryCatalog(p)}

List every claim the paper should make, in a sensible order:
- background: what is already known (cite library keys that support it; leave citations empty if none fits)
- method: what the researchers did (from the notes). Give one claim to each aspect the notes describe (who or what was studied and where; each group or condition and how it is defined; each measure and its scale; the procedure; the analysis), and keep every number, name and setting in it exactly as the notes write it
- observation: a result; list the exact cell references it rests on in "cells"
- interpretation: what the researchers think the results mean (from the notes)
- limitation: weaknesses the notes mention
- contribution: what this paper offers
Use ids C1, C2, ... Write each claim as one plain sentence. Leave a result value out of the sentence when it has a cell reference (it lives in "cells"); a result number that has no cell stays in the sentence as the notes write it.
strength: "direct" for measured results, "supported" for well-supported statements, "tentative" for interpretations or speculation.
Keep every claim exactly as strong as the notes put it. Never add words such as "first", "novel", "significant", "state-of-the-art", or "comprehensive" unless the notes use them.
${p.genre.claimFocus ? `In this genre: ${p.genre.claimFocus}
` : ""}Only use cell references and citation keys from the lists above.`,
  });
  // Normalise ids and drop references that do not exist, rather than trusting the model.
  const claims = raw.claims.map((c, i) => ({
    ...c,
    id: `C${i + 1}`,
    cells: c.cells.map((r) => r.replace(/[{}\s]/g, "")).filter((r) => p.cells.has(r)),
    citations: c.citations.map((k) => k.replace(/^@/, "")).filter((k) => p.bibKeys.has(k)),
  }));
  const ledger = { claims: keepLooseNumbers(p.notes, coverMethods(p.notes, claims), [...p.cells.values()].map((c) => c.raw)) };
  writeState(paths(p.dir).ledger, ledger);
  return ledger;
}

// ---------- 2. outline ----------

/** Replaces values typed in a claim's text with references to the claim's own cells, so the writer is not tempted to copy them. */
export function linkClaimText(p: Project, c: Claim): string {
  let text = c.text;
  for (const ref of c.cells) {
    const cell = p.cells.get(ref);
    if (!cell) continue;
    const value = cellText(cell).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`(?<![\\w.{])${value}(?![\\w}]|\\.\\d)`), `{{${ref}}}`);
  }
  return text;
}

/** Claims already presented in sections before `sectionId`, mapped to the first section that used them. */
export function claimsUsedBefore(outline: Outline, sectionId: string): Map<string, string> {
  const used = new Map<string, string>();
  for (const s of outline.sections) {
    if (s.id === sectionId) break;
    for (const para of s.paragraphs) for (const id of para.claims) if (!used.has(id)) used.set(id, s.heading);
  }
  return used;
}

function describeClaims(p: Project, claims: Claim[], earlier?: Map<string, string>): string {
  return claims
    .map((c) => {
      const seen = earlier?.get(c.id);
      const note = seen ? `, ALREADY STATED in ${seen}: do not repeat that wording; refer back briefly or add new detail` : "";
      const cells = c.cells.map((r) => `{{${r}}} = ${p.cells.get(r) ? cellText(p.cells.get(r)!) : "?"}`).join(", ");
      const cites = c.citations.map((k) => `[@${k}]`).join(" ");
      const source = c.source && c.source !== c.text ? `\n    details from the notes (include every one, unchanged): "${c.source}"` : "";
      // Numbers with no data reference must be typed; saying so stops models inventing references for them.
      const loose = c.type === "observation" || c.type === "interpretation" ? [...numbersIn(`${c.text} ${c.source ?? ""}`)].filter((n) => !/^\d$/.test(n) && !c.cells.some((r) => p.cells.get(r)?.raw.includes(n))) : [];
      const plain = loose.length ? `\n    no data reference exists for ${loose.join(", ")}: write as plain text, exactly as given` : "";
      return `${c.id} (${c.type}, ${c.strength}${note}): ${linkClaimText(p, c)}${source}${plain}${cells ? `\n    data: ${cells}` : ""}${cites ? `\n    cite: ${cites}` : ""}`;
    })
    .join("\n");
}

export async function buildOutline(p: Project, ledger: Ledger, model: ChatModel): Promise<Outline> {
  const sectionList = p.genre.sections
    .map((s) => `- id "${s.id}", heading "${s.heading}" (about ${s.words} words): ${s.purpose}${p.field.sectionGuidance[s.id] ? ` ${p.field.sectionGuidance[s.id]}` : ""}${s.takes.length ? ` Typically presents: ${s.takes.join(", ")} claims.` : ""}`)
    .join("\n");
  const raw = await structured(model, Outline, {
    system: "You plan the structure of research papers. You organise the given claims; you never add new ones.",
    user: `${paperContext(p)}

Sections (use exactly these ids and headings, in this order):
${sectionList}

Claims:
${describeClaims(p, ledger.claims)}

Plan EVERY section listed above as a list of paragraphs. For each paragraph give:
- point: the paragraph's job in at most 15 words, e.g. "Compare the hybrid system with both single retrievers". No facts, numbers, settings, or tool names: facts come only from the claims.
- claims: the ids of the claims it uses.
Place each claim in the section that typically presents its type (listed above). Every claim should appear at least once. Avoid using the same claim in several sections unless the genre calls for it (e.g. the introduction previewing the main result). Plan roughly one paragraph per 120–180 words of the section's target length.`,
  });
  const outline = repairOutline(p, ledger, raw);
  writeState(paths(p.dir).outline, outline);
  return outline;
}

const DEFAULT_POINT: Record<Claim["type"], string> = {
  background: "Set out what is already known.",
  method: "Describe what was done.",
  observation: "Report the result.",
  interpretation: "Explain what the results mean.",
  limitation: "State the limitation.",
  contribution: "State what this paper contributes.",
};

/**
 * Makes any model's outline usable: keeps the paper type's sections in order, removes facts from
 * paragraph descriptions (they must come from claims), fills empty sections, and places unused claims.
 */
export function repairOutline(p: Project, ledger: Ledger, raw: Outline): Outline {
  const byId = new Map(ledger.claims.map((c) => [c.id, c]));
  const cleanPoint = (point: string, claimIds: string[]) => {
    const kept = point.split(/(?<=[.!?])\s+/).filter((s) => !/\d/.test(s) && s.trim());
    const first = byId.get(claimIds[0] ?? "");
    return kept.slice(0, 2).join(" ").trim() || (first ? DEFAULT_POINT[first.type] : "Present the claims listed.");
  };
  // Which claim types each section presents, and which never belong there, come from the genre file.
  const takes = (id: string) => p.genre.sections.find((s) => s.id === id)?.takes ?? [];
  const sections = p.genre.sections.map((spec) => {
    const got = raw.sections.find((s) => s.id === spec.id) ?? raw.sections.find((s) => s.heading.toLowerCase() === spec.heading.toLowerCase());
    const notHere = spec.excludes;
    const paragraphs = (got?.paragraphs ?? [])
      .map((para) => {
        const claims = [...new Set(para.claims.filter((id) => byId.has(id) && !notHere.includes(byId.get(id)!.type)))];
        return { point: cleanPoint(para.point, claims), claims };
      })
      .filter((para) => para.claims.length > 0);
    // Drop paragraphs that only repeat claims already covered earlier in the same section.
    const covered = new Set<string>();
    const unique = paragraphs.filter((para) => {
      const adds = para.claims.some((id) => !covered.has(id));
      for (const id of para.claims) covered.add(id);
      return adds;
    });
    return { id: spec.id, heading: spec.heading, paragraphs: unique };
  });

  const chunk = (ids: string[], size: number) => Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, i * size + size));
  const claimsOfTypes = (types: Claim["type"][]) => ledger.claims.filter((c) => types.includes(c.type)).map((c) => c.id);

  // Fill sections the model left empty.
  for (const s of sections) {
    if (s.paragraphs.length) continue;
    const ids = claimsOfTypes(takes(s.id));
    s.paragraphs = chunk(ids, takes(s.id).includes("observation") ? 2 : 3).map((group) => ({ point: DEFAULT_POINT[byId.get(group[0]!)!.type], claims: group }));
  }

  // Place claims the outline never used in the first section that fits their type.
  const used = new Set(sections.flatMap((s) => s.paragraphs.flatMap((x) => x.claims)));
  for (const c of ledger.claims) {
    if (used.has(c.id)) continue;
    const target = sections.find((s) => takes(s.id).includes(c.type));
    if (!target) continue;
    const last = target.paragraphs.at(-1);
    if (last && last.claims.length < 3 && byId.get(last.claims[0]!)?.type === c.type) last.claims.push(c.id);
    else target.paragraphs.push({ point: DEFAULT_POINT[c.type], claims: [c.id] });
    used.add(c.id);
  }
  return { sections };
}

// ---------- 3. draft ----------

export interface SectionIssues {
  unknownRefs: string[];
  typedNumbers: string[];
  unknownCitations: string[];
  /** Units or labels that contradict the value beside them ("n = " before a scale range). */
  wrongLabels: string[];
}

export function sectionIssues(p: Project, text: string): SectionIssues {
  const rendered = renderRefs(text, p.cells);
  const stray = findStrayNumbers(text, p.notesNumbers).filter((s) => !s.inNotes);
  const unknown = sanitizeCitations(text, p.bibKeys).unknown;
  const wrongLabels = [
    ...sampleSizeMismatches(text, p.cells).map((x) => `"${x}": that value is not a count, so do not call it n`),
    ...percentMismatches(text, p.cells).map((x) => `"${x}": that value is not a percentage, so do not put % after it`),
    ...statisticMismatches(text, p.cells).map((x) => `"${x}": that value is a different statistic; give it its own name`),
    ...significanceConflicts(text, p.cells).map((x) => `"${x.sentence}": it says the result is ${x.claims}, but ${x.p} shows the opposite`),
    ...mixedMeasureMath(text, p.cells).map((x) => `"${x}": it combines two different measures; remove it`),
    ...unnamedGroupSizes(text, p.cells).map((x) => `"${x.ref}" is the size of the group "${x.row}" only: name that group in the sentence, or remove the number`),
  ];
  return { unknownRefs: rendered.errors.map((e) => `${e.token} (${e.message})`), typedNumbers: stray.map((s) => `${s.number} in "…${s.context}…"`), unknownCitations: unknown, wrongLabels };
}

/**
 * Last resort for references a model still gets wrong after its repair pass: a claim id used as a reference,
 * or typed numbers dressed up as one, become the number the researcher actually wrote.
 */
export function settleRefs(p: Project, text: string, claims: Claim[]): string {
  return text.replace(REF_RE, (token, expr: string) => {
    if (!renderRefs(token, p.cells).errors.length) return token;
    const claim = claims.find((c) => c.id === expr.trim());
    const from = claim ? `${claim.text} ${claim.source ?? ""}` : /[A-Za-z_]\w*\.\w/.test(expr) ? "" : expr;
    const inTables = new Set([...p.cells.values()].flatMap((c) => [...numbersIn(c.raw)]));
    const own = [...numbersIn(from)].filter((n) => p.notesNumbers.has(n) && (!claim || !inTables.has(n)));
    return own.length === 1 ? own[0]! : token;
  });
}

/** The repair list sent back to the model; empty when there is nothing to fix. */
function repairList(p: Project, text: string): string {
  const issues = sectionIssues(p, text);
  return [
    ...issues.unknownRefs.map((x) => `- invalid data reference ${x}`),
    ...issues.typedNumbers.map((x) => `- typed number ${x}: replace it with a {{reference}} from the list, or remove it if it is not in the data or notes`),
    ...issues.wrongLabels.map((x) => `- wrong label ${x}`),
  ].join("\n");
}

/** Internal claim ids such as [C19] or (C3, C4) must never reach the paper. */
export const CLAIM_ID_RE = /\s*[[(]\s*C\d+(?:\s*[,;]\s*C\d+)*\s*[\])]/g;

function cleanProse(s: string): string {
  return stripThinking(s)
    .replace(CLAIM_ID_RE, "")
    // Some models wrap statistics in LaTeX math, which every export would print literally.
    .replace(/\$\s*([\p{L}²]{1,3}\s*[<>=≤≥]\s*(?:\{\{[^{}]+\}\}|[-−]?\d*\.?\d+))\s*\$/gu, "$1")
    .replace(/^```[a-z]*\s*|```\s*$/gi, "")
    .split("\n")
    .filter((line) => !/^\s*#{1,6}\s/.test(line) && !/^\s*\*\*[^*]+\*\*\s*$/.test(line))
    .join("\n")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function draftSection(p: Project, ledger: Ledger, outline: Outline, sectionId: string, model: ChatModel): Promise<{ id: string; heading: string; text: string }> {
  const section = outline.sections.find((s) => s.id === sectionId);
  if (!section) throw new Error(`No section "${sectionId}" in the outline.`);
  const spec: SectionSpec | undefined = p.genre.sections.find((s) => s.id === sectionId);
  const guidance = p.field.sectionGuidance[sectionId];
  const byId = new Map(ledger.claims.map((c) => [c.id, c]));
  // Claims an earlier section already presented, unless this section is where that kind of claim belongs
  // (Results still reports a result the Introduction previewed).
  const earlier = new Map([...claimsUsedBefore(outline, sectionId)].filter(([id]) => !spec?.takes.includes(byId.get(id)?.type as Claim["type"])));
  const plan = section.paragraphs
    .map((para, i) => {
      const claims = para.claims.map((id) => byId.get(id)).filter((c): c is Claim => !!c);
      return `Paragraph ${i + 1} (job: ${para.point})\n${describeClaims(p, claims, earlier) || "(no specific claims: keep it short)"}`;
    })
    .join("\n\n");
  const paperMap = outline.sections.map((s) => `${s.heading}: ${s.paragraphs.map((x) => x.point).join(" / ")}`).join("\n");
  // Sections that present results see every table; the others see only the cells their claims rest on.
  const usesAllData = spec?.takes.includes("observation") ?? /result/.test(sectionId);
  const sectionRefs = usesAllData ? undefined : new Set(section.paragraphs.flatMap((para) => para.claims.flatMap((id) => byId.get(id)?.cells ?? [])));
  const catalog = dataCatalog(p, sectionRefs);

  const system = `You write sections of research papers from a researcher's claim plan. You write only what the plan supports.\n\nFacts may come only from the listed claims, data references, and library. Never add settings, hyperparameters, hardware, tool names, sample sizes, or other details that are not stated there; if a detail a reader would expect is missing, leave it out.\n\n${NUMBER_RULES}\n\n${STYLE_RULES}`;
  const user = `${paperContext(p)}

Whole paper, for context:
${paperMap}

Write the "${section.heading}" section.${spec ? ` Purpose: ${spec.purpose} Aim for about ${spec.words} words.` : ""}${guidance ? ` ${guidance}` : ""}
${voiceExamples(p, section.heading)}
Paragraph plan:
${plan}

Available data references (use only these):
${catalog}

Library:
${libraryCatalog(p)}

Output only the section's paragraphs as plain text separated by blank lines: no heading, no bullet points, no bold, no commentary.`;

  if (model.draftUnit === "paragraph") return draftByParagraph(p, section, spec, byId, earlier, model);

  // About 350 tokens per paragraph is generous; the cap stops a runaway model early.
  const maxTokens = 350 * Math.max(1, section.paragraphs.length) + 400;
  let text = cleanProse(await model.complete({ system, user, maxTokens }));
  // One repair pass for problems we can detect deterministically.
  const problems = repairList(p, text);
  if (problems) {
    text = cleanProse(
      await model.complete({
        system,
        maxTokens,
        user: `${user}\n\nYour draft:\n"""\n${text}\n"""\n\nFix these problems and return the full corrected section, plain text only:\n${problems}`,
      }),
    );
  }
  text = settleRefs(p, dropBadSampleSizes(sanitizeCitations(linkTypedCitations(text, p.bib), p.bibKeys).text, p.cells), ledger.claims);
  return { id: section.id, heading: section.heading, text };
}

const FACT_RULE =
  "Facts may come only from the listed claims, data references, and library. Never add settings, hyperparameters, hardware, tool names, sample sizes, or other details that are not stated there; if a detail a reader would expect is missing, leave it out.";

/**
 * Small local models lose the thread on long prompts, so they write one paragraph at a time:
 * each request holds only that paragraph's job, its claims, its data, and the paragraph before it.
 */
async function draftByParagraph(
  p: Project,
  section: Outline["sections"][number],
  spec: SectionSpec | undefined,
  byId: Map<string, Claim>,
  earlier: Map<string, string>,
  model: ChatModel,
): Promise<{ id: string; heading: string; text: string }> {
  const system = `You write one paragraph of a research paper from the researcher's claims.\n\n${FACT_RULE}\n\n${NUMBER_RULES}\n\n${STYLE_RULES}`;
  const share = spec ? Math.max(60, Math.round(spec.words / Math.max(1, section.paragraphs.length) / 10) * 10) : 120;
  const written: string[] = [];
  for (const [i, para] of section.paragraphs.entries()) {
    const claims = para.claims.map((id) => byId.get(id)).filter((c): c is Claim => !!c);
    // A paragraph with little to say stays short: asking for more only makes a model invent things.
    const facts = claims.reduce((n, c) => n + 1 + (c.source ? noteSentences(c.source).length : 0), 0);
    const words = Math.min(share, 60 + 50 * facts);
    const keys = new Set(claims.flatMap((c) => c.citations));
    const library = keys.size
      ? p.bib.filter((b) => keys.has(b.key)).map((b) => `  @${b.key} — ${shortCite(b)}: ${b.title}`).join("\n")
      : "(no citations in this paragraph)";
    const prev = written.at(-1);
    const user = `${paperContext(p)}

Section: ${section.heading}.${spec ? ` ${spec.purpose}` : ""}
This paragraph's job: ${para.point}

Claims to write (all of them, and nothing else):
${describeClaims(p, claims, earlier)}

Data references:
${dataCatalog(p, new Set(claims.flatMap((c) => c.cells)))}

Library:
${library}
${prev ? `\nPrevious paragraph (continue from it; do not repeat it):\n"""${prev}"""\n` : voiceExamples(p, section.heading, 900)}
Write this single paragraph, about ${words} words. Output only the paragraph text.`;

    let text = cleanProse(await model.complete({ system, user, maxTokens: 900 })).replace(/\s*\n\s*/g, " ");
    const problems = repairList(p, text);
    if (problems) {
      text = cleanProse(await model.complete({ system, maxTokens: 900, user: `${user}\n\nYour paragraph:\n"""${text}"""\n\nFix these problems and return the corrected paragraph only:\n${problems}` })).replace(/\s*\n\s*/g, " ");
    }
    if (text) written.push(settleRefs(p, dropBadSampleSizes(sanitizeCitations(linkTypedCitations(text, p.bib), p.bibKeys).text, p.cells), [...byId.values()]));
  }
  return { id: section.id, heading: section.heading, text: written.join("\n\n") };
}

export async function draftAbstract(p: Project, sections: { heading: string; text: string }[], model: ChatModel, claims: Claim[] = []): Promise<string> {
  const body = sections.map((s) => `${s.heading}\n${s.text}`).join("\n\n");
  const request = {
    maxTokens: 700,
    system: `You write abstracts for research papers from the paper's own text. You add nothing that is not in the paper.\n\n${NUMBER_RULES}\n\n${STYLE_RULES}`,
    user: `${paperContext(p)}

The paper (values appear as {{references}}; keep using them):
"""
${body}
"""

Available data references:
${dataCatalog(p)}

Write a single-paragraph abstract of 150–250 words: the problem, what was done, the main results with their key numbers (as references), and what they mean. No citations in the abstract. Output only the abstract.`,
  };
  let text = cleanProse(await model.complete(request));
  const problems = repairList(p, text);
  if (problems) text = cleanProse(await model.complete({ ...request, user: `${request.user}\n\nYour abstract:\n"""\n${text}\n"""\n\nFix these problems and return the full corrected abstract only:\n${problems}` }));
  const clean = sanitizeCitations(linkTypedCitations(text.replace(/\n+/g, " "), p.bib), new Set()).text.replace(/\s*\[citation needed\]/g, "");
  return settleRefs(p, dropBadSampleSizes(clean, p.cells), claims);
}

export interface DraftProgress {
  (step: string): void;
}

export async function writePaper(p: Project, model: ChatModel, opts: { fresh?: boolean; onStep?: DraftProgress } = {}): Promise<Draft> {
  const say = opts.onStep ?? (() => {});
  const st = paths(p.dir);
  let ledger = opts.fresh ? null : readState(st.ledger, Ledger);
  if (!ledger) {
    say("Building the claim ledger from your notes and tables");
    ledger = await buildLedger(p, model);
  }
  let outline = opts.fresh ? null : readState(st.outline, Outline);
  if (!outline) {
    say("Planning sections and paragraphs");
    outline = await buildOutline(p, ledger, model);
  }
  const sections: { id: string; heading: string; text: string }[] = [];
  for (const s of outline.sections) {
    say(`Writing ${s.heading}`);
    sections.push(await draftSection(p, ledger, outline, s.id, model));
  }
  say("Writing the abstract");
  const abstract = await draftAbstract(p, sections, model, ledger.claims);
  const draft: Draft = { title: p.config.title, abstract, sections, model: `${model.provider}:${model.model}`, generatedAt: new Date().toISOString() };
  writeState(st.draft, draft);
  return draft;
}

/** Count of {{refs}} in a draft: how many numbers are tied to the data. */
export function refCount(draft: Draft): number {
  const all = [draft.abstract, ...draft.sections.map((s) => s.text)].join("\n");
  return [...all.matchAll(REF_RE)].length;
}

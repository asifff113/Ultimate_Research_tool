// "Improve an existing draft": take a paper written elsewhere (e.g. with a chatbot) and rewrite it
// paragraph by paragraph into clear, specific academic prose in the author's voice and the genre's style.
//
// Numbers, citations, formulas and links are locked: each is swapped for a placeholder like [[3]] before
// the model sees the paragraph, and restored afterwards. A rewrite that drops a placeholder or introduces
// a number of its own is retried once and otherwise rejected, keeping the original paragraph.

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import type { ChatModel } from "./llm.ts";
import { stripThinking } from "./llm.ts";
import { paths, writeState, type ModelConfig, type Project } from "./project.ts";
import type { Genre } from "./packs.ts";
import { slug } from "./tables.ts";
import { learnedExamples, sectionKind } from "./learn.ts";
import type { Draft } from "./writer.ts";

// ---------- parsing a pasted paper ----------

export interface ParsedPaper {
  title?: string;
  abstract: string[];
  sections: { heading: string; paragraphs: string[] }[];
  references: string;
}

// A standard section name on its own line, optionally "X and Y" ("Results and Discussion").
const KNOWN_HEADINGS =
  /^(abstract|introduction|background|related work|literature review|theoretical framework|methods?|methodology|materials and methods|experimental setup|experiments?|results?|findings|discussion|conclusions?|summary|limitations|future work|implications|acknowledge?ments?|references|bibliography|works cited|appendix)(?:\s+(?:and|&)\s+[a-z][a-z ]{2,30})?$/i;

function headingOf(line: string): string | null {
  const t = line.trim();
  if (!t) return null;
  let m = /^#{1,6}\s+(.+)$/.exec(t);
  if (m) return m[1]!.replace(/\*\*/g, "").trim();
  m = /^\\(?:sub)*section\*?\{(.+)\}\s*$/.exec(t);
  if (m) return m[1]!.trim();
  m = /^\*\*([^*]{2,80})\*\*:?$/.exec(t);
  if (m) return m[1]!.trim();
  m = /^((?:\d+\.)*\d+\.?|[IVX]+\.)\s+([A-Z][^.!?]{1,80})$/.exec(t);
  if (m) return m[2]!.trim();
  if (t.length < 70 && KNOWN_HEADINGS.test(t.replace(/:$/, ""))) return t.replace(/:$/, "");
  return null;
}

export function parsePaper(text: string): ParsedPaper {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: ParsedPaper = { abstract: [], sections: [], references: "" };
  let current: { heading: string; lines: string[] } | null = null;
  const pre: string[] = [];
  const blocks: { heading: string; lines: string[] }[] = [];
  for (const line of lines) {
    const h = headingOf(line);
    if (h) {
      if (current) blocks.push(current);
      current = { heading: h, lines: [] };
    } else if (current) current.lines.push(line);
    else pre.push(line);
  }
  if (current) blocks.push(current);

  const paras = (ls: string[]) =>
    ls
      .join("\n")
      .split(/\n\s*\n/)
      .map((x) => x.trim())
      .filter(Boolean);

  // Title: a leading "# Heading" that is not a section name, or a short first line before any heading.
  let leading = paras(pre);
  const firstLine = (lines.find((l) => l.trim()) ?? "").trim();
  if (blocks[0] && pre.every((l) => !l.trim()) && /^#\s/.test(firstLine) && !KNOWN_HEADINGS.test(blocks[0].heading)) {
    const b = blocks.shift()!;
    out.title = b.heading;
    leading = paras(b.lines);
  } else if (leading[0] && leading[0].length < 200 && !/[.!?]$/.test(leading[0]) && !leading[0].includes("\n")) {
    out.title = leading.shift()!.replace(/^title\s*:\s*/i, "");
  }
  // Text between the title and the first heading is the abstract unless there is an Abstract section.

  for (const b of blocks) {
    const h = b.heading.toLowerCase();
    if (/^(references|bibliography|works cited)/.test(h)) out.references = b.lines.join("\n").trim();
    else if (/^abstract/.test(h)) out.abstract.push(...paras(b.lines));
    else out.sections.push({ heading: b.heading, paragraphs: paras(b.lines) });
  }
  if (out.abstract.length === 0 && leading.length) out.abstract = leading;
  else if (leading.length) out.sections.unshift({ heading: "Introduction", paragraphs: leading });
  return out;
}

// ---------- locking numbers and citations ----------

const PROTECT: RegExp[] = [
  /\$\$[\s\S]+?\$\$|\$[^$\n]+\$/g, // math
  /\\(?:cite[pt]?|ref|eqref|autoref|cref|label)\{[^}]*\}/g, // LaTeX references
  /\[@[^\]]+\]/g, // pandoc citations
  /\[\d+(?:\s*[-–,]\s*\d+)*\]/g, // [1], [1, 2], [3–5]
  /\((?:[A-Z][\p{L}'’-]+(?: et al\.?)?(?:,? (?:and|&) [A-Z][\p{L}'’-]+)?,? (?:19|20)\d{2}[a-z]?(?:[;,] ?)?)+\)/gu, // (Smith et al., 2020; Lee, 2021)
  /https?:\/\/\S+|doi:\s*\S+/gi, // links
  /(?<![\p{L}\d.])[-+−]?(?:\d+(?:[.,]\d+)*|\.\d+)(?:\s?%|\s?±\s?\d*\.?\d+%?)?/gu, // numbers, APA ".001", percentages, ±
];

export interface Masked {
  text: string;
  tokens: string[];
}

export function mask(text: string): Masked {
  // Collect matches from every pattern on the original text (earlier patterns win overlaps),
  // then replace them in one pass, so placeholders are never masked again.
  const spans: { start: number; end: number }[] = [];
  for (const re of PROTECT) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (!spans.some((s) => start < s.end && end > s.start)) spans.push({ start, end });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const tokens: string[] = [];
  let out = "";
  let last = 0;
  for (const s of spans) {
    tokens.push(text.slice(s.start, s.end));
    out += `${text.slice(last, s.start)}[[${tokens.length}]]`;
    last = s.end;
  }
  return { text: out + text.slice(last), tokens };
}

export function unmask(text: string, tokens: string[]): string {
  return text.replace(/\[\[(\d+)\]\]/g, (m, n: string) => tokens[Number(n) - 1] ?? m);
}

/** Problems that make a rewrite unsafe: lost placeholders, unknown placeholders, or new numbers. */
export function rewriteProblems(masked: Masked, rewritten: string): string[] {
  const problems: string[] = [];
  const missing = masked.tokens.map((_, i) => `[[${i + 1}]]`).filter((ph) => !rewritten.includes(ph));
  if (missing.length) problems.push(`these placeholders are missing: ${missing.join(", ")} — keep every placeholder`);
  const extra = [...rewritten.matchAll(/\[\[(\d+)\]\]/g)].map((m) => Number(m[1])).filter((n) => n < 1 || n > masked.tokens.length);
  if (extra.length) problems.push(`these placeholders do not exist: ${extra.map((n) => `[[${n}]]`).join(", ")}`);
  const digitWords = (s: string) => new Set((s.replace(/\[\[\d+\]\]/g, " ").match(/\S*\d\S*/g) ?? []).map((w) => w.replace(/[.,;:)(]+$/, "")));
  const before = digitWords(masked.text);
  const added = [...digitWords(rewritten)].filter((w) => !before.has(w));
  if (added.length) problems.push(`these numbers are new: ${added.join(", ")} — do not add numbers; numbers only appear as placeholders`);
  const moved = movedCitations(masked, rewritten);
  if (moved.length) problems.push(`these citations moved to a different statement: ${moved.join(", ")} — keep each citation on the claim it supported`);
  return problems;
}

const STOP = new Set(["about", "above", "after", "again", "against", "also", "although", "among", "because", "before", "being", "between", "could", "during", "every", "first", "furthermore", "however", "moreover", "other", "should", "since", "their", "there", "these", "those", "through", "under", "until", "where", "which", "while", "would", "within", "without"]);
const sentencesOf = (s: string) => s.split(/(?<=[.!?])\s+(?=[A-Z[])/);
const stems = (s: string) => new Set((s.replace(/\[\[\d+\]\]/g, " ").toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.slice(0, 5)));

/**
 * Citations that ended up on a different statement: the rewritten sentence holding the citation is not
 * the one that best matches the sentence the citation originally supported.
 */
export function movedCitations(masked: Masked, rewritten: string): string[] {
  const moved: string[] = [];
  const after = sentencesOf(rewritten);
  if (after.length < 2) return moved;
  masked.tokens.forEach((tok, i) => {
    if (!/^[[(\\]/.test(tok)) return; // only citations, not numbers or math
    const ph = `[[${i + 1}]]`;
    const before = sentencesOf(masked.text).find((s) => s.includes(ph));
    const holder = after.findIndex((s) => s.includes(ph));
    if (!before || holder < 0) return;
    const anchor = stems(before);
    if (anchor.size < 2) return;
    const overlap = after.map((s) => {
      const st = stems(s);
      return [...anchor].filter((w) => st.has(w)).length;
    });
    const best = Math.max(...overlap);
    if (best >= 2 && overlap[holder]! < best - 1) moved.push(`${ph} ${tok}`);
  });
  return moved;
}

// ---------- rewriting ----------

const EDIT_RULES = `How to rewrite:
- Keep every claim, every result, and the same level of certainty. Do not add facts, examples, or references; do not remove claims.
- Write like an experienced researcher in this field: specific, direct, plain. Prefer the concrete statement over talk about significance.
- Vary sentence length. Do not open with throat-clearing ("In recent years", "In today's world") and do not end the paragraph by restating it.
- Never use: delve, pivotal, crucial, underscore, showcase, tapestry, realm, intricate, multifaceted, meticulous, groundbreaking, transformative, "it is worth noting", "plays a crucial/vital role", "not only ... but also", "sheds light on", "paves the way", stacked hedges such as "may potentially".
- Turn bullet lists into flowing prose unless the list is a genuine enumeration (e.g. a list of contributions).
- Placeholders like [[3]] stand for numbers, citations, formulas, or links. Keep every placeholder exactly as written (it may move within the sentence). Never write a number yourself.`;

export interface Revision {
  section: string;
  index: number;
  before: string;
  after: string;
  status: "rewritten" | "kept";
  reason?: string;
}

function voice(samples: { text: string }[], maxChars = 1200): string {
  const paras = samples.flatMap((s) => s.text.split(/\n\s*\n/).map((x) => x.replace(/\s+/g, " ").trim())).filter((x) => x.length > 200);
  const picked: string[] = [];
  let used = 0;
  for (const p of paras) {
    if (used + p.length > maxChars) continue;
    picked.push(p);
    used += p.length;
    if (picked.length >= 2) break;
  }
  return picked.length ? `\nThe author's own writing (match its tone, rhythm and word choice; do not copy its content):\n${picked.map((x) => `"""${x}"""`).join("\n")}\n` : "";
}

function learnedVoice(ctx: ReviseContext, section: string): string {
  if (!ctx.fieldId) return "";
  const ex = learnedExamples(ctx.fieldId, sectionKind(section), 1).filter((x) => x.length <= 1400);
  if (!ex.length) return "";
  return `\nHow a published ${ctx.fieldLabel.toLowerCase()} paper writes this kind of section (match its register and rhythm; never copy its content):\n${ex.map((x) => `"""${x}"""`).join("\n")}\n`;
}

export interface ReviseContext {
  title: string;
  genre: Genre;
  fieldLabel: string;
  conventions: string[];
  samples: { text: string }[];
  /** Field id, to use examples learned from real papers when the author gave no samples. */
  fieldId?: string;
}

export async function reviseParagraph(ctx: ReviseContext, section: string, paragraph: string, previous: string | undefined, model: ChatModel): Promise<{ text: string; status: "rewritten" | "kept"; reason?: string }> {
  if (paragraph.trim().length < 40) return { text: paragraph, status: "kept", reason: "too short to rewrite" };
  const m = mask(paragraph);
  const system = `You are an expert academic editor. You rewrite one paragraph of a paper so it reads as if written by a skilled researcher in the field.\n\n${EDIT_RULES}`;
  const user = `Paper: ${ctx.title}
Genre: ${ctx.genre.label}. Field: ${ctx.fieldLabel}.
How this genre is written:
${ctx.genre.style.map((s) => `- ${s}`).join("\n")}
${ctx.conventions.length ? `Field conventions:\n${ctx.conventions.map((s) => `- ${s}`).join("\n")}\n` : ""}${voice(ctx.samples) || learnedVoice(ctx, section)}
Section: ${section}
${previous ? `Previous paragraph, already revised (continue naturally from it; do not repeat it):\n"""${previous}"""\n` : ""}
Paragraph to rewrite:
"""
${m.text}
"""

Output only the rewritten paragraph.`;
  let attempt = "";
  let problems: string[] = [];
  for (let i = 0; i < 2; i++) {
    const reply = await model.complete({
      system,
      user: i === 0 ? user : `${user}\n\nYour previous rewrite:\n"""${attempt}"""\nIt has problems: ${problems.join("; ")}. Fix them and output only the paragraph.`,
      maxTokens: Math.max(600, Math.round(paragraph.length / 2)),
    });
    attempt = stripThinking(reply).replace(/^["“]+|["”]+$/g, "").replace(/^```[a-z]*\s*|```\s*$/gi, "").replace(/\s*\n\s*/g, " ").trim();
    problems = rewriteProblems(m, attempt);
    if (!problems.length && attempt) return { text: unmask(attempt, m.tokens), status: "rewritten" };
  }
  return { text: paragraph, status: "kept", reason: `the rewrite changed locked content (${problems.join("; ")})` };
}

const TITLE_FLUFF = /\b(comprehensive|multifaceted|novel|groundbreaking|transformative|unveiling|unlocking|delving|exploring the|a deep dive|the impact of|an in-depth|holistic|paradigm)\b/i;

/** Rewrites a title only if it uses generic filler; the topic words and any numbers stay. */
export async function reviseTitle(ctx: ReviseContext, title: string, model: ChatModel): Promise<string> {
  if (!title.trim() || !TITLE_FLUFF.test(title)) return title;
  const m = mask(title);
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await model.complete({
      system: "You are an academic editor. You make paper titles specific and plain.",
      user: `Genre: ${ctx.genre.label}. Field: ${ctx.fieldLabel}.\nTitle: "${m.text}"\n\nRewrite the title so it names the topic in plain words, using the topic words already in it. Do not add claims, counts, or words in brackets. Do not use: comprehensive, multifaceted, novel, groundbreaking, transformative, "the impact of", "a deep dive".${m.tokens.length ? " Keep the [[n]] placeholders exactly." : ""} At most 15 words. Output only the title.`,
      maxTokens: 200,
    });
    const t = stripThinking(reply).replace(/^["“'#\s]+|["”'\s]+$/g, "").split("\n")[0]!.trim();
    const newBrackets = /[[\]{}<>]/.test(t.replace(/\[\[\d+\]\]/g, "")) && !/[[\]{}<>]/.test(title);
    if (t && t.split(/\s+/).length <= 18 && !newBrackets && !TITLE_FLUFF.test(t) && !rewriteProblems(m, t).length) return unmask(t, m.tokens);
  }
  return title;
}

/** Which of the genre's sections the draft seems to lack. */
export function missingSections(genre: Genre, headings: string[]): string[] {
  const syn: Record<string, string[]> = {
    methods: ["method", "methodology", "materials", "approach", "procedure", "design"],
    method: ["method", "approach", "model", "framework"],
    results: ["result", "finding", "evaluation", "outcome"],
    discussion: ["discussion", "interpretation", "implication"],
    conclusion: ["conclusion", "summary", "concluding", "future"],
    introduction: ["introduction", "background", "motivation"],
    related_work: ["related", "literature", "prior", "background"],
    experiments: ["experiment", "setup", "evaluation", "data"],
  };
  const hs = headings.map((h) => h.toLowerCase());
  return genre.sections
    .filter((s) => {
      const words = [...(syn[s.id] ?? []), ...s.heading.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && !["and", "with"].includes(w))];
      return !hs.some((h) => words.some((w) => h.includes(w)));
    })
    .map((s) => s.heading);
}

export interface ReviseOptions {
  genre?: string;
  field?: string;
  title?: string;
  authors?: string[];
  venue?: string;
  model: Partial<ModelConfig> & { provider: string; name: string };
}

/** Creates a revise-mode project folder holding the original draft. */
export function createRevisionProject(dir: string, original: string, opts: ReviseOptions, samples?: string): string {
  if (existsSync(paths(dir).config)) throw new Error(`${dir} already contains a project.`);
  const parsed = parsePaper(original);
  const p = paths(dir);
  mkdirSync(p.samples, { recursive: true });
  const title = opts.title?.trim() || parsed.title || "Untitled paper";
  const config = { title, authors: opts.authors ?? [], mode: "revise", genre: opts.genre ?? "research-article", field: opts.field ?? "general", spelling: "US", ...(opts.venue ? { venue: opts.venue } : {}), model: opts.model };
  writeFileSync(p.config, `# Improve an existing draft (Ultimate Research Tool)\n${YAML.stringify(config)}`, "utf8");
  writeFileSync(join(dir, "original.md"), original, "utf8");
  writeFileSync(p.notes, "", "utf8");
  if (samples?.trim()) writeFileSync(join(p.samples, "my-writing.md"), samples, "utf8");
  return title;
}

/** Rewrites the project's original.md (all of it, or one section) and saves the draft and the revision log. */
export async function revisePaper(p: Project, original: string, model: ChatModel, opts: { section?: string; say?: (s: string) => void; previous?: Draft | null } = {}): Promise<{ draft: Draft; revisions: Revision[]; missing: string[] }> {
  const say = opts.say ?? (() => {});
  const parsed = parsePaper(original);
  const ctx: ReviseContext = { title: p.config.title, genre: p.genre, fieldLabel: p.field.label, conventions: p.field.conventions, samples: p.samples, fieldId: p.field.id };
  const revisions: Revision[] = [];
  const parts = [{ id: "abstract", heading: "Abstract", paragraphs: parsed.abstract }, ...parsed.sections.map((s) => ({ id: slug(s.heading) || "section", heading: s.heading, paragraphs: s.paragraphs }))];
  const results = new Map<string, string[]>();
  for (const part of parts) {
    const old = part.id === "abstract" ? opts.previous?.abstract : opts.previous?.sections.find((s) => s.id === part.id)?.text;
    if (opts.section && opts.section !== part.id && old !== undefined) {
      results.set(part.id, old.split(/\n\s*\n/));
      continue;
    }
    say(`Revising ${part.heading}`);
    const out: string[] = [];
    for (const [i, para] of part.paragraphs.entries()) {
      const r = await reviseParagraph(ctx, part.heading, para, out.at(-1), model);
      out.push(r.text);
      revisions.push({ section: part.heading, index: i + 1, before: para, after: r.text, status: r.status, reason: r.reason });
    }
    results.set(part.id, out);
  }
  let title = opts.previous?.title ?? p.config.title;
  if (!opts.section) {
    say("Revising the title");
    const t = await reviseTitle(ctx, p.config.title, model);
    if (t !== p.config.title) revisions.unshift({ section: "Title", index: 1, before: p.config.title, after: t, status: "rewritten" });
    title = t;
  }
  const draft: Draft = {
    title,
    abstract: (results.get("abstract") ?? []).join(" "),
    sections: parts.filter((x) => x.id !== "abstract").map((x) => ({ id: x.id, heading: x.heading, text: (results.get(x.id) ?? []).join("\n\n") })),
    references: parsed.references || undefined,
    model: `${model.provider}:${model.model}`,
    generatedAt: new Date().toISOString(),
  };
  writeState(paths(p.dir).draft, draft);
  if (!opts.section) writeState(join(paths(p.dir).state, "revisions.json"), revisions);
  return { draft, revisions, missing: missingSections(p.genre, parsed.sections.map((s) => s.heading)) };
}

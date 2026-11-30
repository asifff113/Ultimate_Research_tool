// Response to reviewers: split the reviews into numbered points, tie each to the sentences it is about,
// decide whether it leads to a change or a rebuttal, draft the point-by-point letter, and keep track of
// what is done. The letter never says a change was made before it is marked done.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { z } from "zod";
import { type ChatModel, structured } from "./llm.ts";
import { type Paper, closestSentences, namePlaces, numberedChunks, paperFromProject, paperFromText } from "./paper.ts";
import { numbersIn } from "./refs.ts";
import { readState, writeState } from "./project.ts";

export const Point = z.object({
  /** "R1.3": reviewer 1, third point. */
  id: z.string(),
  reviewer: z.string(),
  kind: z.enum(["major", "minor", "general"]),
  comment: z.string(),
  action: z.enum(["change", "rebuttal", "answer", "undecided"]),
  /** What to change in the paper (for "change"). */
  change: z.string(),
  /** The reply that goes into the letter. */
  response: z.string(),
  /** Sentences of the paper the point is about, as they read when the point was added. */
  targets: z.array(z.object({ section: z.string(), paragraph: z.number(), text: z.string() })),
  done: z.boolean(),
  draftedBy: z.string().default(""),
});
export type Point = z.infer<typeof Point>;

export const ResponsePlan = z.object({
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  points: z.array(Point),
  /** The reviews exactly as pasted. */
  reviews: z.string(),
});
export type ResponsePlan = z.infer<typeof ResponsePlan>;

// ---------- splitting ----------

const REVIEWER = /^\s*(?:#{1,6}\s*)?\**\s*(?:comments? (?:from|of|by) )?((?:(?:anonymous )?(?:reviewer|referee)\s*(?:#|no\.?\s*)?(?:[0-9]+|[A-F]\b|[ivx]+\b))|(?:associate |handling |area )?(?:editor|chair)(?:-in-chief)?|meta[- ]?review(?:er)?|R[1-9])\s*(?:'s)?\s*(?:comments?|report|review)?\s*\**\s*(?:[:.\-–—]\s*)?(.*)$/i;
const GROUP = /^\s*(?:#{1,6}\s*)?\**\s*(major|minor|general|specific|other|detailed|additional)\s+(?:comments?|concerns?|issues?|points?|remarks?|weaknesses)\b[^.]{0,30}$/i;
const SECTION_LABEL = /^\s*(?:#{1,6}\s*)?\**\s*(?:summary|strengths?|weaknesses?|questions?(?: for (?:the )?authors?)?|comments?(?: to (?:the )?authors?)?|suggestions?|recommendation|overall(?: assessment| recommendation| evaluation)?)\s*\**\s*:?\s*$/i;
const ITEM = /^\s*(?:\(?(\d{1,2}|[a-h])[.)]\s+|\[(\d{1,2})\]\s*|(?:[RC]\d+[.\-]\d+|(?:comment|point|q|w)\s*\d+)\s*[:.)]?\s*|[-*•]\s+)(?=\S)/i;

export interface SplitPoint {
  reviewer: string;
  kind: Point["kind"];
  comment: string;
}

const tidyReviewer = (s: string) => {
  const m = /(\d+|[A-F]$|[ivx]+$)/i.exec(s.trim());
  if (/editor|chair|meta/i.test(s)) return s.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  return `Reviewer ${m?.[1]?.toUpperCase() ?? "1"}`;
};

/** Splits pasted reviews into one point per comment, without a model. */
export function splitReviews(text: string): SplitPoint[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const points: SplitPoint[] = [];
  let reviewer = "Reviewer 1";
  let kind: Point["kind"] = "general";
  let buf: string[] = [];
  let inList = false;
  const flush = () => {
    const comment = buf.join(" ").replace(/\s+/g, " ").trim();
    buf = [];
    // "None." or a bare "Thank you" needs no answer of its own.
    if (comment.length > 8 && !/^(?:none|n\/a|no (?:further )?comments?)\.?$/i.test(comment)) points.push({ reviewer, kind, comment });
  };
  for (const line of lines) {
    const who = line.length < 90 ? REVIEWER.exec(line) : null;
    // "Reviewer 2 (Remarks to the Author):" is a heading, not a comment.
    const after = (who?.[2] ?? "").replace(/^\s*\(?\s*(?:remarks|comments?|report)\s+(?:to|for)\s+(?:the\s+)?authors?\s*\)?\s*:?/i, "").replace(/^\s*\([^)]*\)\s*:?\s*$/, "").trim();
    if (who && after.split(/\s+/).length < 12) {
      flush();
      reviewer = tidyReviewer(who[1]!);
      kind = "general";
      inList = false;
      if (after) buf.push(after);
      continue;
    }
    const group = line.length < 80 ? GROUP.exec(line) : null;
    if (group) {
      flush();
      kind = /major/i.test(group[1]!) ? "major" : /minor/i.test(group[1]!) ? "minor" : "general";
      inList = false;
      continue;
    }
    if (SECTION_LABEL.test(line)) {
      flush();
      kind = /weakness/i.test(line) ? "major" : /question|suggestion/i.test(line) ? "minor" : "general";
      inList = false;
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      flush();
      inList = true;
      buf.push(line.slice(item[0].length));
      continue;
    }
    if (!line.trim()) {
      // A blank line ends a paragraph comment; inside a numbered item, an indented continuation may follow.
      if (!inList) flush();
      else buf.push("");
      continue;
    }
    if (inList && buf.at(-1) === "" && !/^\s{2,}/.test(line)) {
      flush();
      inList = false;
    }
    buf.push(line.trim());
  }
  flush();
  return points;
}

const PRAISE = /^(?:(?:this|the) (?:paper|manuscript|study|work) (?:is|presents|investigates|studies|proposes|addresses|examines)|the authors (?:present|study|propose|investigate|examine|address)|thank|overall|in general|i (?:enjoyed|read|recommend))/i;
const ASKS = /\?|\b(?:should|must|need\w*|please|unclear|missing|lack\w*|not (?:clear|enough|convinc\w+|justified|reported|discussed|explained)|add|clarify|explain|justify|report|include|consider|revise|rewrite|compare|provide|discuss|would like|recommend that|concern\w*|weak\w*|problem\w*|insufficient|overclaim\w*)\b/i;

/** The starting plan: every comment numbered per reviewer and tied to the sentences it is about. */
export function planResponse(paper: Paper, reviews: string): ResponsePlan {
  const split = splitReviews(reviews);
  if (!split.length) throw new Error("No review comments found in that text.");
  const count = new Map<string, number>();
  const points: Point[] = split.map((s) => {
    const n = (count.get(s.reviewer) ?? 0) + 1;
    count.set(s.reviewer, n);
    const letter = /Reviewer (\w+)/.exec(s.reviewer)?.[1];
    const id = `${letter ? `R${letter}` : s.reviewer.split(/\s+/).map((w) => w[0]).join("").toUpperCase()}.${n}`;
    const summaryOnly = s.kind === "general" && PRAISE.test(s.comment) && !ASKS.test(s.comment);
    const targets = closestSentences(paper, s.comment, 3, 2).map((x) => ({ section: x.section, paragraph: x.paragraph, text: x.text }));
    return { id, reviewer: s.reviewer, kind: s.kind, comment: s.comment, action: summaryOnly ? "answer" : "undecided", change: "", response: summaryOnly ? "We thank the reviewer for the careful reading of our manuscript and for this assessment." : "", targets, done: summaryOnly, draftedBy: "" };
  });
  const now = new Date().toISOString();
  return { title: paper.title, createdAt: now, updatedAt: now, points, reviews };
}

// ---------- drafting with a model ----------

/** "We have updated the Methods": nothing is revised until the authors say so. */
export const CLAIMS_DONE = /\b(?:we(?: have|'ve)(?: now| also| since| therefore| accordingly)? (?:updated|revised|added|included|changed|replaced|modified|expanded|clarified|rewritten|removed|reworded|corrected|reanaly[sz]ed|rerun|conducted|performed|toned|softened|moved|incorporated|addressed)|we now (?:include|report|describe|provide|state|use)|has(?: now)? been (?:updated|revised|added|included|changed|replaced|modified|expanded|clarified|rewritten|removed|corrected)|have(?: now)? been (?:updated|revised|added|included|changed|replaced|modified|expanded|clarified|rewritten|removed|corrected)|the revised (?:manuscript|version|text) (?:now )?(?:includes|reports|describes))\b/i;

const ModelPoint = z.object({
  action: z.enum(["change", "rebuttal", "answer"]),
  sentences: z.array(z.string()),
  change: z.string(),
  response: z.string(),
});

/** Drafts an answer for each open point. Answers that bring in numbers from nowhere are rejected. */
export async function draftResponses(paper: Paper, plan: ResponsePlan, model: ChatModel, opts: { only?: string; say?: (s: string) => void } = {}): Promise<{ drafted: number; rejected: string[] }> {
  const say = opts.say ?? (() => {});
  const chunks = numberedChunks(paper, 12_000);
  const byId = new Map(paper.sentences.map((s) => [s.id, s]));
  const targets = plan.points.filter((p) => (opts.only ? p.id === opts.only : !p.response.trim()));
  const rejected: string[] = [];
  let drafted = 0;
  for (const [i, point] of targets.entries()) {
    say(`Drafting the answer to ${point.id} (${i + 1} of ${targets.length})`);
    // The piece of the paper that talks most about this comment.
    const near = closestSentences(paper, point.comment, 6, 1);
    const chunk = [...chunks].sort((a, b) => near.filter((s) => b.ids.has(s.id)).length - near.filter((s) => a.ids.has(s.id)).length)[0]!;
    const allowed = numbersIn(`${paper.sentences.map((s) => s.text).join(" ")} ${point.comment}`);
    let problem = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await structured(model, ModelPoint, {
          system: "You help authors answer peer reviewers. You are courteous, specific and honest: you never claim an experiment, analysis or result that the paper does not contain, and you never invent numbers or references.",
          user: `Paper: ${paper.title}

Relevant part of the paper, one sentence per line:
${chunk.text}

Reviewer comment ${point.id} (${point.reviewer}):
"""${point.comment}"""

Decide how to answer:
- "change": the comment is right and the text should be revised. In "change", say exactly what the authors should change.
- "rebuttal": the authors can reasonably disagree, or the request is outside the study's scope. Explain why, politely.
- "answer": the comment is a question or remark that needs a reply but no change.
- sentences: ids of the sentences the comment is about (may be empty).
- response: the reply to put in the letter, addressed to the reviewer, in the first person plural, 2 to 6 sentences. For a change, describe the revision as proposed ("We will revise …"). If the reply needs a result or fact the paper does not contain, write [to be added: what is needed] in its place.${problem ? `\n\nYour previous answer was rejected: ${problem}` : ""}`,
        });
        const invented = [...numbersIn(`${r.response} ${r.change}`.replace(/\bS\d+\b|\bR\w*\.\d+\b/g, ""))].filter((n) => !allowed.has(n) && !/^\d$/.test(n));
        if (invented.length) {
          problem = `it contains numbers that are not in the paper or the comment (${invented.join(", ")}).`;
          continue;
        }
        const claimed = CLAIMS_DONE.exec(r.response)?.[0];
        if (claimed) {
          problem = `it says a change was already made ("${claimed}"). Nothing has been changed yet: write "We will …".`;
          continue;
        }
        point.action = r.action;
        point.change = r.action === "change" ? namePlaces(paper, r.change.trim()) : "";
        // An id tagged on at the end of a clause is dropped; one that is part of the sentence becomes a place.
        point.response = namePlaces(paper, r.response.replace(/\s*\[S\d+(?:\s*,\s*S\d+)*\](?=\s*(?:[.,;:)]|$))/g, "")).trim();
        const found = r.sentences.map((x) => byId.get(x.replace(/[[\]\s]/g, "").toUpperCase())).filter((s): s is NonNullable<typeof s> => !!s);
        if (found.length) point.targets = found.slice(0, 4).map((s) => ({ section: s.section, paragraph: s.paragraph, text: s.text }));
        point.draftedBy = `${model.provider}:${model.model}`;
        drafted++;
        problem = "";
        break;
      } catch (e) {
        problem = (e as Error).message.slice(0, 200);
      }
    }
    if (problem) rejected.push(`${point.id}: ${problem}`);
  }
  plan.updatedAt = new Date().toISOString();
  return { drafted, rejected };
}

// ---------- tracking ----------

/** Whether the sentences a point is about still read as they did: a changed sentence suggests the work is done. */
export function targetStatus(paper: Paper | null, point: Point): ("unchanged" | "changed")[] {
  if (!paper) return point.targets.map(() => "unchanged");
  const now = new Set(paper.sentences.map((s) => s.text));
  return point.targets.map((t) => (now.has(t.text) ? "unchanged" : "changed"));
}

export const progress = (plan: ResponsePlan) => ({
  total: plan.points.length,
  done: plan.points.filter((p) => p.done).length,
  changes: plan.points.filter((p) => p.action === "change").length,
  rebuttals: plan.points.filter((p) => p.action === "rebuttal").length,
  undecided: plan.points.filter((p) => p.action === "undecided").length,
});

export const readPlan = (file: string) => readState(file, ResponsePlan);
export const savePlan = (file: string, plan: ResponsePlan) => writeState(file, { ...plan, updatedAt: new Date().toISOString() });

// ---------- the letter ----------

interface LetterBlock {
  type: "title" | "heading" | "quote" | "text" | "label";
  text: string;
}

function letterBlocks(plan: ResponsePlan): LetterBlock[] {
  const open = plan.points.filter((p) => !p.done);
  const blocks: LetterBlock[] = [
    { type: "title", text: "Response to Reviewers" },
    { type: "text", text: `Manuscript: ${plan.title}` },
    { type: "text", text: "Dear Editor," },
    { type: "text", text: "We thank you and the reviewers for the time and care given to our manuscript. Below we answer every comment in turn. Each comment is quoted, followed by our response and, where the manuscript was revised, the place of the change." },
  ];
  if (open.length) blocks.push({ type: "text", text: `[DRAFT: ${open.length} of ${plan.points.length} points are not yet done: ${open.map((p) => p.id).join(", ")}. Do not send this version.]` });
  for (const reviewer of [...new Set(plan.points.map((p) => p.reviewer))]) {
    blocks.push({ type: "heading", text: reviewer });
    for (const p of plan.points.filter((x) => x.reviewer === reviewer)) {
      blocks.push({ type: "label", text: `Comment ${p.id}${p.kind === "general" ? "" : ` (${p.kind})`}` }, { type: "quote", text: p.comment });
      blocks.push({ type: "label", text: "Response" }, { type: "text", text: p.response.trim() || "[to be written]" });
      if (p.action === "change") {
        const places = [...new Set(p.targets.map((t) => `${t.section}, paragraph ${t.paragraph}`))].join("; ");
        blocks.push({ type: "label", text: "Changes in the manuscript" });
        blocks.push({ type: "text", text: p.done ? `${p.change || "Revised."}${places ? ` (${places})` : ""}` : `[pending: ${p.change || "describe the change"}${places ? ` (${places})` : ""}]` });
      }
    }
  }
  blocks.push({ type: "text", text: "We hope the revised manuscript is now suitable for publication." }, { type: "text", text: "Sincerely,\nThe authors" });
  return blocks;
}

export function letterMarkdown(plan: ResponsePlan): string {
  return `${letterBlocks(plan)
    .map((b) => (b.type === "title" ? `# ${b.text}` : b.type === "heading" ? `## ${b.text}` : b.type === "label" ? `**${b.text}**` : b.type === "quote" ? `> ${b.text}` : b.text))
    .join("\n\n")}\n`;
}

export async function letterDocx(plan: ResponsePlan): Promise<Buffer> {
  const children = letterBlocks(plan).flatMap((b) => {
    if (b.type === "title") return [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(b.text)] })];
    if (b.type === "heading") return [new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(b.text)] })];
    if (b.type === "label") return [new Paragraph({ spacing: { before: 160, after: 60 }, children: [new TextRun({ text: b.text, bold: true, size: 22 })] })];
    if (b.type === "quote") return [new Paragraph({ indent: { left: 567 }, spacing: { after: 120 }, children: [new TextRun({ text: b.text, italics: true, size: 22 })] })];
    return b.text.split("\n").map((line) => new Paragraph({ spacing: { after: 120 }, alignment: AlignmentType.LEFT, children: [new TextRun({ text: line, size: 22 })] }));
  });
  return Packer.toBuffer(new Document({ creator: "Ultimate Research Tool", title: "Response to Reviewers", styles: { default: { document: { run: { font: "Times New Roman" } } } }, sections: [{ children }] }));
}

/** Writes response-letter.md and .docx into a folder. */
export async function writeLetter(folder: string, plan: ResponsePlan): Promise<string[]> {
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const md = join(folder, "response-letter.md");
  const docx = join(folder, "response-letter.docx");
  writeFileSync(md, letterMarkdown(plan), "utf8");
  writeFileSync(docx, await letterDocx(plan));
  return [md, docx];
}

// ---------- sessions: where a response lives ----------
// For a paper project it is saved with the project; for a pasted paper, in its own folder beside the text.

export const isProjectFolder = (folder: string) => existsSync(join(folder, "urt.yaml"));
export const sessionFile = (folder: string) => (isProjectFolder(folder) ? join(folder, ".urt", "response.json") : join(folder, "response.json"));
export const letterFolder = (folder: string) => (isProjectFolder(folder) ? join(folder, "out") : folder);

export interface Session {
  folder: string;
  plan: ResponsePlan;
  /** The paper as it reads now (null if it can no longer be opened). */
  paper: Paper | null;
}

function paperIn(folder: string): Paper | null {
  try {
    if (isProjectFolder(folder)) return paperFromProject(folder);
    const file = join(folder, "paper.md");
    return existsSync(file) ? paperFromText(readFileSync(file, "utf8")) : null;
  } catch {
    return null;
  }
}

export function openSession(folder: string): Session {
  const plan = readPlan(sessionFile(folder));
  if (!plan) throw new Error(`No response to reviewers in ${folder}.`);
  return { folder, plan, paper: paperIn(folder) };
}

/** Starts a response. `pasted` is the paper's text, kept beside the plan when the paper is not a project. */
export function createSession(folder: string, reviews: string, opts: { pasted?: string; title?: string; fresh?: boolean } = {}): Session {
  if (existsSync(sessionFile(folder)) && !opts.fresh) throw new Error(`A response already exists in ${folder}.`);
  const paper = opts.pasted !== undefined ? paperFromText(opts.pasted, opts.title) : paperFromProject(folder);
  const plan = planResponse(paper, reviews);
  mkdirSync(join(sessionFile(folder), ".."), { recursive: true });
  if (opts.pasted !== undefined) writeFileSync(join(folder, "paper.md"), opts.title && !/^#\s/.test(opts.pasted) ? `# ${opts.title}\n\n${opts.pasted}` : opts.pasted, "utf8");
  savePlan(sessionFile(folder), plan);
  return { folder, plan, paper };
}

export const PointPatch = Point.pick({ action: true, change: true, response: true, done: true, comment: true }).partial();

export function updatePoint(folder: string, id: string, patch: z.infer<typeof PointPatch>): Point {
  const { plan } = openSession(folder);
  const point = plan.points.find((p) => p.id === id);
  if (!point) throw new Error(`There is no point ${id}.`);
  Object.assign(point, Object.fromEntries(Object.entries(PointPatch.parse(patch)).filter(([, v]) => v !== undefined)));
  savePlan(sessionFile(folder), plan);
  return point;
}

/** Joins a point to the one before it, when the splitting cut one comment in two. */
export function mergeUp(folder: string, id: string): ResponsePlan {
  const { plan } = openSession(folder);
  const i = plan.points.findIndex((p) => p.id === id);
  const point = plan.points[i];
  const before = plan.points[i - 1];
  if (!point || !before || before.reviewer !== point.reviewer) throw new Error("There is no earlier point from the same reviewer to join this to.");
  before.comment = `${before.comment} ${point.comment}`;
  before.response = [before.response, point.response].filter(Boolean).join(" ");
  before.change = [before.change, point.change].filter(Boolean).join(" ");
  before.done = false;
  if (before.action === "undecided" || before.action === "answer") before.action = point.action;
  before.targets = [...before.targets, ...point.targets.filter((t) => !before.targets.some((x) => x.text === t.text))].slice(0, 4);
  plan.points.splice(i, 1);
  savePlan(sessionFile(folder), plan);
  return plan;
}

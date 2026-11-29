// Paper reader: summaries and answers that are grounded in the paper. Every sentence shown carries a
// passage and a quote, and the quote is checked against the text: what a model cannot quote is not shown.

import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { z } from "zod";
import { type ChatModel, structured } from "./llm.ts";
import { pdfTextToParagraphs, sectionKind } from "./learn.ts";
import { parsePaper } from "./revise.ts";
import { numbersIn } from "./refs.ts";
import { splitSentences } from "./paper.ts";

export interface Passage {
  /** "P1", "P2" … in reading order. */
  id: string;
  section: string;
  /** Page number for PDFs, 0 otherwise. */
  page: number;
  text: string;
}

export interface ReadableDocument {
  name: string;
  title: string;
  passages: Passage[];
}

/** A passage-sized piece: long blocks (common in PDF text) are cut at sentence ends. */
function pieces(paragraph: string, max = 900): string[] {
  if (paragraph.length <= max) return [paragraph];
  const out: string[] = [];
  let current = "";
  for (const s of splitSentences(paragraph)) {
    if (current && current.length + s.length > max) {
      out.push(current);
      current = "";
    }
    current += `${current ? " " : ""}${s}`;
  }
  if (current) out.push(current);
  return out;
}

const REFERENCE_HEADING = /^(?:references|bibliography|works cited|literature cited)\b/i;

/** Builds passages from text; `pages` holds one string per PDF page (or one string for a text file). */
export function documentFrom(name: string, pages: string[], paged: boolean): ReadableDocument {
  const passages: Passage[] = [];
  let section = "Beginning";
  let title = "";
  let inReferences = false;
  pages.forEach((page, pi) => {
    for (const block of page.split(/\n\s*\n/)) {
      let text = block.trim();
      const heading = /^#{1,6}\s+(.*)$/m.exec(text.split("\n")[0] ?? "");
      if (heading) {
        const h = heading[1]!.replace(/\*\*/g, "").trim();
        if (!title && passages.length === 0 && sectionKind(h) === "other") title = h;
        else section = h;
        inReferences = REFERENCE_HEADING.test(h);
        text = text.split("\n").slice(1).join("\n").trim();
      } else if (text.length < 60 && !/[.!?]$/.test(text) && /^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|introduction|methods?|results|discussion|conclusions?|references|bibliography|related work|limitations)\b/i.test(text)) {
        section = text.replace(/^[\d.]+\s+/, "");
        inReferences = REFERENCE_HEADING.test(section);
        continue;
      }
      if (inReferences || !text) continue;
      const clean = text.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
      if (!title && section === "Beginning" && passages.length === 0 && clean.length < 200 && !/[.!?]$/.test(clean)) {
        title = clean;
        continue;
      }
      // A sentence cut by a page or column break continues in the next block.
      const last = passages.at(-1);
      if (last && !heading && last.section === section && !/[.!?:]["')\]]*$/.test(last.text) && /^[\p{Ll}(\d]/u.test(clean)) {
        last.text = `${last.text} ${clean}`;
        continue;
      }
      if (clean.length < 25) continue;
      for (const part of pieces(clean)) passages.push({ id: `P${passages.length + 1}`, section, page: paged ? pi + 1 : 0, text: part });
    }
  });
  if (!passages.length) throw new Error("No readable text found. A scanned PDF has pictures of pages, not text: run it through OCR first.");
  return { name, title: title || name, passages };
}

export async function openDocument(file: string, name = basename(file)): Promise<ReadableDocument> {
  const ext = extname(name).toLowerCase();
  if (ext === ".pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(readFileSync(file)));
    const { text } = await extractText(pdf, { mergePages: false });
    return documentFrom(name, (Array.isArray(text) ? text : [text]).map((t) => pdfTextToParagraphs(t)), true);
  }
  if (![".md", ".txt", ".tex"].includes(ext)) throw new Error("Use a PDF, Markdown, text or LaTeX file.");
  const raw = readFileSync(file, "utf8");
  // Headings in plain text and LaTeX are recognised the same way the other tools read papers.
  const parsed = parsePaper(raw);
  const rebuilt = [parsed.title ? `# ${parsed.title}` : "", parsed.abstract.length ? `## Abstract\n\n${parsed.abstract.join("\n\n")}` : "", ...parsed.sections.map((s) => `## ${s.heading}\n\n${s.paragraphs.join("\n\n")}`)].filter(Boolean).join("\n\n");
  return documentFrom(name, [rebuilt], false);
}

// ---------- quotes must be real ----------

const flat = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/(\p{L})-\s+(?=\p{Ll})/gu, "$1")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();

/** The passage that really contains the quote (the one named first), or null if the paper does not say it. */
export function findQuote(doc: ReadableDocument, quote: string, claimed?: string): Passage | null {
  // A quote shortened with an ellipsis is checked part by part.
  const parts = flat(quote.replace(/^["“'\s]+|["”'\s]+$/g, "")).split(/\s*(?:\.\.\.|\[\.\.\.\])\s*/).filter(Boolean);
  if (!parts.length || parts.join("").length < 20) return null;
  const holds = (p: Passage) => {
    const text = flat(p.text);
    let from = 0;
    return parts.every((part) => {
      const at = text.indexOf(part.replace(/[.,;:]+$/, ""), from);
      if (at < 0) return false;
      from = at + 1;
      return true;
    });
  };
  const named = doc.passages.find((p) => p.id === claimed);
  return named && holds(named) ? named : (doc.passages.find(holds) ?? null);
}

export interface Grounded {
  sentence: string;
  quote: string;
  passage: string;
  section: string;
  page: number;
}

export interface Reading {
  points: Grounded[];
  /** Model sentences that could not be traced to the paper, and so are not shown. */
  dropped: number;
  /** "provider:model", or "" for passages picked without a model. */
  model: string;
  notes: string[];
}

const ModelPoints = z.object({ points: z.array(z.object({ sentence: z.string(), passage: z.string(), quote: z.string() })) });

/** Keeps a model's sentence only if its quote is in the paper and its numbers are in that passage. */
export function ground(doc: ReadableDocument, points: z.infer<typeof ModelPoints>["points"]): { points: Grounded[]; dropped: number } {
  const out: Grounded[] = [];
  let dropped = 0;
  for (const point of points) {
    const sentence = point.sentence.replace(/\s*\[?\bP\d+\b\]?/g, "").trim();
    const passage = findQuote(doc, point.quote, point.passage.replace(/[[\]\s]/g, "").toUpperCase());
    const known = passage ? numbersIn(passage.text) : new Set<string>();
    if (!sentence || !passage || [...numbersIn(sentence)].some((n) => !known.has(n) && !/^\d$/.test(n))) {
      dropped++;
      continue;
    }
    if (!out.some((o) => flat(o.sentence) === flat(sentence))) out.push({ sentence, quote: point.quote.replace(/^["“\s]+|["”\s]+$/g, ""), passage: passage.id, section: passage.section, page: passage.page });
  }
  return { points: out, dropped };
}

function chunk(passages: Passage[], max = 11_000): Passage[][] {
  const out: Passage[][] = [[]];
  let size = 0;
  for (const p of passages) {
    if (size + p.text.length > max && out.at(-1)!.length) {
      out.push([]);
      size = 0;
    }
    out.at(-1)!.push(p);
    size += p.text.length;
  }
  return out;
}

const listing = (passages: Passage[]) => passages.map((p) => `[${p.id}] (${p.section}) ${p.text}`).join("\n\n");

const GROUNDING = `For every sentence give:
- sentence: your sentence, in plain words
- passage: the id of the passage it comes from
- quote: the exact words from that passage that show it, copied character for character (one sentence or less, at least a few words). Never paraphrase inside "quote".
Say nothing that you cannot quote. Copy numbers exactly.`;

const CUES = /\b(?:we (?:propose|present|show|find|found|investigate|examine|introduce|conclude|demonstrate)|(?:our|the) (?:results|findings) (?:show|suggest|indicate)|in this (?:paper|study|article|work)|this (?:paper|study|article) |significant\w*|outperform\w*|limitation\w*|in conclusion|aim(?:ed)? to|the main finding)\b/i;

/** Without a model: the sentences of the paper that announce aims, findings and limits, quoted as they are. */
export function keySentences(doc: ReadableDocument, max = 10): Grounded[] {
  const order = { abstract: 0, conclusion: 1, results: 2, discussion: 3, introduction: 4, methods: 5, related: 7, other: 6 } as const;
  return doc.passages
    .flatMap((p) => splitSentences(p.text).map((s) => ({ s, p, score: (CUES.test(s) ? 10 : 0) - order[sectionKind(p.section)] })))
    .filter((x) => x.s.length >= 40 && x.s.length <= 400 && (x.score > 0 || sectionKind(x.p.section) === "abstract"))
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .sort((a, b) => Number(a.p.id.slice(1)) - Number(b.p.id.slice(1)))
    .map(({ s, p }) => ({ sentence: s, quote: s, passage: p.id, section: p.section, page: p.page }));
}

export async function summarizeDocument(doc: ReadableDocument, model?: ChatModel, say: (s: string) => void = () => {}): Promise<Reading> {
  if (!model) return { points: keySentences(doc), dropped: 0, model: "", notes: ["Without a model, these are sentences quoted from the paper."] };
  const parts = chunk(doc.passages);
  const per = Math.max(2, Math.ceil(10 / parts.length));
  const all: Grounded[] = [];
  const notes: string[] = [];
  let dropped = 0;
  for (const [i, part] of parts.entries()) {
    say(parts.length > 1 ? `Summarising part ${i + 1} of ${parts.length}` : "Summarising the paper");
    try {
      const reply = await structured(model, ModelPoints, {
        system: "You summarise research papers faithfully. Every sentence you write is backed by an exact quote from the text.",
        user: `Paper: ${doc.title}

Passages:
${listing(part)}

Summarise ${parts.length > 1 ? "this part of the paper" : "the paper"} in ${parts.length > 1 ? `up to ${per}` : "6 to 10"} sentences: the question, what was done, what was found, and its limits.
${GROUNDING}`,
      });
      const g = ground(doc, reply.points);
      all.push(...g.points);
      dropped += g.dropped;
    } catch (e) {
      notes.push(`Part ${i + 1} could not be summarised: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  if (dropped) notes.push(`${dropped} sentence(s) from the model could not be traced to the paper and were left out.`);
  if (!all.length) return { points: keySentences(doc), dropped, model: "", notes: [...notes, "The model produced nothing that could be traced to the paper; these are sentences quoted from it instead."] };
  return { points: all, dropped, model: `${model.provider}:${model.model}`, notes };
}

const STOP = new Set("the a an and or of in on for to with from by at as is are was were be this that these those what which who how why when where does do did can could would should it its their there about into than then".split(" "));
const terms = (s: string) => (s.toLowerCase().match(/[\p{L}\d]{2,}/gu) ?? []).filter((w) => !STOP.has(w)).map((w) => (w.length > 6 ? w.slice(0, 6) : w));

/** The passages that best match a question (BM25 over word stems). */
export function relevantPassages(doc: ReadableDocument, question: string, n = 6): Passage[] {
  const docs = doc.passages.map((p) => terms(`${p.section} ${p.text}`));
  const average = docs.reduce((s, d) => s + d.length, 0) / docs.length;
  const query = [...new Set(terms(question))];
  const idf = new Map(query.map((q) => {
    const df = docs.filter((d) => d.includes(q)).length;
    return [q, Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))];
  }));
  return doc.passages
    .map((p, i) => {
      const d = docs[i]!;
      let score = 0;
      for (const q of query) {
        const tf = d.filter((w) => w === q).length;
        if (tf) score += idf.get(q)! * ((tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * d.length) / average)));
      }
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.p);
}

export interface Answer extends Reading {
  question: string;
  /** False when the paper does not answer the question. */
  found: boolean;
  /** The closest passages, so the reader can look for themselves. */
  passages: Passage[];
}

const ModelAnswer = z.object({ answered: z.boolean(), points: ModelPoints.shape.points });

export async function askDocument(doc: ReadableDocument, question: string, model?: ChatModel, say: (s: string) => void = () => {}): Promise<Answer> {
  if (!question.trim()) throw new Error("Type a question.");
  const passages = relevantPassages(doc, question);
  const base: Answer = { question, found: false, passages: passages.slice(0, 3), points: [], dropped: 0, model: "", notes: [] };
  if (!passages.length) return { ...base, notes: ["No passage of the paper mentions the words of your question."] };
  if (!model) {
    const wanted = new Set(terms(question));
    const points = passages.slice(0, 3).map((p) => {
      const best = splitSentences(p.text).map((s) => ({ s, hit: terms(s).filter((w) => wanted.has(w)).length })).sort((a, b) => b.hit - a.hit)[0]!.s;
      return { sentence: best, quote: best, passage: p.id, section: p.section, page: p.page };
    });
    return { ...base, found: true, points, notes: ["Without a model, these are the sentences that match your question best."] };
  }
  say(`Asking ${model.provider} / ${model.model}`);
  // In reading order, which models follow better than ranking order.
  const ordered = [...passages].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const reply = await structured(model, ModelAnswer, {
    system: "You answer questions about one research paper, using only the passages given. Every sentence of your answer is backed by an exact quote.",
    user: `Paper: ${doc.title}

Passages:
${listing(ordered)}

Question: ${question}

If the passages answer the question, set answered to true and answer in 1 to 5 sentences. If they do not, set answered to false and give no points.
${GROUNDING}`,
  });
  const g = ground(doc, reply.points);
  const notes: string[] = [];
  if (g.dropped) notes.push(`${g.dropped} sentence(s) from the model could not be traced to the paper and were left out.`);
  const found = reply.answered && g.points.length > 0;
  if (!found) notes.push(reply.answered ? "The model's answer could not be traced to the paper. Read the closest passages below." : "The paper does not seem to answer this. The closest passages are below.");
  return { ...base, found, points: found ? g.points : [], dropped: g.dropped, model: `${model.provider}:${model.model}`, notes };
}

export function readingMarkdown(doc: ReadableDocument, reading: Reading, question?: string): string {
  const out = [`# ${doc.title}`, "", question ? `**Question:** ${question}` : "## Summary", ""];
  for (const p of reading.points) out.push(`- ${p.sentence}`, `  > "${p.quote}" — ${p.section}${p.page ? `, page ${p.page}` : ""} [${p.passage}]`);
  for (const n of reading.notes) out.push("", `_${n}_`);
  return `${out.join("\n")}\n`;
}

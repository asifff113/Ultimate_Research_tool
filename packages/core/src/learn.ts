// Continuous improvement. The tool learns from two sources, and both are plain files you can move:
//   1. Real papers → a knowledge pack per field (~/.urt/learned/<field>.json): example paragraphs by
//      section, word frequencies of human writing in that field, and sentence-length statistics.
//      The writer uses the examples as style anchors; the checker uses the frequencies so it stops
//      flagging words that are normal in the field. Packs can be built anywhere and imported.
//   2. Your decisions → feedback (~/.urt/learned/feedback.jsonl), e.g. a rewrite you rejected.
// Both can be exported as training data (JSONL) to fine-tune a model elsewhere; the fine-tuned model
// is then used here like any other model and compared with `urt bench`.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { z } from "zod";
import { parsePaper } from "./revise.ts";

/** URT_HOME moves all saved learning (useful for tests and portable installs). */
export const LEARN_DIR = join(process.env.URT_HOME ?? join(homedir(), ".urt"), "learned");
export const FEEDBACK_FILE = join(LEARN_DIR, "feedback.jsonl");

export const SECTION_KINDS = ["abstract", "introduction", "related", "methods", "results", "discussion", "conclusion", "other"] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

const Paragraph = z.object({ kind: z.enum(SECTION_KINDS), text: z.string(), source: z.string(), words: z.number() });
export const KnowledgePack = z.object({
  format: z.literal("urt-knowledge-pack"),
  version: z.literal(1),
  field: z.string(),
  updated: z.string(),
  documents: z.array(z.object({ name: z.string(), title: z.string(), words: z.number(), hash: z.string(), added: z.string() })),
  paragraphs: z.array(Paragraph),
  vocab: z.record(z.string(), z.number()),
  totalWords: z.number(),
  sentences: z.record(z.string(), z.object({ n: z.number(), mean: z.number(), sd: z.number() })),
});
export type KnowledgePack = z.infer<typeof KnowledgePack>;

const MAX_PARAGRAPHS_PER_KIND = 1500;
const MAX_VOCAB = 30000;

export function sectionKind(heading: string): SectionKind {
  const h = heading.toLowerCase();
  if (/abstract|summary$/.test(h)) return "abstract";
  if (/introduction|motivation/.test(h)) return "introduction";
  if (/related|literature|background|prior work|theoretical/.test(h)) return "related";
  if (/method|material|procedure|design|approach|setup|participants|data collection|experiment/.test(h)) return "methods";
  if (/result|finding|evaluation|analysis/.test(h)) return "results";
  if (/discussion|implication|limitation|interpretation/.test(h)) return "discussion";
  if (/conclusion|concluding|future work/.test(h)) return "conclusion";
  return "other";
}

// ---------- reading documents ----------

const HEADING_LINE =
  /^(?:(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+)?(?:abstract|introduction|background|related work|literature review|methods?|methodology|materials and methods|experimental setup|experiments?|results?|findings|results and discussion|discussion|conclusions?|limitations|future work|acknowledge?ments?|references|bibliography)\b[\w ,&:-]{0,40}$/i;

// TeX bitmap fonts (T1 encoding) carry no Unicode map, so a PDF reader returns slot numbers instead of
// characters. Slots 0x0E to 0x16 are quote marks and dashes. (0x0D, a low single quote, looks like a
// line break and is left alone.) Slots 0x1B to 0x1F are ligatures, replaced only as part of a word.
// The opening single quote sits where ASCII has a backtick: replaced only where an apostrophe closes it.
const TEX_SLOT = /[\x0e-\x16\x1b-\x1f]/;
const TEX_PUNCTUATION = "‹›“”„«»–—";
const TEX_LIGATURES = ["ff", "fi", "fl", "ffi", "ffl"];
const TEX_LIGATURE = /(?<=\p{Script=Latin})[\x1b-\x1f]|[\x1b-\x1f](?=(?:-\r?\n\s*)?\p{Script=Latin})/gu;
const TEX_OPENING_QUOTE = /`(?=[\p{L}\p{N}](?:[^`']|'(?=\p{L})){0,80}'(?!\p{L}))/gu;

function repairTexSlots(text: string): string {
  // Text without any of these codes did not come from such a font and is not touched.
  if (!TEX_SLOT.test(text)) return text;
  return text
    .replace(/[\x0e-\x16]/g, (c) => TEX_PUNCTUATION[c.charCodeAt(0) - 0x0e]!)
    .replace(TEX_LIGATURE, (c) => TEX_LIGATURES[c.charCodeAt(0) - 0x1b]!)
    .replace(TEX_OPENING_QUOTE, "‘");
}

/** Turns text extracted from a PDF (one line per printed line) back into headings and paragraphs. */
export function pdfTextToParagraphs(raw: string): string {
  const lines = repairTexSlots(raw).split(/\r?\n/).map((l) => l.trim());
  const lengths = lines.filter((l) => l.length > 20).map((l) => l.length).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)] ?? 80;
  const out: string[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (!buf.length) return;
    const joined = buf.reduce((acc, l) => (acc.endsWith("-") && /^[a-z]/.test(l) ? acc.slice(0, -1) + l : acc ? `${acc} ${l}` : l), "");
    out.push(joined, "");
    buf = [];
  };
  for (const line of lines) {
    if (!line) {
      flush();
      continue;
    }
    if (/^\d{1,4}$/.test(line) || /^(page \d+|\d+ of \d+)$/i.test(line)) continue;
    const numbered = /^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+[A-Z][A-Za-z ,:&-]{2,60}$/.test(line) && !/[.]$/.test(line);
    if (line.length < 70 && (HEADING_LINE.test(line) || numbered)) {
      flush();
      out.push(`## ${line.replace(/^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+/, "")}`, "");
      continue;
    }
    buf.push(line);
    if (/[.!?]["')\]]?$/.test(line) && line.length < 0.85 * median) flush();
  }
  flush();
  return out.join("\n");
}

export async function readDocument(file: string): Promise<string> {
  const ext = extname(file).toLowerCase();
  if (ext === ".pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(readFileSync(file)));
    const { text } = await extractText(pdf, { mergePages: true });
    return pdfTextToParagraphs(Array.isArray(text) ? text.join("\n") : text);
  }
  return readFileSync(file, "utf8");
}

// ---------- building packs ----------

export function emptyPack(field: string): KnowledgePack {
  return { format: "urt-knowledge-pack", version: 1, field, updated: new Date().toISOString(), documents: [], paragraphs: [], vocab: {}, totalWords: 0, sentences: {} };
}

export const packPath = (field: string) => join(LEARN_DIR, `${field.replace(/[^a-z0-9-]/gi, "_")}.json`);

const packCache = new Map<string, KnowledgePack | null>();

export function loadPack(field: string): KnowledgePack | null {
  if (packCache.has(field)) return packCache.get(field)!;
  let pack: KnowledgePack | null = null;
  try {
    if (existsSync(packPath(field))) {
      const parsed = KnowledgePack.safeParse(JSON.parse(readFileSync(packPath(field), "utf8")));
      pack = parsed.success ? parsed.data : null;
    }
  } catch {
    pack = null;
  }
  packCache.set(field, pack);
  return pack;
}

export function savePack(pack: KnowledgePack) {
  mkdirSync(LEARN_DIR, { recursive: true });
  pack.updated = new Date().toISOString();
  writeFileSync(packPath(pack.field), JSON.stringify(pack), "utf8");
  packCache.set(pack.field, pack);
}

export function listPacks(): { field: string; documents: number; paragraphs: number; words: number; updated: string }[] {
  if (!existsSync(LEARN_DIR)) return [];
  return readdirSync(LEARN_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => loadPack(basename(f, ".json")))
    .filter((p): p is KnowledgePack => !!p)
    .map((p) => ({ field: p.field, documents: p.documents.length, paragraphs: p.paragraphs.length, words: p.totalWords, updated: p.updated }));
}

/** A paragraph worth learning from: real prose, not a table, caption, header, or licence text. */
function goodParagraph(t: string): boolean {
  const words = t.split(/\s+/).length;
  if (words < 40 || words > 350) return false;
  if (/©|copyright|licen[cs]e|received:|accepted:|https?:\/\/|doi\.org|corresponding author|e-?mail/i.test(t)) return false;
  const letters = (t.match(/[A-Za-z]/g) ?? []).length;
  const digits = (t.match(/\d/g) ?? []).length;
  return letters / t.length > 0.6 && digits / Math.max(1, letters) < 0.12 && /[.!?]["')\]]?$/.test(t.trim());
}

const tokenize = (t: string) => t.toLowerCase().match(/[a-z][a-z'-]+/g) ?? [];
const sentenceLengths = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.split(/\s+/).length).filter((n) => n >= 3);

export interface LearnReport {
  added: number;
  skipped: string[];
  paragraphs: number;
}

/** Adds documents to a field's pack. Documents already in the pack (same content) are skipped. */
export function learnFromTexts(pack: KnowledgePack, docs: { name: string; text: string }[]): LearnReport {
  const report: LearnReport = { added: 0, skipped: [], paragraphs: 0 };
  const known = new Set(pack.documents.map((d) => d.hash));
  const seenText = new Set(pack.paragraphs.map((p) => p.text.slice(0, 120)));
  const sums: Record<string, { n: number; sum: number; sq: number }> = {};
  for (const [k, v] of Object.entries(pack.sentences)) sums[k] = { n: v.n, sum: v.mean * v.n, sq: (v.sd ** 2 + v.mean ** 2) * v.n };

  for (const doc of docs) {
    const hash = createHash("sha256").update(doc.text).digest("hex").slice(0, 16);
    if (known.has(hash)) {
      report.skipped.push(`${doc.name} (already learned)`);
      continue;
    }
    const paper = parsePaper(doc.text);
    const blocks = [{ heading: "Abstract", paragraphs: paper.abstract }, ...paper.sections];
    let words = 0;
    for (const b of blocks) {
      const kind = sectionKind(b.heading);
      for (const para of b.paragraphs) {
        const clean = para.replace(/\s+/g, " ").trim();
        const toks = tokenize(clean);
        words += toks.length;
        for (const w of toks) pack.vocab[w] = (pack.vocab[w] ?? 0) + 1;
        const lens = sentenceLengths(clean);
        const s = (sums[kind] ??= { n: 0, sum: 0, sq: 0 });
        for (const n of lens) {
          s.n++;
          s.sum += n;
          s.sq += n * n;
        }
        if (goodParagraph(clean) && !seenText.has(clean.slice(0, 120))) {
          seenText.add(clean.slice(0, 120));
          pack.paragraphs.push({ kind, text: clean, source: doc.name, words: clean.split(/\s+/).length });
          report.paragraphs++;
        }
      }
    }
    if (words < 150) {
      report.skipped.push(`${doc.name} (too little readable text)`);
      continue;
    }
    pack.totalWords += words;
    pack.documents.push({ name: doc.name, title: paper.title ?? doc.name, words, hash, added: new Date().toISOString() });
    known.add(hash);
    report.added++;
  }
  for (const [k, s] of Object.entries(sums)) {
    if (!s.n) continue;
    const mean = s.sum / s.n;
    pack.sentences[k] = { n: s.n, mean: Math.round(mean * 10) / 10, sd: Math.round(Math.sqrt(Math.max(0, s.sq / s.n - mean * mean)) * 10) / 10 };
  }
  // Keep packs a manageable size: the most recent paragraphs per kind, the most frequent words.
  for (const kind of SECTION_KINDS) {
    const ofKind = pack.paragraphs.filter((p) => p.kind === kind);
    if (ofKind.length > MAX_PARAGRAPHS_PER_KIND) {
      const drop = new Set(ofKind.slice(0, ofKind.length - MAX_PARAGRAPHS_PER_KIND));
      pack.paragraphs = pack.paragraphs.filter((p) => !drop.has(p));
    }
  }
  if (Object.keys(pack.vocab).length > MAX_VOCAB) pack.vocab = Object.fromEntries(Object.entries(pack.vocab).sort((a, b) => b[1] - a[1]).slice(0, MAX_VOCAB));
  return report;
}

/** Merges a pack built elsewhere into the local pack for the same field. */
export function mergePacks(into: KnowledgePack, from: KnowledgePack): KnowledgePack {
  const known = new Set(into.documents.map((d) => d.hash));
  const fresh = from.documents.filter((d) => !known.has(d.hash));
  if (!fresh.length) return into;
  const freshNames = new Set(fresh.map((d) => d.name));
  into.documents.push(...fresh);
  into.paragraphs.push(...from.paragraphs.filter((p) => freshNames.has(p.source)));
  for (const [w, n] of Object.entries(from.vocab)) into.vocab[w] = (into.vocab[w] ?? 0) + n;
  into.totalWords += from.totalWords;
  for (const [k, s] of Object.entries(from.sentences)) {
    const a = into.sentences[k];
    if (!a) into.sentences[k] = s;
    else {
      const n = a.n + s.n;
      into.sentences[k] = { n, mean: Math.round(((a.mean * a.n + s.mean * s.n) / n) * 10) / 10, sd: Math.round(((a.sd * a.n + s.sd * s.n) / n) * 10) / 10 };
    }
  }
  return into;
}

// ---------- using what was learned ----------

/** Example paragraphs from real papers in the field, for one kind of section (the field pack, then "general"). */
export function learnedExamples(field: string, kind: SectionKind, n = 2, query = ""): string[] {
  const pack = loadPack(field) ?? loadPack("general");
  if (!pack) return [];
  const pool = pack.paragraphs.filter((p) => p.kind === kind && p.words <= 200);
  if (!pool.length) return [];
  const q = new Set(tokenize(query).filter((w) => w.length > 4));
  const scored = pool.map((p, i) => ({ p, score: q.size ? tokenize(p.text).filter((w) => q.has(w)).length : (i * 7919) % pool.length }));
  scored.sort((a, b) => b.score - a.score);
  const picked: string[] = [];
  const sources = new Set<string>();
  for (const { p } of scored) {
    if (sources.has(p.source)) continue; // one per paper, for variety
    sources.add(p.source);
    picked.push(p.text);
    if (picked.length >= n) break;
  }
  return picked;
}

/** How often a word appears per 1,000 words of real writing in the field (null if nothing learned yet). */
export function fieldRate(field: string, word: string): number | null {
  const pack = loadPack(field) ?? loadPack("general");
  if (!pack || pack.totalWords < 20000) return null;
  return ((pack.vocab[word.toLowerCase()] ?? 0) / pack.totalWords) * 1000;
}

// ---------- feedback and training data ----------

export interface Feedback {
  time: string;
  kind: "rewrite-rejected" | "rewrite-accepted" | "claims-edited";
  field: string;
  genre: string;
  section?: string;
  before?: string;
  after?: string;
  model?: string;
}

export function appendFeedback(f: Omit<Feedback, "time">) {
  mkdirSync(LEARN_DIR, { recursive: true });
  appendFileSync(FEEDBACK_FILE, JSON.stringify({ time: new Date().toISOString(), ...f }) + "\n", "utf8");
}

export function readFeedback(): Feedback[] {
  if (!existsSync(FEEDBACK_FILE)) return [];
  return readFileSync(FEEDBACK_FILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Feedback);
}

const KIND_LABEL: Record<SectionKind, string> = { abstract: "abstract", introduction: "introduction", related: "related-work", methods: "methods", results: "results", discussion: "discussion", conclusion: "conclusion", other: "body" };

/**
 * Training data for fine-tuning a model elsewhere (chat JSONL, accepted by most fine-tuning services):
 * - style examples: real paragraphs from the packs, as "write a <section> paragraph for a <field> paper"
 * - preference pairs: rewrites you rejected (prompt / chosen = your original / rejected = the rewrite)
 */
export function trainingData(fields?: string[]): string[] {
  const lines: string[] = [];
  const packs = listPacks()
    .map((p) => loadPack(p.field)!)
    .filter((p) => !fields?.length || fields.includes(p.field));
  for (const pack of packs) {
    for (const p of pack.paragraphs) {
      lines.push(
        JSON.stringify({
          messages: [
            { role: "system", content: `You write ${KIND_LABEL[p.kind]} paragraphs for ${pack.field} research papers, in the style of published work.` },
            { role: "user", content: `Write ${/^[aeiou]/.test(KIND_LABEL[p.kind]) ? "an" : "a"} ${KIND_LABEL[p.kind]} paragraph.` },
            { role: "assistant", content: p.text },
          ],
        }),
      );
    }
  }
  for (const f of readFeedback()) {
    if (f.kind === "rewrite-rejected" && f.before && f.after)
      lines.push(JSON.stringify({ prompt: `Improve this ${f.section ?? ""} paragraph of a ${f.field} paper without changing its claims, numbers or citations.`, chosen: f.before, rejected: f.after }));
  }
  return lines;
}

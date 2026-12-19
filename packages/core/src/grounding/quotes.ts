// Quotes must be real: finding a quote in a document, keeping a model's sentence only when its quote and its
// numbers are in the paper, and ranking the passages of one document for a question. These moved here from
// reader.ts unchanged; reader.ts re-exports them, so every caller keeps working.

import { numbersIn } from "../refs.ts";
import type { Grounded, Passage, ReadableDocument } from "../reader.ts";

/** Text folded so that quotes copied from a PDF still match: quotes, dashes, hyphenation, spacing and case. */
export const flat = (s: string) =>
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

/** What a model returns for one sentence: the sentence, the passage it names, and the quote that shows it. */
export interface ModelPoint {
  sentence: string;
  passage: string;
  quote: string;
}

/** Keeps a model's sentence only if its quote is in the paper and its numbers are in that passage. */
export function ground(doc: ReadableDocument, points: ModelPoint[]): { points: Grounded[]; dropped: number } {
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

const STOP = new Set("the a an and or of in on for to with from by at as is are was were be this that these those what which who how why when where does do did can could would should it its their there about into than then".split(" "));

/** Words of a text for matching: lower case, without common words, long words cut to six letters. */
export const terms = (s: string) => (s.toLowerCase().match(/[\p{L}\d]{2,}/gu) ?? []).filter((w) => !STOP.has(w)).map((w) => (w.length > 6 ? w.slice(0, 6) : w));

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

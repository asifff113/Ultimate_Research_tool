// Chunks: the unit the library search ranks. A chunk is a run of consecutive paragraphs of one file and one
// section (about 150 to 400 words), so a hit is big enough to match a question and still points at paragraphs
// that can be quoted. A chunk never crosses a section border.

import type { Passage } from "../reader.ts";

export interface Chunk {
  /** Paragraph ids in reading order ("P4", "P5" …), the ones a quote can be taken from. */
  passageIds: string[];
  section: string;
  /** Page of the first and the last paragraph (0 for files without pages). */
  page: number;
  pageTo: number;
  words: number;
  /** The paragraphs joined with a blank line. */
  text: string;
}

export interface ChunkOptions {
  /** A chunk is closed before it would pass this many words (default 400). */
  maxWords?: number;
  /** A section's last chunk shorter than this joins the one before it when they fit together (default 150). */
  minWords?: number;
}

const wordCount = (text: string) => (text.match(/\S+/g) ?? []).length;

/** "P7" → 7, or NaN when the id is not a paragraph id. */
export const paraOf = (passageId: string) => Number(/^P(\d+)$/.exec(passageId)?.[1] ?? Number.NaN);

function make(group: Passage[]): Chunk {
  return {
    passageIds: group.map((p) => p.id),
    section: group[0]!.section,
    page: group[0]!.page,
    pageTo: group.at(-1)!.page,
    words: group.reduce((n, p) => n + wordCount(p.text), 0),
    text: group.map((p) => p.text).join("\n\n"),
  };
}

/** Cuts the paragraphs of one file (in reading order) into chunks. A paragraph is never split. */
export function chunkPassages(passages: Passage[], opts: ChunkOptions = {}): Chunk[] {
  const max = opts.maxWords ?? 400;
  const min = Math.min(opts.minWords ?? 150, max);
  const groups: Passage[][] = [];
  let current: Passage[] = [];
  let size = 0;
  for (const p of passages) {
    const w = wordCount(p.text);
    // A new section always starts a new chunk; so does a paragraph that would push the chunk over the limit.
    if (current.length && (current[0]!.section !== p.section || size + w > max)) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(p);
    size += w;
  }
  if (current.length) groups.push(current);
  // A short tail of a section is joined to the chunk before it when they are the same section and fit.
  const merged: Passage[][] = [];
  for (const g of groups) {
    const prev = merged.at(-1);
    const words = (x: Passage[]) => x.reduce((n, p) => n + wordCount(p.text), 0);
    if (prev && prev[0]!.section === g[0]!.section && words(g) < min && words(prev) + words(g) <= max) prev.push(...g);
    else merged.push(g);
  }
  return merged.map(make);
}

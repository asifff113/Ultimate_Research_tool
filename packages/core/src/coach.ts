// The specificity coach: finds statements that compare without saying by how much, and looks the answer up
// in the researcher's own tables. It either proposes the missing value as a {{table.row.col}} reference
// (never a typed number) or turns the gap into a question only the researcher can answer. No model involved.

import type { Project } from "./project.ts";
import type { Cell, Table } from "./tables.ts";
import { cellsOf } from "./tables.ts";
import { CITE_RE, REF_RE } from "./refs.ts";

export interface Suggestion {
  /** The comparing word that gave the statement away. */
  cue: string;
  /** Text to add before the sentence's closing punctuation, made only of {{references}} and short labels. */
  attach?: string;
  /** Table cells the suggestion rests on. */
  refs: string[];
  /** What the researcher has to confirm or supply. */
  question: string;
}

const COMPARES =
  /\b(?:(?:out|under)perform(?:s|ed|ing)?|improv(?:es|ed|ements?)|reduc(?:es|ed|tions?)|increas(?:es|ed)|decreas(?:es|ed)|boost(?:s|ed)|rais(?:es|ed)|lower(?:s|ed)|surpass(?:es|ed)|exceed(?:s|ed)|higher|lower|better|worse|faster|slower|greater|smaller|larger|fewer|superior|inferior|highest|lowest|best|worst|(?:more|less) [a-z-]+ than|significant(?:ly)?)\b/i;

/** Aims, possibilities and questions are not results, so they need no number. */
const NOT_A_FINDING =
  /\?\s*$|\b(?:aims? to|seeks? to|intend\w* to|in order to|designed to|hop\w+ to|whether|may|might|could|would|should|will|can|if)\b|\b(?:future|further) (?:work|research|stud\w+)|\blower bound|\bhigher education|\bbest practice|\bbetter understand/i;

const NOT_COMPARING = /\bnot (?:statistically )?significant\b|\bno significant\b/i;

/** Digits inside names such as "Recall@20", "BM25" or "F1" do not quantify anything. */
const withoutNames = (s: string) => s.replace(CITE_RE, " ").replace(/\b[\p{L}]+(?:[@_-]?\d+)+[\p{L}\d]*\b/gu, " ");

export function isQuantified(sentence: string): boolean {
  if (/\{\{[^{}]+\}\}/.test(sentence)) return true;
  return /\d/.test(withoutNames(sentence).replace(/\b(?:19|20)\d{2}\b/g, " ").replace(/\b(?:Table|Figure|Fig\.|Section|Study|Experiment) \d+/gi, " "));
}

/** The comparing word of a statement that makes a comparison and gives no number, or null. */
export function unquantifiedComparison(sentence: string, previous = ""): string | null {
  const m = COMPARES.exec(sentence);
  if (!m || isQuantified(sentence) || NOT_A_FINDING.test(sentence) || NOT_COMPARING.test(sentence)) return null;
  // "Recall rose from 61.2 to 71.4. This improvement is significant." — the number is next door.
  if (/^(?:This|These|That|Those|Such|The (?:difference|improvement|gain|increase|decrease|reduction|effect|gap))\b/.test(sentence.trim()) && previous && isQuantified(previous)) return null;
  return m[0];
}

// ---------- matching a sentence to the tables ----------

const STOP = new Set(["the", "and", "for", "with", "over", "than", "per", "via", "vs", "versus", "of", "on", "in", "to", "at", "by", "or", "our", "ours", "proposed", "mostly", "fully", "full", "system", "method", "model", "variant", "approach", "total", "mean", "avg", "average", "score", "value", "rate", "number", "ms", "sec", "pct", "percent"]);
/** Rows such as "No reranker" or "w/o augmentation": only a sentence about leaving something out means them. */
const NEGATED_LABEL = /^\s*(?:no|without|w\/o|minus)\b/i;
const NEGATION = /\b(?:no|without|w\/o|minus|remov\w+|drop\w*|omit\w*|disabl\w+|exclud\w+|ablat\w+)\b/i;
const tokens = (s: string) => (s.toLowerCase().replace(/\([^)]*\)/g, " ").match(/[a-z0-9]+/g) ?? []).map((w) => (w.length > 4 ? w.replace(/(?:s|es)$/, "") : w));
const keyTokens = (label: string) => {
  const all = tokens(label.replace(NEGATED_LABEL, " ")).filter((w) => !/^\d+$/.test(w));
  const strong = all.filter((w) => !STOP.has(w) && w.length > 1);
  // A label made only of weak words ("Ours", "Full system") has to be named in full.
  return strong.length ? { words: strong, needed: 0.5 } : { words: all, needed: 1 };
};

interface Hit<T> {
  item: T;
  /** Position of the first matching word in the sentence. */
  at: number;
  strength: number;
}

/** Which labels the sentence names. Each word of the sentence counts for one label only, the best fit first. */
function mentioned<T>(sentence: string, items: T[], label: (x: T) => string): Hit<T>[] {
  const words = tokens(sentence);
  const taken = new Set<number>();
  const negated = NEGATION.test(sentence);
  const scored = items
    .filter((item) => negated || !NEGATED_LABEL.test(label(item)))
    .map((item) => {
      const key = keyTokens(label(item));
      const want = [...new Set(key.words)];
      const found = want.filter((w) => words.includes(w));
      const bonus = negated && NEGATED_LABEL.test(label(item)) ? 1 : 0;
      return { item, found, share: want.length ? found.length / want.length : 0, needed: key.needed, bonus };
    })
    .filter((x) => x.found.length > 0 && x.share >= x.needed)
    .sort((a, b) => b.bonus - a.bonus || b.share - a.share || b.found.length - a.found.length);
  const hits: Hit<T>[] = [];
  for (const s of scored) {
    const positions = s.found.map((w) => words.findIndex((x, i) => x === w && !taken.has(i))).filter((i) => i >= 0);
    if (!positions.length) continue;
    for (const i of positions) taken.add(i);
    hits.push({ item: s.item, at: Math.min(...positions), strength: s.share + s.found.length + s.bonus });
  }
  return hits.sort((a, b) => a.at - b.at);
}

/** Words that point at a column without naming it. */
const COLUMN_HINTS: [RegExp, RegExp][] = [
  [/\b(?:faster|slower|speed)\b/i, /latency|time|second|\bms\b|speed|throughput|duration/i],
  [/\b(?:cheaper|costlier|expensive)\b/i, /cost|price/i],
  [/\b(?:smaller|larger)\b/i, /size|parameter|memory/i],
];

const ROW_OURS = /\b(?:ours|proposed)\b/i;
const ROW_BASELINE = /\b(?:baseline|control|placebo|standard|reference|on-?site|usual care|full (?:system|model))\b/i;
const COMPARATOR = /\b(?:than|over|against|versus|vs\.?|relative to|compared (?:with|to)|in comparison (?:with|to))\b/i;
/** Words whose direction does not depend on whether a larger value is good. */
const UP = /^(?:higher|greater|larger|more\b.*|increas\w+|rais\w+|exceed\w+)$/i;
const DOWN = /^(?:lower\w*|smaller|fewer|less\b.*|decreas\w+|reduc\w+)$/i;

const ref = (c: Cell) => `{{${c.ref}}}`;

function describeTables(tables: Table[]): string {
  const cols = [...new Set(tables.flatMap((t) => t.columns))].filter(Boolean);
  return cols.length ? ` Your tables measure: ${cols.slice(0, 12).join(", ")}.` : "";
}

/** Proposes the value that would make an unquantified comparison specific, or asks for it. */
export function suggestFor(p: Project, sentence: string, cue: string): Suggestion {
  const none = (question: string, refs: string[] = []): Suggestion => ({ cue, refs, question });
  const tables = p.tables;
  if (!tables.length) return none(`By how much, and compared with what? Add the number, or the results table it comes from.`);

  const plain = sentence.replace(CITE_RE, " ").replace(REF_RE, " ");
  const significance = /^significant/i.test(cue) || /\bsignificant/i.test(plain);

  // Score every table by what the sentence names in it.
  const matches = tables.map((t) => {
    const cells = cellsOf(t);
    const rows = [...new Set(cells.map((c) => c.row))];
    let cols = mentioned(plain, t.columns.filter(Boolean), (c) => c);
    if (!cols.length) {
      for (const [word, column] of COLUMN_HINTS) {
        if (!word.test(plain)) continue;
        cols = t.columns.filter((c) => column.test(c)).map((item) => ({ item, at: 0, strength: 0.5 }));
      }
    }
    let named = mentioned(plain, rows, (r) => r);
    if (/\b(?:our|ours|we|proposed)\b/i.test(plain)) {
      const mine = rows.filter((r) => ROW_OURS.test(r) && !named.some((h) => h.item === r));
      if (mine.length === 1 && !named.some((h) => ROW_OURS.test(h.item))) named = [{ item: mine[0]!, at: tokens(plain).findIndex((w) => w === "our" || w === "we"), strength: 1 }, ...named].sort((a, b) => a.at - b.at);
    }
    if (/\b(?:our|ours|we|proposed)\b/i.test(plain)) {
      const mine = t.columns.filter((c) => ROW_OURS.test(c) && !cols.some((h) => h.item === c));
      if (mine.length === 1) cols = [{ item: mine[0]!, at: 0, strength: 1 }, ...cols];
    }
    const score = cols.reduce((n, c) => n + c.strength, 0) * 1.5 + named.reduce((n, r) => n + r.strength, 0);
    return { t, cells, rows, cols, named, score };
  });
  const best = [...matches].sort((a, b) => b.score - a.score)[0]!;
  const cellAt = (row: string, col: string) => best.cells.find((c) => c.row === row && c.col === col);

  if (significance) {
    for (const m of [...matches].sort((a, b) => b.score - a.score)) {
      const pCol = m.t.columns.find((c) => /^p\b|p[- _]?value/i.test(c.trim()));
      if (!pCol || !m.named.length) continue;
      const cell = m.cells.find((c) => c.row === m.named[0]!.item && c.col === pCol);
      if (cell) return { cue, refs: [cell.ref], attach: ` (p = ${ref(cell)})`, question: `Is ${ref(cell)} from the row "${cell.row}" the test behind this statement?` };
    }
    if (/^significant/i.test(cue) && !/(?:improv|outperform|reduc|increas|decreas|higher|lower|better|worse|faster|slower)/i.test(plain))
      return none("Which test shows this, and what are the statistic and p-value? If no test was run, say how large the difference is instead of calling it significant.");
  }

  // Tables laid out the other way round: one row (a dataset, a language) and the methods as columns.
  const across = acrossColumns(best, plain, cue);
  if (across) return across;
  if (!best.score || !best.cols.length) return none(`Which measure, by how much, and compared with what?${describeTables(tables)}`);
  const col = [...best.cols].sort((a, b) => b.strength - a.strength)[0]!.item;
  const numeric = best.rows.map((r) => cellAt(r, col)).filter((c): c is Cell => !!c && c.value !== null);
  if (!numeric.length) return none(`The column "${col}" of table "${best.t.name}" has no numbers to quote. By how much, and compared with what?`);

  const named = best.named.map((h) => ({ ...h, cell: cellAt(h.item, col) })).filter((h) => h.cell && h.cell.value !== null);
  // In "A is higher than B" the comparator is whatever follows the comparing phrase.
  const words = tokens(plain);
  const split = COMPARATOR.exec(plain);
  const splitAt = split ? tokens(plain.slice(0, split.index)).length : words.length;
  named.sort((a, b) => Number(a.at >= splitAt) - Number(b.at >= splitAt) || a.at - b.at);

  if (/^(?:highest|lowest|best|worst)$/i.test(cue)) {
    const sorted = [...numeric].sort((a, b) => a.value! - b.value!);
    const low = sorted[0]!;
    const high = sorted.at(-1)!;
    if (/best|worst/i.test(cue)) {
      const subject = named[0]?.cell;
      if (!subject) return none(`Which one is ${cue.toLowerCase()} on "${col}"? It ranges from ${ref(low)} (${low.row}) to ${ref(high)} (${high.row}).`, [low.ref, high.ref]);
      if (subject.ref !== low.ref && subject.ref !== high.ref)
        return none(`Your table does not show "${subject.row}" at either end of "${col}": the extremes are ${low.row} (${ref(low)}) and ${high.row} (${ref(high)}). Check this statement.`, [subject.ref, low.ref, high.ref]);
      return { cue, refs: [subject.ref], attach: ` (${ref(subject)})`, question: `Add the value of "${col}" for "${subject.row}"?` };
    }
    const extreme = /lowest/i.test(cue) ? low : high;
    if (named.length && !named.some((h) => h.cell!.value === extreme.value))
      return none(`Your table shows "${extreme.row}", not "${named[0]!.item}", with the ${cue.toLowerCase()} "${col}" (${ref(extreme)} against ${ref(named[0]!.cell!)}). Check this statement.`, [extreme.ref, named[0]!.cell!.ref]);
    return { cue, refs: [extreme.ref], attach: ` (${ref(extreme)})`, question: `Add the value of "${col}" for "${extreme.row}", the ${cue.toLowerCase()} in your table?` };
  }

  let subject = named[0]?.cell;
  let other = named[1]?.cell;
  if (subject && !other) {
    const rest = numeric.filter((c) => c.ref !== subject!.ref);
    const baselines = rest.filter((c) => ROW_BASELINE.test(c.row));
    other = rest.length === 1 ? rest[0] : baselines.length === 1 ? baselines[0] : undefined;
    // "Lower than hybrid": the only row named is the comparator.
    if (split && named[0]!.at >= splitAt) {
      const mine = numeric.filter((c) => ROW_OURS.test(c.row) && c.ref !== subject!.ref);
      if (mine.length === 1) [subject, other] = [mine[0], subject];
      else return none(`What is being compared with "${subject.row}" on "${col}"? Its value is ${ref(subject)}.`, [subject.ref]);
    }
    if (!other)
      return none(`Compared with what? "${col}" is ${ref(subject!)} for "${subject!.row}"; the other rows are ${rest.map((c) => `${c.row} (${ref(c)})`).slice(0, 6).join(", ")}.`, [subject!.ref]);
  }
  if (!subject || !other) return none(`Which two rows are compared on "${col}"? Rows: ${numeric.map((c) => `${c.row} (${ref(c)})`).slice(0, 8).join(", ")}.`, numeric.slice(0, 8).map((c) => c.ref));

  const wrong = (UP.test(cue) && subject.value! < other.value!) || (DOWN.test(cue) && subject.value! > other.value!);
  if (wrong)
    return none(`Your table shows the opposite of "${cue}": "${col}" is ${ref(subject)} for "${subject.row}" and ${ref(other)} for "${other.row}". Check which way round this should be.`, [subject.ref, other.ref]);
  return {
    cue,
    refs: [subject.ref, other.ref],
    attach: ` (${ref(subject)} vs. ${ref(other)})`,
    question: `Add "${col}" for "${subject.row}" against "${other.row}"? They differ by {{abs(${subject.ref} - ${other.ref})}}.`,
  };
}

function acrossColumns(m: { cells: Cell[]; t: Table; named: Hit<string>[]; cols: Hit<string>[] }, sentence: string, cue: string): Suggestion | null {
  const numeric = m.t.columns.filter((col) => m.cells.some((c) => c.col === col && c.value !== null));
  const mine = m.cols.find((h) => ROW_OURS.test(h.item));
  // Only when the columns name the things being compared: two of them are named, or "ours" faces one other.
  if (m.named.length !== 1 || !(m.cols.length >= 2 || (mine && numeric.length === 2))) return null;
  const row = m.named[0]!.item;
  const first = mine?.item ?? m.cols[0]!.item;
  const second = m.cols.find((h) => h.item !== first)?.item ?? numeric.find((col) => col !== first);
  const a = m.cells.find((c) => c.row === row && c.col === first && c.value !== null);
  const b = m.cells.find((c) => c.row === row && c.col === second && c.value !== null);
  if (!a || !b) return null;
  const refs = [a.ref, b.ref];
  if ((UP.test(cue) && a.value! < b.value!) || (DOWN.test(cue) && a.value! > b.value!))
    return { cue, refs, question: `Your table shows the opposite of "${cue}" for "${row}": ${ref(a)} (${a.col}) and ${ref(b)} (${b.col}). Check which way round this should be.` };
  return { cue, refs, attach: ` (${ref(a)} vs. ${ref(b)})`, question: `Add "${a.col}" against "${b.col}" for "${row}"? They differ by {{abs(${a.ref} - ${b.ref})}}.` };
}

/** Puts a suggestion's text before the sentence's closing punctuation. */
export function attachToSentence(sentence: string, addition: string): string {
  const end = /[.!?:;]+["')\]]*$/.exec(sentence);
  return end ? `${sentence.slice(0, end.index)}${addition}${end[0]}` : `${sentence}${addition}`;
}

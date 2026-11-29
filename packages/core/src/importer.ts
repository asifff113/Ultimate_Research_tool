// Paste-to-project: turn one pasted blob (notes, results, tables, references) into a paper project.
//
// Deterministic first: BibTeX entries, Markdown tables, and tab- or comma-separated tables (e.g. pasted
// from Excel) are recognised exactly. A model then pulls results described in sentences into tables and
// turns a plain reference list into BibTeX — and every extracted value or title must appear verbatim in
// the paste, or it is dropped. So every number in the final paper still traces back to what was pasted.

import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { type ChatModel, structured } from "./llm.ts";
import { parseBib, lastName } from "./bib.ts";
import { parseCsv, slug } from "./tables.ts";
import { STATISTIC_RE, labelForStatistic, statisticName } from "./refs.ts";
import { paths, type ModelConfig } from "./project.ts";

export interface PastedTable {
  name: string;
  caption?: string;
  rows: string[][];
  source: "markdown" | "tsv" | "csv" | "extracted";
}

export interface SplitResult {
  title?: string;
  bibtex: string[];
  tables: PastedTable[];
  references: string;
  rest: string;
}

const isNumericCell = (s: string) => /^[<>≈~±+\-−]?\s*\d[\d,]*(\.\d+)?\s*(%|±.*)?$/.test(s.trim());

function bibtexBlocks(text: string): { blocks: string[]; rest: string } {
  const blocks: string[] = [];
  let rest = "";
  let i = 0;
  const re = /@(article|inproceedings|incollection|book|misc|phdthesis|mastersthesis|techreport|conference|inbook|online|unpublished)\s*\{/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 0;
    let j = m.index + m[0].length - 1;
    for (; j < text.length; j++) {
      if (text[j] === "{") depth++;
      else if (text[j] === "}" && --depth === 0) break;
    }
    if (depth !== 0) break;
    rest += text.slice(i, m.index);
    blocks.push(text.slice(m.index, j + 1));
    i = j + 1;
    re.lastIndex = i;
  }
  return { blocks, rest: rest + text.slice(i) };
}

function captionFrom(line: string | undefined): string | undefined {
  if (!line) return undefined;
  const t = line.trim().replace(/^#+\s*/, "").replace(/^\*\*(.+)\*\*$/, "$1");
  if (/^table\s*\d*\s*[:.\-–]/i.test(t)) return t.replace(/^table\s*\d*\s*[:.\-–]\s*/i, "").trim() || t;
  if (t.length > 0 && t.length < 100 && /:$/.test(t)) return t.replace(/:$/, "").trim();
  return undefined;
}

/** Splits a paste into its parts without any model. */
export function splitPaste(input: string): SplitResult {
  const { blocks: bibtex, rest: noBib } = bibtexBlocks(input.replace(/\r\n?/g, "\n"));
  const lines = noBib.split("\n");
  const keep: boolean[] = lines.map(() => true);
  const tables: PastedTable[] = [];
  const names = new Set<string>();
  const nameFor = (caption: string | undefined) => {
    let base = slug((caption ?? "").split(/\s+/).slice(0, 4).join(" ")) || `table${tables.length + 1}`;
    if (/^\d/.test(base)) base = `t${base}`;
    let n = base;
    for (let k = 2; names.has(n); k++) n = `${base}_${k}`;
    names.add(n);
    return n;
  };
  const prevNonEmpty = (i: number) => {
    for (let k = i - 1; k >= 0 && k >= i - 2; k--) if (lines[k]!.trim()) return k;
    return -1;
  };
  const addTable = (start: number, end: number, rows: string[][], source: PastedTable["source"]) => {
    const capIdx = prevNonEmpty(start);
    const caption = capIdx >= 0 ? captionFrom(lines[capIdx]) : undefined;
    if (caption && capIdx >= 0) keep[capIdx] = false;
    for (let k = start; k < end; k++) keep[k] = false;
    tables.push({ name: nameFor(caption), caption, rows, source });
  };

  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    // Markdown table: | a | b |  followed by |---|---|
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? "")) {
      let j = i;
      while (j < lines.length && /^\s*\|/.test(lines[j]!)) j++;
      const rows = lines
        .slice(i, j)
        .filter((l) => !/^\s*\|?\s*:?-{3,}/.test(l))
        .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim().replace(/^\*\*(.*)\*\*$/, "$1")));
      if (rows.length >= 2) addTable(i, j, rows, "markdown");
      i = j;
      continue;
    }
    // Tab-separated (copied from a spreadsheet)
    const tabs = (line.match(/\t/g) ?? []).length;
    if (tabs >= 1) {
      let j = i;
      while (j < lines.length && (lines[j]!.match(/\t/g) ?? []).length === tabs) j++;
      if (j - i >= 2) {
        addTable(i, j, lines.slice(i, j).map((l) => l.split("\t").map((c) => c.trim())), "tsv");
        i = j;
        continue;
      }
    }
    // Comma-separated: header + at least two rows, same width, short cells, some numbers
    if (line.includes(",")) {
      const width = parseCsv(line)[0]?.length ?? 0;
      let j = i;
      while (j < lines.length && lines[j]!.includes(",") && (parseCsv(lines[j]!)[0]?.length ?? 0) === width) j++;
      if (width >= 2 && j - i >= 3) {
        const rows = lines.slice(i, j).map((l) => parseCsv(l)[0] ?? []);
        const cells = rows.slice(1).flatMap((r) => r.slice(1));
        const short = rows.flat().every((c) => c.length <= 40);
        if (short && cells.some(isNumericCell)) {
          addTable(i, j, rows, "csv");
          i = j;
          continue;
        }
      }
    }
    i++;
  }

  let rest = lines.filter((_, k) => keep[k]).join("\n");
  // Reference list: everything after a "References" heading, up to the next heading.
  let references = "";
  const refHead = /^\s*#{0,6}\s*\**(references|bibliography|works cited|literature cited)\**\s*:?\s*$/im.exec(rest);
  if (refHead) {
    const after = rest.slice(refHead.index + refHead[0].length);
    const next = /^\s*#{1,6}\s+\S/m.exec(after);
    references = (next ? after.slice(0, next.index) : after).trim();
    rest = rest.slice(0, refHead.index) + (next ? after.slice(next.index) : "");
  }
  // Title: a leading "# Heading" or "Title: ..." line.
  let title: string | undefined;
  const t = /^\s*(?:#\s+(.+)|title\s*:\s*(.+))\s*$/im.exec(rest);
  if (t && rest.slice(0, t.index).trim() === "") {
    title = (t[1] ?? t[2])!.trim();
    rest = rest.slice(t.index + t[0].length);
  }
  return { title, bibtex, tables, references, rest: rest.replace(/\n{3,}/g, "\n\n").trim() };
}

// ---------- model-assisted extraction, verified against the paste ----------

const norm = (s: string) => s.replace(/−/g, "-").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\s+/g, " ").toLowerCase();

const ExtractedTables = z.object({
  tables: z.array(
    z.object({
      name: z.string(),
      caption: z.string(),
      rowHeader: z.string(),
      columns: z.array(z.string()),
      rows: z.array(z.object({ label: z.string(), values: z.array(z.string()) })),
    }),
  ),
});

// Details of how a study was done are not results: they stay in the notes, where the writer reads them.
const RANGE = /^\d+(?:\.\d+)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?$/i;
const RANGE_IS_RESULT = /\b(?:ci|confidence|credible|interval|iqr|quartile)\b/i;
const DESIGN_TABLE = /\b(?:demograph\w*|parameters?|settings?|study design|design details|scales?|instruments?|sample (?:size|characteristics|description)|study (?:details|characteristics|information|overview|setup|sample))\b/i;

export interface Statistic {
  /** p, d, r, F, β, OR … */
  symbol: string;
  /** "=", "<" … */
  op: string;
  value: string;
  /** The words of the sentence it belongs to. */
  statement: string;
}

/** Statistics written as "d = 0.48" or "p < .001", read without any model. */
export function reportedStatistics(text: string): Statistic[] {
  const out: Statistic[] = [];
  for (const sentence of text.split(/\n+|(?<=[.!?])\s+(?=\S)/)) {
    const found = [...sentence.matchAll(STATISTIC_RE)].filter((m) => !m[3]!.startsWith("{{"));
    if (!found.length) continue;
    const words = sentence.slice(0, found[0]!.index).replace(/[([{,;:\s-]+$/, "").split(/[;:]\s+/).at(-1)!.trim().split(/\s+/);
    const statement = words.slice(-12).join(" ") || sentence.slice(0, 60);
    for (const m of found) out.push({ symbol: statisticName(m[1]!), op: m[2]!, value: m[3]!, statement });
  }
  return out;
}

const asWritten = (s: Statistic) => (s.op === "=" ? s.value : `${s.op} ${s.value}`);
const numberIn = (v: string) => /[-−]?(?:\d+(?:\.\d+)?|\.\d+)/.exec(v)?.[0] ?? "";

/** Pulls results stated in sentences into tables. Values that do not appear in the text are dropped. */
export async function extractResultTables(
  text: string,
  model: ChatModel,
  taken: Set<string> = new Set(),
  exact: PastedTable[] = [],
): Promise<{ tables: PastedTable[]; dropped: number; design: number; mislabelled: number }> {
  if (!/\d/.test(text)) return { tables: [], dropped: 0, design: 0, mislabelled: 0 };
  const raw = await structured(model, ExtractedTables, {
    system: "You turn quantitative results stated in a researcher's text into tables. You copy numbers exactly and never compute, round, or invent them.",
    user: `Text:
"""
${text}
"""

Collect every quantitative result in the text (measured values, scores, counts, percentages, statistics, effect sizes, p-values) into tables.
- Group related results into one table: rows are conditions, methods, or groups; columns are measures.
- Copy each number exactly as written in the text, including signs and decimals. Never calculate, round, or convert.
- Keep a comparison sign that belongs to the value: "p < .001" becomes "< .001", not ".001".
- Results only. Leave out how the study was done: the overall sample size, number of sites, scale ranges such as "1-5", durations, dates and settings. Those stay in the text.
- Use an empty string where a value is not stated.
- name: a short lowercase name for the table, e.g. "main_results". caption: one sentence describing it.
- If the text states no quantitative results, return {"tables": []}.`,
  });
  const source = norm(text);
  let dropped = 0;
  let design = 0;
  let mislabelled = 0;
  const statistics = reportedStatistics(text);
  const covered = new Set<Statistic>();
  // How often a number occurs in the text: one that only ever appears as "d = …" is that statistic.
  const occurrences = (n: string) => [...text.matchAll(new RegExp(`(?<![\\d.])${n.replace(/\./g, "\\.")}(?!\\.?\\d)`, "g"))].length;
  /** The value as it may be kept, or "" when the model put a statistic under another one's name. */
  const verified = (v: string, label: string) => {
    const n = numberIn(v);
    const same = statistics.filter((s) => s.value === n);
    if (!same.length || same.length < occurrences(n)) return v;
    const match = same.find((s) => labelForStatistic(s.symbol, label) === "yes") ?? same.find((s) => labelForStatistic(s.symbol, label) === "neutral");
    if (!match) {
      mislabelled++;
      return "";
    }
    for (const s of same) if (s.symbol === match.symbol) covered.add(s);
    // "p < .001" copied as ".001" would change what it says.
    return match.op !== "=" && !/[<>≤≥]/.test(v) ? asWritten(match) : v;
  };
  const tables: PastedTable[] = [];
  for (const t of raw.tables) {
    const rows = t.rows
      .map((r) => [
        r.label,
        ...t.columns.map((column, ci) => {
          const v = (r.values[ci] ?? "").trim();
          if (!v) return "";
          if (!source.includes(norm(v).replace(/\s*%$/, ""))) {
            dropped++;
            return "";
          }
          if (RANGE.test(v) && !RANGE_IS_RESULT.test(`${column} ${r.label} ${t.caption}`)) {
            design++;
            return "";
          }
          return verified(v, `${column} | ${r.label}`);
        }),
      ])
      .filter((r) => r.slice(1).some(Boolean));
    if (rows.length === 0) continue;
    // A table of nothing but whole numbers that describes the study (sample, sites, scales) is not a result.
    const values = rows.flatMap((r) => r.slice(1).filter(Boolean));
    if (DESIGN_TABLE.test(`${t.name.replace(/_/g, " ")} ${t.caption} ${t.columns.join(" ")}`) && values.every((v) => /^\d[\d,]*$/.test(v))) {
      design += values.length;
      continue;
    }
    // Columns left without any value are removed.
    const used = t.columns.map((_, ci) => rows.some((r) => r[ci + 1]));
    const columns = t.columns.filter((_, ci) => used[ci]);
    const kept = rows.map((r) => [r[0]!, ...r.slice(1).filter((_, ci) => used[ci])]);
    let name = slug(t.name) || `results${tables.length + 1}`;
    if (/^\d/.test(name)) name = `t${name}`;
    for (let k = 2; taken.has(name); k++) name = `${slug(t.name) || "results"}_${k}`;
    taken.add(name);
    tables.push({ name, caption: t.caption, rows: [[t.rowHeader || "Condition", ...columns], ...kept], source: "extracted" });
  }
  // Statistics the model missed or mislabelled get their own table, under their own names.
  const inExact = (s: Statistic) => exact.some((t) => t.rows.slice(1).some((r) => r.some((v, ci) => ci > 0 && numberIn(v) === s.value && labelForStatistic(s.symbol, `${t.rows[0]![ci]} | ${r[0]}`) === "yes")));
  const missing = statistics.filter((s) => !covered.has(s) && !inExact(s));
  if (missing.length) {
    const symbols = [...new Set(missing.map((s) => s.symbol))];
    const rows: string[][] = [];
    for (const s of missing) {
      const at = symbols.indexOf(s.symbol) + 1;
      let row = rows.find((r) => r[0] === s.statement && !r[at]);
      if (!row) rows.push((row = [s.statement, ...symbols.map(() => "")]));
      row[at] = asWritten(s);
    }
    let name = "reported_statistics";
    for (let k = 2; taken.has(name); k++) name = `reported_statistics_${k}`;
    taken.add(name);
    tables.push({ name, caption: "Statistics as written in the notes", rows: [["Statement", ...symbols], ...rows], source: "extracted" });
  }
  return { tables, dropped, design, mislabelled };
}

const ExtractedRefs = z.object({
  references: z.array(z.object({ authors: z.array(z.string()), title: z.string(), year: z.string(), venue: z.string(), doi: z.string() })),
});

const bibEscape = (s: string) => s.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();

/** Turns a plain reference list into BibTeX. Entries whose title is not in the list are dropped. */
export async function referencesToBibtex(list: string, model: ChatModel, existingKeys: Set<string> = new Set()): Promise<{ bibtex: string[]; dropped: number }> {
  if (!list.trim()) return { bibtex: [], dropped: 0 };
  const ask = (text: string) =>
    structured(model, ExtractedRefs, {
      system: "You convert reference lists into structured fields. You copy text exactly and never add references.",
      user: `Reference list:
"""
${text}
"""

Return one entry per reference in the list, in order. Copy fields exactly; use "" for anything not present. authors: each author's name as written. Do not add references that are not in the list.`,
    });
  const raw = await ask(list);
  const squash = (s: string) => norm(s).replace(/[^a-z0-9]+/g, "");
  const titleKey = (t: string) => squash(t).slice(0, 40);
  // Small models sometimes skip entries: give every line of the list that produced nothing its own request.
  const entries = list.split(/\n\s*\n|\n(?=\s*(?:\[\d+\]|\d+\.)\s)|\n/).map((e) => e.trim()).filter((e) => e.length > 30 && /\d{4}/.test(e));
  for (const entry of entries) {
    if (raw.references.some((r) => squash(r.title).length >= 8 && squash(entry).includes(titleKey(r.title)))) continue;
    try {
      raw.references.push(...(await ask(entry)).references.slice(0, 1));
    } catch {
      /* leave it out; it is counted as dropped below if nothing matched */
    }
  }
  const source = squash(list);
  const out: string[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const r of raw.references) {
    if (seen.has(titleKey(r.title))) continue;
    seen.add(titleKey(r.title));
    const key0 = norm(r.title).replace(/[^a-z0-9]+/g, "");
    if (key0.length < 8 || !source.includes(key0.slice(0, 40))) {
      dropped++;
      continue;
    }
    const first = slug(lastName(r.authors[0] ?? "anon")).replace(/_/g, "") || "anon";
    const word = slug(r.title.split(/\s+/).find((w) => w.length > 3) ?? "ref").replace(/_/g, "");
    let key = `${first}${r.year.match(/\d{4}/)?.[0] ?? ""}${word}`;
    for (let k = 2; existingKeys.has(key); k++) key = `${first}${r.year}${word}${k}`;
    existingKeys.add(key);
    const fields = [
      r.authors.length ? `  author = {${r.authors.map(bibEscape).join(" and ")}}` : "",
      `  title = {${bibEscape(r.title)}}`,
      r.year ? `  year = {${bibEscape(r.year)}}` : "",
      r.venue ? `  journal = {${bibEscape(r.venue)}}` : "",
      r.doi ? `  doi = {${bibEscape(r.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, ""))}}` : "",
    ].filter(Boolean);
    out.push(`@article{${key},\n${fields.join(",\n")}\n}`);
  }
  return { bibtex: out, dropped };
}

// ---------- writing the project ----------

const csvCell = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
export const toCsv = (rows: string[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export interface ImportOptions {
  title?: string;
  genre?: string;
  field?: string;
  authors?: string[];
  venue?: string;
  model: Partial<ModelConfig> & { provider: string; name: string };
}

export interface ImportReport {
  dir: string;
  title: string;
  tables: { name: string; rows: number; source: string }[];
  references: number;
  notesChars: number;
  messages: string[];
}

/** Creates a project folder from a paste. `model` is optional: without it only exact parsing is used. */
export async function importPaste(dir: string, paste: string, opts: ImportOptions, model?: ChatModel, say: (s: string) => void = () => {}): Promise<ImportReport> {
  if (existsSync(paths(dir).config)) throw new Error(`${dir} already contains a project.`);
  const messages: string[] = [];
  const split = splitPaste(paste);
  const tables = [...split.tables];
  const bibtex = [...split.bibtex];
  const keys = new Set(parseBib(bibtex.join("\n")).map((b) => b.key));

  if (model) {
    say("Reading results written in your text");
    const ex = await extractResultTables(split.rest, model, new Set(tables.map((t) => t.name)), split.tables);
    tables.push(...ex.tables);
    if (ex.dropped) messages.push(`${ex.dropped} extracted value(s) were dropped because they do not appear in your text.`);
    if (ex.mislabelled) messages.push(`${ex.mislabelled} value(s) the model filed under the wrong statistic were corrected from your text.`);
    if (ex.design) messages.push(`${ex.design} study-design value(s) (sample description, scale ranges) stay in your notes and are not treated as results.`);
    if (split.references) {
      say("Reading your reference list");
      const refs = await referencesToBibtex(split.references, model, keys);
      bibtex.push(...refs.bibtex);
      if (refs.dropped) messages.push(`${refs.dropped} reference(s) could not be matched to your list and were left out.`);
    }
  }

  const p = paths(dir);
  mkdirSync(p.results, { recursive: true });
  mkdirSync(p.samples, { recursive: true });
  const title = opts.title?.trim() || split.title || "Untitled paper";
  const notes = [split.rest, !model && split.references ? `## References (as pasted)\n\n${split.references}` : ""].filter(Boolean).join("\n\n");
  const config = {
    title,
    authors: opts.authors ?? [],
    genre: opts.genre ?? "research-article",
    field: opts.field ?? "general",
    spelling: "US",
    ...(opts.venue ? { venue: opts.venue } : {}),
    model: opts.model,
    tables: Object.fromEntries(tables.filter((t) => t.caption).map((t) => [t.name, { caption: t.caption }])),
  };
  writeFileSync(p.config, `# Created from pasted text by Ultimate Research Tool\n${YAML.stringify(config)}`, "utf8");
  writeFileSync(p.notes, `${notes}\n`, "utf8");
  writeFileSync(p.bib, bibtex.join("\n\n") + (bibtex.length ? "\n" : ""), "utf8");
  for (const t of tables) writeFileSync(join(p.results, `${t.name}.csv`), toCsv(t.rows), "utf8");
  writeFileSync(join(dir, "pasted.md"), paste, "utf8"); // the original, for reference

  if (!tables.length) messages.push("No result tables were found; numbers will be taken from your notes.");
  if (!bibtex.length) messages.push("No references were found; statements that need a source will be marked [citation needed].");
  return {
    dir,
    title,
    tables: tables.map((t) => ({ name: t.name, rows: t.rows.length - 1, source: t.source })),
    references: bibtex.length,
    notesChars: notes.length,
    messages,
  };
}

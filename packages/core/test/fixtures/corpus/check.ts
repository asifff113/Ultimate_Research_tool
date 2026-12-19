// Checks the fictional test corpus in this folder.
// Run: node packages/core/test/fixtures/corpus/check.ts
// Prints "all good", or one line per problem and exits with status 1.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const problems: string[] = [];
const complain = (message: string): void => {
  problems.push(message);
};

const VENUE = "Fictional Journal of Test Studies";
const FICTION_LINE = "This paper is fictional, written for software tests.";
const SECTIONS = ["Abstract", "Introduction", "Methods", "Results", "Discussion", "Limitations"];
const HEADER_KEYS = ["title", "authors", "year", "venue", "doi", "design"];
const DESIGN_MIX: Record<string, number> = {
  "randomised trial": 3,
  "cohort study": 4,
  "cross-sectional study": 2,
  "qualitative study": 1,
  "systematic review": 1,
  simulation: 1,
};
const MIN_WORDS = 600;
const MAX_WORDS = 1200;

const NOT_FOUND = "not found";
const VALUE_COLUMNS = [
  "design",
  "population",
  "n",
  "intervention",
  "comparator",
  "outcome",
  "effect",
  "ci",
  "p",
  "follow_up",
  "funding",
];
const CSV_COLUMNS = ["paper", ...VALUE_COLUMNS.flatMap((c) => [c, `${c}_quote`])];

// When a cell says "not found", the paper body must not contain the kind of
// statement that would answer it. These are deliberately broad.
const ABSENT: Record<string, RegExp> = {
  n: /\bn\s*=\s*\d|\b\d[\d,]*\s+(?:[a-z-]+\s+){0,2}(?:participants|students|respondents|adults|adolescents|undergraduates|pupils|children|teenagers|people|learners|volunteers|individuals|women|men|nurses|interviewees|cases|records|schools)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand)\b[^.]{0,30}\b(?:participants|students|respondents|adults|adolescents|pupils|learners|volunteers|individuals|interviewees)\b/i,
  comparator: /control|comparison|comparator|compared|usual|versus|\bvs\b|standard (?:schedule|timing)/i,
  effect: /\b(?:d|OR|RR|HR|SMD|MD|r|b|beta|β)\s*=\s*-?\d|\bpoints?\b|pooled|difference|odds|slope/i,
  ci: /95\s*%|confidence interval|\bCI\b/i,
  p: /\bp\s*[<=>]|p-value|p value|significan/i,
  follow_up: /follow|\bweeks?\b|\bmonths?\b|\bwaves?\b|\bretest|\bsecond round\b/i,
  funding: /fund|grant|sponsor|supported by|financ|paid for/i,
};

const QUESTION_TYPES: Record<string, number> = { answerable: 20, combined: 5, unanswerable: 5 };
const UNANSWERABLE_ANSWER = "not in your library";

type Paper = { id: string; header: Record<string, unknown>; body: string; text: string };

// Minimal CSV reader: quoted fields, doubled quotes, newlines inside quotes.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

// Splits "---" header, then parses "key: value" lines. Values starting with a
// quote or a bracket are JSON; anything else is a plain string.
function parsePaper(id: string, text: string): Paper | undefined {
  const lines = text.split("\n");
  if (lines[0] !== "---") {
    complain(`${id}: no YAML header (first line must be ---)`);
    return undefined;
  }
  const end = lines.indexOf("---", 1);
  if (end < 0) {
    complain(`${id}: YAML header is not closed with ---`);
    return undefined;
  }
  const header: Record<string, unknown> = {};
  for (const line of lines.slice(1, end)) {
    if (line.trim() === "") continue;
    const m = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!m) {
      complain(`${id}: header line does not parse: ${line}`);
      continue;
    }
    const key = m[1] ?? "";
    const value = m[2] ?? "";
    try {
      header[key] = value.startsWith('"') || value.startsWith("[") ? JSON.parse(value) : value;
    } catch {
      complain(`${id}: header value for ${key} is not valid JSON-style text`);
    }
  }
  return { id, header, body: lines.slice(end + 1).join("\n"), text };
}

function checkPaper(paper: Paper): void {
  const { id, header, body } = paper;
  for (const key of HEADER_KEYS) {
    if (!(key in header)) complain(`${id}: header is missing "${key}"`);
  }
  const title = header["title"];
  if (typeof title !== "string" || title.trim() === "") complain(`${id}: title is empty`);
  const authors = header["authors"];
  if (!Array.isArray(authors) || authors.length === 0) {
    complain(`${id}: authors must be a non-empty list`);
  }
  if (!/^\d{4}$/.test(String(header["year"]))) complain(`${id}: year must be four digits`);
  if (header["venue"] !== VENUE) complain(`${id}: venue must be "${VENUE}"`);
  const number = id.slice("paper-".length);
  if (header["doi"] !== `10.0000/fictional.${number}`) {
    complain(`${id}: doi must be 10.0000/fictional.${number}`);
  }
  if (typeof header["design"] !== "string" || !(header["design"] in DESIGN_MIX)) {
    complain(`${id}: design must be one of ${Object.keys(DESIGN_MIX).join(", ")}`);
  }

  const firstLine = body.split("\n").find((l) => l.trim() !== "") ?? "";
  if (firstLine.trim() !== FICTION_LINE) complain(`${id}: first line of the body must be the fiction line`);

  let cursor = 0;
  const headings = body.split("\n").filter((l) => l.startsWith("## "));
  for (const section of SECTIONS) {
    const at = headings.findIndex((h, i) => i >= cursor && h.trim() === `## ${section}`);
    if (at < 0) {
      complain(`${id}: missing or out-of-order section "## ${section}"`);
    } else {
      cursor = at + 1;
    }
  }

  const words = body.split(/\s+/).filter((w) => w !== "").length;
  if (words < MIN_WORDS || words > MAX_WORDS) {
    complain(`${id}: body has ${words} words, expected ${MIN_WORDS} to ${MAX_WORDS}`);
  }
}

function checkMatrix(papers: Map<string, Paper>): void {
  const file = join(here, "gold-matrix.csv");
  if (!existsSync(file)) return complain("gold-matrix.csv is missing");
  const rows = parseCsv(readFileSync(file, "utf8"));
  const header = rows[0] ?? [];
  if (header.join(",") !== CSV_COLUMNS.join(",")) {
    complain(`gold-matrix.csv header must be: ${CSV_COLUMNS.join(",")}`);
    return;
  }
  const ids = new Set<string>();
  for (const cells of rows.slice(1)) {
    const rec = new Map<string, string>();
    header.forEach((h, i) => rec.set(h, cells[i] ?? ""));
    const id = rec.get("paper") ?? "";
    if (ids.has(id)) complain(`gold-matrix.csv: ${id} appears twice`);
    ids.add(id);
    const paper = papers.get(id);
    if (!paper) {
      complain(`gold-matrix.csv: no paper file for "${id}"`);
      continue;
    }
    for (const col of VALUE_COLUMNS) {
      const value = rec.get(col) ?? "";
      const quote = rec.get(`${col}_quote`) ?? "";
      if (value === "") complain(`${id} ${col}: value is empty`);
      if (value === NOT_FOUND) {
        if (quote !== NOT_FOUND) complain(`${id} ${col}: when the value is "not found", its quote must be too`);
        const absent = ABSENT[col];
        if (absent && absent.test(paper.body)) {
          complain(`${id} ${col} is "not found", but the paper body matches ${absent}`);
        }
        continue;
      }
      if (quote === "") {
        complain(`${id} ${col}: quote is empty`);
        continue;
      }
      if (!paper.text.includes(quote)) {
        complain(`${id} ${col}_quote is not verbatim in ${id}: "${quote}"`);
      }
      for (const num of value.match(/\d+(?:\.\d+)?/g) ?? []) {
        if (!quote.includes(num)) complain(`${id} ${col}: number ${num} from the value is not in its quote`);
      }
    }
  }
  for (const id of papers.keys()) {
    if (!ids.has(id)) complain(`gold-matrix.csv has no row for ${id}`);
  }
}

type Quote = { paper: string; quote: string };
type Question = {
  id: string;
  type: string;
  question: string;
  answer: string;
  papers: string[];
  quotes: Quote[];
};

function checkQuestions(papers: Map<string, Paper>): void {
  const file = join(here, "gold-questions.json");
  if (!existsSync(file)) return complain("gold-questions.json is missing");
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(raw)) return complain("gold-questions.json must be a JSON array");
  const questions = raw as Question[];

  const counts: Record<string, number> = {};
  const ids = new Set<string>();
  for (const q of questions) {
    if (!/^q\d{2}$/.test(q.id)) complain(`question id "${q.id}" must look like q01`);
    if (ids.has(q.id)) complain(`question id ${q.id} appears twice`);
    ids.add(q.id);
    if (typeof q.question !== "string" || q.question.trim() === "") complain(`${q.id}: question is empty`);
    if (typeof q.answer !== "string" || q.answer.trim() === "") complain(`${q.id}: answer is empty`);
    counts[q.type] = (counts[q.type] ?? 0) + 1;
    const cited = [...new Set(q.quotes.map((x) => x.paper))];

    for (const id of q.papers) {
      if (!papers.has(id)) complain(`${q.id}: unknown paper ${id}`);
    }
    for (const { paper, quote } of q.quotes) {
      const source = papers.get(paper);
      if (!source) {
        complain(`${q.id}: quote cites unknown paper ${paper}`);
        continue;
      }
      if (!q.papers.includes(paper)) complain(`${q.id}: quote from ${paper}, which is not in its papers list`);
      if (quote.trim() === "") complain(`${q.id}: empty quote for ${paper}`);
      else if (!source.text.includes(quote)) complain(`${q.id}: quote is not verbatim in ${paper}: "${quote}"`);
    }

    if (q.type === "answerable") {
      if (q.papers.length !== 1) complain(`${q.id}: answerable questions name exactly one paper`);
      if (q.quotes.length < 1) complain(`${q.id}: answerable questions need a quote`);
    } else if (q.type === "combined") {
      const want = [...q.papers].sort().join(",");
      if (q.papers.length !== 2) complain(`${q.id}: combined questions name exactly two papers`);
      if ([...cited].sort().join(",") !== want) {
        complain(`${q.id}: combined questions need quotes from both papers and no others`);
      }
    } else if (q.type === "unanswerable") {
      if (q.papers.length !== 0 || q.quotes.length !== 0) {
        complain(`${q.id}: unanswerable questions have no papers and no quotes`);
      }
      if (q.answer !== UNANSWERABLE_ANSWER) complain(`${q.id}: unanswerable answer must be "${UNANSWERABLE_ANSWER}"`);
    } else {
      complain(`${q.id}: type must be answerable, combined or unanswerable`);
    }
  }
  for (const [type, want] of Object.entries(QUESTION_TYPES)) {
    if ((counts[type] ?? 0) !== want) complain(`expected ${want} ${type} questions, found ${counts[type] ?? 0}`);
  }
  if (questions.length !== 30) complain(`expected 30 questions, found ${questions.length}`);
}

const papers = new Map<string, Paper>();
for (let n = 1; n <= 12; n++) {
  const id = `paper-${String(n).padStart(2, "0")}`;
  const file = join(here, `${id}.md`);
  if (!existsSync(file)) {
    complain(`${id}.md is missing`);
    continue;
  }
  const paper = parsePaper(id, readFileSync(file, "utf8"));
  if (paper) {
    papers.set(id, paper);
    checkPaper(paper);
  }
}

const designs: Record<string, number> = {};
for (const paper of papers.values()) {
  const design = String(paper.header["design"]);
  designs[design] = (designs[design] ?? 0) + 1;
}
for (const [design, want] of Object.entries(DESIGN_MIX)) {
  if ((designs[design] ?? 0) !== want) {
    complain(`expected ${want} paper(s) with design "${design}", found ${designs[design] ?? 0}`);
  }
}

if (papers.size === 12) {
  checkMatrix(papers);
  checkQuestions(papers);
}

if (problems.length === 0) {
  console.log("all good");
} else {
  for (const problem of problems) console.log(`- ${problem}`);
  process.exitCode = 1;
}

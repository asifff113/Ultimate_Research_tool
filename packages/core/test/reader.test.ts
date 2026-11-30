import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDocument, documentFrom, findQuote, ground, summarizeDocument, askDocument, relevantPassages, keySentences, readingMarkdown } from "../src/reader.ts";
import { pdfTextToParagraphs, readDocument } from "../src/learn.ts";
import type { ChatModel } from "../src/llm.ts";

/** A small but valid PDF with one text line per entry, page by page. */
function pdf(pages: string[][], font: "helvetica" | "tex-bitmap" = "helvetica"): Buffer {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  if (font === "tex-bitmap") {
    // As pdfTeX writes its bitmap fonts: Type 3, glyphs named by slot number, no Unicode map.
    const glyph = objects.push("<< /Length 8 >>\nstream\n500 0 d0\nendstream");
    const slots = Array.from({ length: 128 }, (_, i) => i);
    objects[2] = `<< /Type /Font /Subtype /Type3 /FontMatrix [0.001 0 0 0.001 0 0] /FontBBox [0 0 500 700] /FirstChar 0 /LastChar 127 /Widths [${slots.map(() => 500).join(" ")}] /Encoding << /Type /Encoding /Differences [0 ${slots.map((i) => `/a${i}`).join(" ")}] >> /CharProcs << ${slots.map((i) => `/a${i} ${glyph} 0 R`).join(" ")} >> >>`;
  }
  const kids: string[] = [];
  for (const lines of pages) {
    const stream = `BT /F1 10 Tf 40 780 Td ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj 0 -14 Td`).join(" ")} ET`;
    const content = objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const page = objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`);
    kids.push(`${page} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const TEXT = `# Spaced practice and vocabulary recall

## Abstract

We compared spaced and massed practice in 240 students and measured recall after one week.

## Methods

We recruited 240 students from four schools. Each student studied the same word list for the same total time.

## Results

Recall was higher after spaced practice than after massed practice (71.4 vs 63.0, p = .004).

## Discussion

A limitation is that recall was tested only one week later.

## References

Smith, J. (2020). A paper that must not appear in passages.
`;
const doc = documentFrom("study.md", [TEXT], false);

test("a text paper becomes titled passages, without its reference list", () => {
  assert.equal(doc.title, "Spaced practice and vocabulary recall");
  assert.deepEqual([...new Set(doc.passages.map((p) => p.section))], ["Abstract", "Methods", "Results", "Discussion"]);
  assert.ok(!doc.passages.some((p) => /must not appear/.test(p.text)));
});

test("a PDF is read page by page", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "urt-pdf-")), "study.pdf");
  writeFileSync(file, pdf([
    ["Introduction", "Spaced practice is thought to improve how much students remember over time."],
    ["Results", "Recall was higher after spaced practice than after massed practice in our sample."],
  ]));
  const d = await openDocument(file);
  const hit = findQuote(d, "Recall was higher after spaced practice than after massed practice")!;
  assert.equal(hit.page, 2);
  assert.equal(findQuote(d, "Spaced practice is thought to improve how much")!.page, 1);
});

test("ligatures from a TeX font without a Unicode map are read as letters, by the reader and by learning", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "urt-pdf-")), "tex.pdf");
  writeFileSync(file, pdf([[
    "Results",
    "The \x1crst con\x1cgurations were e\x1bective for the work\x1dow, which was su\x1eciently ba\x1fing.",
    "A second run con\x1crmed the o\x1b-the-shelf baseline and a speci-",
    "\x1cc setting that stayed e\x1e-",
    "cient across all of the collections that we tested.",
  ]], "tex-bitmap"));
  const expected = "The first configurations were effective for the workflow, which was sufficiently baffling. A second run confirmed the off-the-shelf baseline and a specific setting that stayed efficient across all of the collections that we tested.";
  assert.equal((await openDocument(file)).passages.map((p) => p.text).join(" "), expected);
  assert.ok((await readDocument(file)).includes(expected));
});

test("quote marks and dashes from a TeX font without a Unicode map are read as such", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "urt-pdf-")), "tex.pdf");
  writeFileSync(file, pdf([[
    "Results",
    "The \x10hybrid\x11 system \x16 see pages 333\x15389 \x16 was called `the user's choice' by",
    "two teams, as \x13ideal\x14, \x12robust\x10 or \x0efair\x0f across all of the collections.",
  ]], "tex-bitmap"));
  const expected = "The “hybrid” system — see pages 333–389 — was called ‘the user's choice' by two teams, as «ideal», „robust“ or ‹fair› across all of the collections.";
  assert.equal((await openDocument(file)).passages.map((p) => p.text).join(" "), expected);
  assert.ok((await readDocument(file)).includes(expected));
});

test("ordinary text from a PDF is left as it is", () => {
  const unchanged = (raw: string) => assert.equal(pdfTextToParagraphs(raw), `${raw.replace("\n", " ")}\n`);
  // Without any TeX slot code, backticks stay even around quoted words.
  unchanged("The first “effective” workflow – 333–389 pages – ran `grep 'x'`\nand the authors' `own' script.");
  // A ligature code outside a word, and a backtick that no apostrophe closes, stay as well.
  unchanged("A lone \x1c sign, 4\x1b5 between digits, and the `ls` command\nin the users' shell.");
});

test("a sentence broken across two pages stays one passage", () => {
  const d = documentFrom("x.pdf", ["## Methods\n\nTeachers were grouped by their work arrangement. Burnout", "was measured using the Maslach inventory in the spring term."], true);
  assert.equal(d.passages.length, 1);
  assert.equal(findQuote(d, "Burnout was measured using the Maslach inventory")!.page, 1);
});

test("a quote counts only if the paper says it", () => {
  assert.equal(findQuote(doc, "We recruited 240 students from four schools.", "P2")!.section, "Methods");
  assert.equal(findQuote(doc, "“Recall was higher after spaced practice … ”".replace("…", "..."))!.section, "Results");
  assert.equal(findQuote(doc, "Recall was higher ... massed practice (71.4 vs 63.0", "P1")!.section, "Results", "the right passage is found even if the wrong id was given");
  assert.equal(findQuote(doc, "Recall was twice as high after spaced practice."), null);
  assert.equal(findQuote(doc, "Recall"), null, "a word or two proves nothing");
});

test("model sentences without a real quote, or with numbers the passage lacks, are dropped", () => {
  const g = ground(doc, [
    { sentence: "The study had 240 students. [P2]", passage: "P2", quote: "We recruited 240 students from four schools." },
    { sentence: "The study had 500 students.", passage: "P2", quote: "We recruited 240 students from four schools." },
    { sentence: "Students liked it.", passage: "P2", quote: "Students said they enjoyed spaced practice a lot." },
  ]);
  assert.equal(g.points.length, 1);
  assert.equal(g.dropped, 2);
  assert.equal(g.points[0]!.sentence, "The study had 240 students.");
});

const model = (reply: unknown): ChatModel => ({ provider: "fake", model: "m", remote: false, complete: async () => JSON.stringify(reply) });

test("a summary from a model is grounded; a useless one falls back to quoted sentences", async () => {
  const good = await summarizeDocument(doc, model({ points: [{ sentence: "Spaced practice gave higher recall.", passage: "P3", quote: "Recall was higher after spaced practice than after massed practice" }] }));
  assert.equal(good.model, "fake:m");
  assert.equal(good.points[0]!.section, "Results");
  const bad = await summarizeDocument(doc, model({ points: [{ sentence: "Invented.", passage: "P1", quote: "this sentence is nowhere in the paper" }] }));
  assert.equal(bad.model, "");
  assert.ok(bad.points.length > 0 && bad.points.every((p) => findQuote(doc, p.quote)));
  assert.match(bad.notes.join(" "), /could not be traced|nothing that could be traced/);
  assert.match(readingMarkdown(doc, good), /> "Recall was higher.*" — Results \[P\d\]/);
});

test("without a model the key sentences are quoted from the paper", () => {
  const points = keySentences(doc);
  assert.ok(points.some((p) => /We compared spaced and massed practice/.test(p.quote)));
  assert.ok(points.every((p) => p.sentence === p.quote));
});

test("questions are answered from the matching passages, or reported as unanswered", async () => {
  assert.equal(relevantPassages(doc, "How were the students recruited from schools?")[0]!.section, "Methods");
  const yes = await askDocument(doc, "How many students were recruited?", model({ answered: true, points: [{ sentence: "240 students from four schools.", passage: "P2", quote: "We recruited 240 students from four schools." }] }));
  assert.ok(yes.found);
  const no = await askDocument(doc, "What did students think of recall?", model({ answered: false, points: [] }));
  assert.equal(no.found, false);
  assert.ok(no.passages.length > 0);
  assert.match(no.notes[0]!, /does not seem to answer/);
  const invented = await askDocument(doc, "How many students were recruited?", model({ answered: true, points: [{ sentence: "999 students.", passage: "P2", quote: "We recruited 999 students." }] }));
  assert.equal(invented.found, false);
  assert.equal((await askDocument(doc, "zzzz qqqq")).found, false);
  const plain = await askDocument(doc, "How many students were recruited?");
  assert.match(plain.points[0]!.quote, /We recruited 240 students/);
});

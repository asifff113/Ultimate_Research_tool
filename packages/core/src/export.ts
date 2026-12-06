// Exports: Markdown, LaTeX, Word (.docx), and an HTML report where every number links to its source cell.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AlignmentType, Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from "docx";
import { svgToPng } from "./figure-png.ts";
import { type Project, paths, readLog } from "./project.ts";
import type { Draft } from "./writer.ts";
import type { Flag } from "./check.ts";
import { CITE_RE, REF_RE, CITATION_NEEDED, evaluateRef, renderRefs } from "./refs.ts";
import { fullReference } from "./bib.ts";
import { cellText } from "./tables.ts";
import { type PlacedFigure, FIG_RE, Placer, isDiagram, buildFigurePlan, citeFigures, figureHtml, figureMarkdown, figureStatementLine, figureTexEnv, figureWordLines, texPreamble, writeFigureFiles, FIGURE_CSS } from "./figure-export.ts";
import { prepareDiagrams, diagramStatementLine } from "./diagram-plan.ts";
import { writeDiagramFiles } from "./diagram-export.ts";

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface Disclosure {
  heading: string;
  text: string;
  placement: "before-references" | "acknowledgments" | "end";
  /** A sentence for the cover letter, where the venue asks for one. */
  coverLetter?: string;
}

/** The AI-use statement: the selected venue's wording and place, or a general one. A model's part in the figures is added where the venue wants it. */
export function disclosure(p: Project, draft?: Draft): Disclosure {
  const d = baseDisclosure(p, draft);
  const figures = [figureStatementLine(p), diagramStatementLine(p)].filter(Boolean).join(" ");
  return figures ? { ...d, text: `${d.text} ${figures}` } : d;
}

function baseDisclosure(p: Project, draft?: Draft): Disclosure {
  const venue = p.venue;
  if (!venue) return { heading: "AI Use Statement", text: generalStatement(p, draft), placement: "end" };
  const log = readLog(p.dir).filter((e) => !e.kind);
  const models = new Set(log.map((e) => `${e.model}${e.remote ? ` (` + e.provider + `)` : ", run locally"}`));
  if (draft && models.size === 0) models.add(draft.model);
  const when = new Date(log.at(-1)?.time ?? draft?.generatedAt ?? Date.now());
  const date = Number.isNaN(when.getTime()) ? "[month year]" : `${MONTHS[when.getUTCMonth()]} ${when.getUTCFullYear()}`;
  const revise = p.config.mode === "revise";
  const headings = draft ? [...(draft.abstract ? ["Abstract"] : []), ...draft.sections.map((s) => s.heading)] : [];
  const values: Record<string, string> = {
    tools: `Ultimate Research Tool (version ${VERSION}) with the language model ${[...models].join("; ") || "[model name and version]"}`,
    purpose: revise ? "rewrite the language and structure of the authors' draft, keeping its numbers, citations and claims" : "draft the text of the manuscript from the authors' research notes, claim list, result tables and references",
    sections: headings.join(", ") || "[sections]",
    extent: revise ? "each paragraph of the authors' draft was rewritten, with its numbers, citations and formulas locked" : "the text was generated from the authors' claim list, and every reported value was inserted automatically from the authors' result tables",
    evaluation: revise ? "rewrites that changed a number or citation were rejected automatically, and the authors compared the rewritten text with their draft." : "reported values were inserted automatically from the authors' result tables, citations were limited to the authors' reference list, and the authors reviewed and edited the text against their data and sources.",
    date,
  };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
  return { heading: venue.heading, text: fill(revise ? venue.revise : venue.write), placement: venue.placement, coverLetter: venue.coverLetter ? fill(venue.coverLetter) : undefined };
}

export const disclosureStatement = (p: Project, draft?: Draft): string => disclosure(p, draft).text;

/** The statement's section before the references (or after them), merged into an Acknowledgments section if there is one. */
function withDisclosure(p: Project, draft: Draft): { draft: Draft; before?: Disclosure; after?: Disclosure } {
  if (!p.config.disclosure) return { draft };
  const d = disclosure(p, draft);
  if (d.placement === "end") return { draft, after: d };
  const ack = d.placement === "acknowledgments" ? draft.sections.findIndex((s) => /^acknowledge?ments?$/i.test(s.heading)) : -1;
  if (ack < 0) return { draft, before: d };
  const sections = draft.sections.map((s, i) => (i === ack ? { ...s, text: `${s.text}\n\n${d.text}` } : s));
  return { draft: { ...draft, sections } };
}

function generalStatement(p: Project, draft?: Draft): string {
  const models = new Set(readLog(p.dir).filter((e) => !e.kind).map((e) => `${e.model}${e.remote ? "" : ", run locally"}`));
  if (draft && models.size === 0) models.add(draft.model);
  const list = [...models].join("; ") || "a language model";
  if (p.config.mode === "revise")
    return `The language and style of this manuscript were revised with the assistance of an AI writing tool (Ultimate Research Tool, using ${list}). All numbers, citations, and claims were kept from the authors' draft. The authors reviewed the text and take full responsibility for its content.`;
  return `This manuscript was drafted with the assistance of an AI writing tool (Ultimate Research Tool, using ${list}). The authors provided the research notes, data, results, and references. The tool generated prose from the authors' claim list, and every reported value was inserted automatically from the authors' result tables. The authors reviewed and edited the text and take full responsibility for its content.`;
}

/** Numbers citations in order of first appearance across the whole paper. */
function citationOrder(draft: Draft, known: Set<string>): string[] {
  const order: string[] = [];
  for (const text of [draft.abstract, ...draft.sections.map((s) => s.text)]) {
    for (const m of text.matchAll(CITE_RE)) {
      for (const k of m[1]!.split(";").map((x) => x.trim().replace(/^@/, ""))) if (k && known.has(k) && !order.includes(k)) order.push(k);
    }
  }
  return order;
}

const paragraphs = (text: string) => text.split(/\n\s*\n/).map((x) => x.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);

function numbered(text: string, order: string[]): string {
  return text.replace(CITE_RE, (_m, inner: string) => {
    const nums = inner.split(";").map((k) => order.indexOf(k.trim().replace(/^@/, "")) + 1).filter((n) => n > 0).sort((a, b) => a - b);
    return nums.length ? `[${nums.join(", ")}]` : CITATION_NEEDED;
  });
}

function references(p: Project, order: string[]): string[] {
  const byKey = new Map(p.bib.map((b) => [b.key, b]));
  return order.map((k, i) => `[${i + 1}] ${byKey.get(k) ? fullReference(byKey.get(k)!) : k}`);
}

// ---------- Markdown ----------

export function toMarkdown(p: Project, source: Draft): string {
  const { draft, before, after } = withDisclosure(p, source);
  const order = citationOrder(draft, p.bibKeys);
  const plan = buildFigurePlan(p);
  const placer = new Placer(plan);
  const r = (t: string) => numbered(renderRefs(citeFigures(t, plan), p.cells).text, order);
  const out = [`# ${draft.title}`, ""];
  if (p.config.authors.length) out.push(p.config.authors.join(", "), "");
  out.push("## Abstract", "", r(draft.abstract), "");
  for (const s of draft.sections) out.push(`## ${s.heading}`, "", ...paragraphs(s.text).flatMap((x) => [r(x), "", ...placer.after(x).map((f) => `${figureMarkdown(f)}`)]));
  for (const f of placer.rest()) out.push(figureMarkdown(f));
  if (before) out.push(`## ${before.heading}`, "", before.text, "");
  if (order.length) out.push("## References", "", ...references(p, order).flatMap((x) => [x, ""]));
  else if (draft.references) out.push("## References", "", draft.references, "");
  if (after) out.push(`## ${after.heading}`, "", after.text, "");
  return out.join("\n");
}

// ---------- LaTeX ----------

const texEscape = (s: string) =>
  s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/±/g, "$\\pm$")
    .replace(/×/g, "$\\times$")
    .replace(/≤/g, "$\\le$")
    .replace(/≥/g, "$\\ge$");

function texParagraph(p: Project, text: string): string {
  // [fig:id] becomes "Figure~\ref{fig:id}" after escaping, like citations.
  const figs: string[] = [];
  const rendered = renderRefs(text.replace(FIG_RE, (m, id: string) => (figs.push(id), `\u0002${figs.length - 1}\u0002`)), p.cells).text;
  const cites: string[] = [];
  const withMarks = rendered
    .replace(CITE_RE, (_m, inner: string) => {
      const keys = inner.split(";").map((k) => k.trim().replace(/^@/, "")).filter((k) => p.bibKeys.has(k));
      if (keys.length === 0) return "\u0001";
      cites.push(`\\cite{${keys.join(",")}}`);
      return `\u0000${cites.length - 1}\u0000`;
    })
    .replace(/\[citation needed\]/g, "\u0001");
  return texEscape(withMarks)
    .replace(/\u0002(\d+)\u0002/g, (_m, i: string) => `Figure~\\ref{fig:${figs[Number(i)]}}`)
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => `~${cites[Number(i)]}`)
    .replace(/\u0001/g, "\\textbf{[citation needed]}")
    .replace(/\s+~/g, "~");
}

export function toLatex(p: Project, source: Draft): string {
  const { draft, before, after } = withDisclosure(p, source);
  const plan = buildFigurePlan(p);
  const placer = new Placer(plan);
  const lines = [
    "\\documentclass[11pt]{article}",
    "\\usepackage[utf8]{inputenc}",
    "\\usepackage[T1]{fontenc}",
    "\\usepackage{amsmath}",
    "\\usepackage[numbers]{natbib}",
    "\\usepackage[margin=1in]{geometry}",
    ...texPreamble(plan),
    `\\title{${texEscape(draft.title)}}`,
    `\\author{${p.config.authors.map(texEscape).join(" \\and ") || "Author"}}`,
    "\\date{}",
    "\\begin{document}",
    "\\maketitle",
    "\\begin{abstract}",
    texParagraph(p, draft.abstract),
    "\\end{abstract}",
    "",
  ];
  for (const s of draft.sections) {
    lines.push(`\\section{${texEscape(s.heading)}}`, `\\label{sec:${s.id}}`, "");
    for (const para of paragraphs(s.text)) lines.push(texParagraph(p, para), "", ...placer.after(para).map(figureTexEnv));
  }
  for (const f of placer.rest()) lines.push(figureTexEnv(f));
  for (const d of [before, after]) if (d) lines.push(`\\section*{${texEscape(d.heading)}}`, texEscape(d.text), "");
  if (p.bib.length) lines.push("\\bibliographystyle{plainnat}", "\\bibliography{refs}");
  else if (draft.references) lines.push("\\section*{References}", ...draft.references.split(/\n+/).filter(Boolean).map((ref) => `${texEscape(ref.trim())}\\par`), "");
  lines.push("\\end{document}", "");
  return lines.join("\n");
}

// ---------- Word ----------

/**
 * Word gets the figure as a picture, then its caption. The picture is the SVG with a 300 dpi PNG as the fallback for
 * versions of Word that cannot show SVG. If the PNG cannot be rendered, the caption and a line naming the SVG file stay.
 */
async function wordFigure(f: PlacedFigure): Promise<Paragraph[]> {
  const { caption, pointer } = figureWordLines(f);
  const captionPara = new Paragraph({ spacing: { before: 120, after: 160 }, children: [new TextRun({ text: caption, size: 20, bold: false })] });
  try {
    // Diagrams use bundled fonts that Word does not have: they go in as the 600 dpi PNG, drawn with those fonts.
    const png = isDiagram(f) ? await svgToPng(f.svg, f.widthMm, f.png.dpi, f.png.options) : await svgToPng(f.svg, f.widthMm);
    const widthPx = Math.round((f.widthMm / 25.4) * 96);
    const size = { width: widthPx, height: Math.round((widthPx * png.height) / png.width) };
    const altText = { name: `figure-${f.spec.id}`, title: f.caption.title, description: f.caption.alt };
    const picture = isDiagram(f)
      ? new ImageRun({ type: "png", data: png.data, transformation: size, altText })
      : new ImageRun({ type: "svg", data: Buffer.from(f.svg, "utf8"), fallback: { type: "png", data: png.data }, transformation: size, altText });
    return [new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 160 }, children: [picture] }), captionPara];
  } catch {
    return [new Paragraph({ spacing: { before: 120, after: 40 }, children: [new TextRun({ text: caption, size: 20 })] }), new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: pointer, size: 18, italics: true })] })];
  }
}

export async function toDocx(p: Project, source: Draft): Promise<Buffer> {
  const { draft, before, after } = withDisclosure(p, source);
  const order = citationOrder(draft, p.bibKeys);
  const plan = buildFigurePlan(p);
  const placer = new Placer(plan);
  const r = (t: string) => numbered(renderRefs(citeFigures(t, plan), p.cells).text, order);
  const body = (text: string) =>
    new Paragraph({ spacing: { after: 160, line: 300 }, alignment: AlignmentType.JUSTIFIED, children: [new TextRun({ text, size: 22 })] });
  const children: Paragraph[] = [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(draft.title)] })];
  if (p.config.authors.length) children.push(new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: p.config.authors.join(", "), italics: true })] }));
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("Abstract")] }), body(r(draft.abstract)));
  for (const s of draft.sections) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(s.heading)] }));
    for (const para of paragraphs(s.text)) {
      children.push(body(r(para)));
      for (const f of placer.after(para)) children.push(...(await wordFigure(f)));
    }
  }
  for (const f of placer.rest()) children.push(...(await wordFigure(f)));
  const statement = (d: Disclosure) => children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(d.heading)] }), body(d.text));
  if (before) statement(before);
  if (order.length) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("References")] }));
    for (const ref of references(p, order)) children.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: ref, size: 20 })] }));
  }
  if (!order.length && draft.references) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("References")] }));
    for (const ref of draft.references.split(/\n+/).filter(Boolean)) children.push(new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: ref.trim(), size: 20 })] }));
  }
  if (after) statement(after);
  const doc = new Document({ creator: "Ultimate Research Tool", title: draft.title, styles: { default: { document: { run: { font: "Times New Roman" } } } }, sections: [{ children }] });
  return Packer.toBuffer(doc);
}

// ---------- HTML (report and web view) ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function paragraphHtml(p: Project, text: string, order: string[]): string {
  const byKey = new Map(p.bib.map((b) => [b.key, b]));
  const pieces: string[] = [];
  let last = 0;
  const tokenRe = new RegExp(`${REF_RE.source}|${CITE_RE.source}|\\[citation needed\\]`, "g");
  for (const m of text.matchAll(tokenRe)) {
    pieces.push(esc(text.slice(last, m.index)));
    last = (m.index ?? 0) + m[0].length;
    if (m[0].startsWith("{{")) {
      try {
        const r = evaluateRef(m[1]!, p.cells);
        // As in the other exports: "p = " before a stored "< .001" loses its extra sign.
        if (/^\s*[<>≤≥]/.test(r.text)) pieces[pieces.length - 1] = pieces.at(-1)!.replace(/(?:=|&lt;|&gt;|≤|≥)(\s*)$/, "$1");
        const src = r.refs.map((ref) => {
          const c = p.cells.get(ref)!;
          return `${c.table} › ${c.row} › ${c.col} = ${cellText(c)}`;
        });
        const title = r.refs.length === 1 && m[1]!.trim() === r.refs[0] ? src[0]! : `${m[1]!.trim()}\n${src.join("\n")}`;
        pieces.push(`<span class="num" data-refs="${esc(r.refs.join(" "))}" title="${esc(title)}">${esc(r.text)}</span>`);
      } catch (e) {
        pieces.push(`<span class="num bad" title="${esc((e as Error).message)}">[?${esc(m[1]!.trim())}]</span>`);
      }
    } else if (m[0] === CITATION_NEEDED) {
      pieces.push(`<mark class="needed">[citation needed]</mark>`);
    } else {
      const keys = m[2]!.split(";").map((k) => k.trim().replace(/^@/, ""));
      const nums = keys.map((k) => order.indexOf(k) + 1).filter((n) => n > 0);
      const title = keys.map((k) => (byKey.get(k) ? fullReference(byKey.get(k)!) : `${k} (not in refs.bib)`)).join("\n");
      pieces.push(`<span class="cite" title="${esc(title)}">[${nums.join(", ") || "?"}]</span>`);
    }
  }
  pieces.push(esc(text.slice(last)));
  return pieces.join("");
}

export function paperHtml(p: Project, source: Draft): string {
  const { draft, before, after } = withDisclosure(p, source);
  const order = citationOrder(draft, p.bibKeys);
  const plan = buildFigurePlan(p);
  const placer = new Placer(plan);
  const parts = [`<h1>${esc(draft.title)}</h1>`];
  if (p.config.authors.length) parts.push(`<p class="authors">${esc(p.config.authors.join(", "))}</p>`);
  parts.push(`<h2>Abstract</h2><p>${paragraphHtml(p, citeFigures(draft.abstract, plan), order)}</p>`);
  for (const s of draft.sections) {
    parts.push(`<h2 id="sec-${esc(s.id)}">${esc(s.heading)}</h2>`);
    for (const para of paragraphs(s.text)) parts.push(`<p>${paragraphHtml(p, citeFigures(para, plan), order)}</p>`, ...placer.after(para).map(figureHtml));
  }
  for (const f of placer.rest()) parts.push(figureHtml(f));
  const statement = (d: Disclosure) => parts.push(`<h2>${esc(d.heading)}</h2><p>${esc(d.text)}</p>`);
  if (before) statement(before);
  if (order.length) parts.push(`<h2>References</h2><ol class="refs">${references(p, order).map((x) => `<li>${esc(x.replace(/^\[\d+\]\s*/, ""))}</li>`).join("")}</ol>`);
  else if (draft.references) parts.push(`<h2>References</h2>${draft.references.split(/\n+/).filter(Boolean).map((ref) => `<p class="ref">${esc(ref.trim())}</p>`).join("")}`);
  if (after) statement(after);
  return parts.join("\n");
}

export const PAPER_CSS = `
body{font-family:Georgia,'Times New Roman',serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#1d1d1f;background:#fff}
h1{font-size:1.8em;line-height:1.25}h2{margin-top:1.8em;font-size:1.25em}
.authors{font-style:italic;color:#555}
.num{background:#e8f2ff;border-bottom:1px dotted #2a6fdb;border-radius:3px;padding:0 2px;cursor:help}
.num.bad{background:#ffe5e5;border-color:#c62828}
.cite{color:#2a6fdb;cursor:help}
mark.needed{background:#fff3c4;padding:0 2px}
.refs li{margin-bottom:6px;font-size:.92em}${FIGURE_CSS}
.flags{font-family:system-ui,sans-serif;font-size:.9em;border-top:1px solid #ddd;margin-top:3em;padding-top:1em}
.flag{margin:.6em 0;padding:.5em .7em;border-left:4px solid #bbb;background:#fafafa}
.flag.error{border-color:#c62828}.flag.warning{border-color:#ef8f00}.flag.info{border-color:#7a8ca3}
.flag code{font-size:.85em}
@media (prefers-color-scheme: dark){body{background:#151515;color:#e8e8e8}.num{background:#1d3557;border-color:#7fb0ff}.flag{background:#1f1f1f}mark.needed{background:#5a4a00;color:#fff}.authors{color:#aaa}}
`;

export function reportHtml(p: Project, draft: Draft, flags: Flag[]): string {
  const counts = { error: 0, warning: 0, info: 0 } as Record<string, number>;
  for (const f of flags) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
  const flagHtml = flags
    .map((f) => `<div class="flag ${f.severity}"><strong>${f.rule}</strong> · ${esc(f.section)} ¶${f.paragraph} · ${esc(f.message)}<br><code>${esc(f.excerpt)}</code>${f.fix ? `<br><em>${esc(f.fix)}</em>` : ""}</div>`)
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(draft.title)}: report</title><style>${PAPER_CSS}</style></head><body>
<p style="font-family:system-ui,sans-serif;font-size:.85em;color:#777">Hover any highlighted number to see the table cell it came from. Drafted ${esc(draft.generatedAt.slice(0, 10))} with ${esc(draft.model)}.</p>
${paperHtml(p, draft)}
<div class="flags"><h2>Check: ${counts.error} errors, ${counts.warning} warnings, ${counts.info} notes</h2>${flagHtml || "<p>No issues found.</p>"}</div>
</body></html>`;
}

export async function exportAll(p: Project, draft: Draft, flags: Flag[], formats: ("md" | "tex" | "docx" | "html")[] = ["md", "tex", "docx", "html"]): Promise<string[]> {
  const out = paths(p.dir).out;
  mkdirSync(out, { recursive: true });
  const written: string[] = [];
  const put = (name: string, data: string | Buffer) => {
    writeFileSync(join(out, name), data);
    written.push(join("out", name));
  };
  const diagrams = await prepareDiagrams(p); // drawn first: the exports below place them from the cache
  if (formats.includes("md")) put("paper.md", toMarkdown(p, draft));
  if (formats.includes("tex")) {
    put("paper.tex", toLatex(p, draft));
    if (existsSync(paths(p.dir).bib)) {
      copyFileSync(paths(p.dir).bib, join(out, "refs.bib"));
      written.push(join("out", "refs.bib"));
    }
  }
  if (formats.includes("docx")) put("paper.docx", await toDocx(p, draft));
  if (formats.includes("html")) put("report.html", reportHtml(p, draft, flags));
  written.push(...writeFigureFiles(p, buildFigurePlan(p), out));
  written.push(...(await writeDiagramFiles(diagrams.items, out)));
  return written;
}

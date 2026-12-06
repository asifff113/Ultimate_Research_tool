// From a spec to files: pick the direction and column width that make the text largest, draw, check, caption,
// and write SVG (HTML, Markdown), a 600 dpi PNG (Word, LaTeX), the caption with alt text, and the theme gallery.
// Captions and alt text are built from the verified graph; nothing in them is written by a model.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PT, esc } from "./svg.ts";
import { type DiagramIssue, type DiagramSpec, type DiagramThemeId, DIAGRAM_THEMES, bodies, nodeOrder } from "./diagram.ts";
import { type DiagramContext, checkDiagramLayout, checkDiagramSpec } from "./diagram-checks.ts";
import { type Dir, type Layout, foldLayout, rawLayout } from "./diagram-layout.ts";
import { figureCandidates } from "./diagram-figure.ts";
import { richText } from "./diagram-rich.ts";
import { renderDiagram } from "./diagram-render.ts";
import { THEMES, type DiagramTheme, findTheme } from "./diagram-themes.ts";
import { SMALL_SIZE } from "./diagram-shapes.ts";
import { findProfile, profileWidth, type FigureProfile } from "./figure-profiles.ts";
import { type Png, type PngOptions, svgToPng } from "./figure-png.ts";
import type { Caption } from "./figure-caption.ts";
import { texEscape } from "./figure-tex.ts";

/** Resolution of a diagram's PNG. Line art wants 600 dpi. */
export const DIAGRAM_DPI = 600;
/** Smallest text allowed, in points (the check flags anything below). */
const MIN_PT = 6;
/** Label size (points) at which the narrowest column is accepted without trying a wider one. */
const COMFORT_PT = 8;

export interface Fit {
  layout: Layout;
  /** Millimetres per em; the label is drawn at this size. */
  u: number;
  widthMm: number;
  heightMm: number;
  direction: Dir;
  rows: number;
  /** Column the diagram was fitted to: "single", "double", "onehalf" or "custom". */
  column: string;
  columnMm: number;
  /** Size of the label font in points. */
  labelPt: number;
  /** Size of the smallest text in points. */
  minTextPt: number;
}

export interface FitOptions {
  dir?: string;
  theme?: DiagramThemeId;
  direction?: "auto" | Dir;
  width?: string | number;
}

const columnsOf = (profile: FigureProfile, width: string | number): { name: string; mm: number }[] => {
  if (width === "auto") return (["single", "double"] as const).filter((k) => profile.widthsMm[k]).map((k) => ({ name: k, mm: profile.widthsMm[k]! }));
  if (typeof width === "number") return [{ name: "custom", mm: width }];
  return [{ name: width in profile.widthsMm ? width : "single", mm: profileWidth(profile, width) }];
};

/**
 * Tries the directions (and folding onto more rows) in the columns the profile offers, and keeps the arrangement
 * whose text is largest at the figure's width. Small diagrams stop growing at the profile's largest text size.
 */
export async function fitDiagram(spec: DiagramSpec, o: FitOptions = {}): Promise<Fit> {
  const theme = findTheme(o.theme ?? spec.theme);
  const profile = findProfile(spec.profile);
  const dirs: Dir[] = (o.direction ?? spec.direction) === "auto" ? ["LR", "TB"] : [(o.direction ?? spec.direction) as Dir];
  // nested stages and phase bands stay whole: they are not folded onto rows
  const whole = spec.stages.some((s) => s.parent || s.band);
  const rowChoices = spec.wrap === "none" || whole ? [1] : typeof spec.wrap === "number" ? [spec.wrap] : [1, 2, 3];
  const candidates: Layout[] = [];
  if (spec.panels.length) candidates.push(...(await figureCandidates(spec, theme, { dir: o.dir })));
  else {
    const raws = await Promise.all(dirs.map((d) => rawLayout(spec, theme, d, o.dir)));
    for (const raw of raws) for (const rows of rowChoices) {
      const layout = foldLayout(raw, rows);
      if (layout.rows === rows || rows === 1) candidates.push(layout);
    }
  }
  const maxPt = profile.textPt.max;
  const minLabelPt = MIN_PT / SMALL_SIZE;
  const columns = columnsOf(profile, o.width ?? spec.width);
  const splits = (l: Layout) => l.panels.filter((p) => !p.heading).length;
  /** How natural an arrangement is: one row first, then a plain column, then stages as rows, then anything folded. */
  const cost = (l: Layout) => (l.direction === "LR" ? (l.rows === 1 ? 0 : 1.5 + 2 * splits(l)) : l.rows === 1 ? 1 : 3 + 2 * splits(l));
  const score = (l: Layout, mm: number, first: boolean) => {
    const fPt = Math.min(maxPt, mm / PT / l.w);
    const tall = l.h * fPt * PT > Math.min(1.7 * mm, 235);
    const wasteful = !first && l.w * fPt * PT < 0.6 * mm; // a narrow figure belongs in the narrow column
    return { fPt, ok: fPt >= minLabelPt - 1e-6 && !tall && !wasteful };
  };
  type Pick = { layout: Layout; column: { name: string; mm: number }; fPt: number };
  const pickIn = (column: { name: string; mm: number }, first: boolean): Pick | undefined => {
    let ok = candidates.map((layout) => ({ layout, ...score(layout, column.mm, first) })).filter((c) => c.ok);
    if (ok.some((c) => c.layout.overlaps.length === 0)) ok = ok.filter((c) => c.layout.overlaps.length === 0);
    if (ok.some((c) => c.layout.crossings === 0)) ok = ok.filter((c) => c.layout.crossings === 0);
    if (ok.some((c) => splits(c.layout) === 0)) ok = ok.filter((c) => splits(c.layout) === 0);
    ok.sort((a, b) => Math.round(b.fPt * 2) - Math.round(a.fPt * 2) || cost(a.layout) - cost(b.layout) || a.layout.w * a.layout.h - b.layout.w * b.layout.h);
    return ok[0] && { layout: ok[0].layout, column, fPt: ok[0].fPt };
  };
  // The narrowest column whose text is comfortable (8 pt labels); a wider one only if it gives clearly larger text.
  let chosen: Pick | undefined;
  for (const [i, column] of columns.entries()) {
    const pick = pickIn(column, i === 0);
    if (!pick) continue;
    // a stage cut across two rows reads badly: a wider column with whole stages beats it
    const tidy = (x: Pick) => x.layout.overlaps.length === 0 && x.layout.crossings === 0;
    if (!chosen || (!tidy(chosen) && tidy(pick)) || (tidy(chosen) === tidy(pick) && ((splits(chosen.layout) > 0 && splits(pick.layout) === 0) || pick.fPt > chosen.fPt + 0.5))) chosen = pick;
    if (chosen.fPt >= COMFORT_PT && splits(chosen.layout) === 0 && tidy(chosen)) break;
  }
  if (!chosen) {
    // nothing reaches the smallest comfortable size: take the arrangement with the largest text in the widest column
    const column = columns[columns.length - 1]!;
    const best = candidates.map((layout) => ({ layout, fPt: Math.min(maxPt, column.mm / PT / layout.w) })).sort((a, b) => b.fPt - a.fPt || cost(a.layout) - cost(b.layout))[0]!;
    chosen = { layout: best.layout, column, fPt: best.fPt };
  }
  const u = chosen.fPt * PT;
  return {
    layout: chosen.layout,
    u,
    widthMm: chosen.layout.w * u,
    heightMm: chosen.layout.h * u,
    direction: chosen.layout.direction,
    rows: chosen.layout.rows,
    column: chosen.column.name,
    columnMm: chosen.column.mm,
    labelPt: chosen.fPt,
    minTextPt: chosen.fPt * SMALL_SIZE,
  };
}

// ---------- captions and alt text, from the graph ----------

const sentence = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ");
  return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}` : "";
};
const list = (items: string[]) => (items.length <= 2 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** A multi-panel figure: one sentence group and one alt-text block per lettered panel. */
function describePanels(spec: DiagramSpec, fit: Fit | undefined, disclosure?: string): Caption {
  const subs = bodies(spec).map((b) => describeDiagram(b, undefined));
  const title = spec.title?.trim() ? sentence(spec.title) : sentence(`Figure with ${subs.length} panels: ${spec.panels.map((p) => p.title ?? p.id).join(", ")}`);
  const body: string[] = subs.map((d, i) => sentence(`(${String.fromCharCode(97 + i)}) ${spec.panels[i]!.title ?? "Panel"}. ${d.body}`));
  if (spec.zoom.length) body.push(sentence(spec.zoom.map((z) => `the dashed region of panel (${String.fromCharCode(97 + spec.panels.findIndex((p) => p.id === z.panel))}) is shown in detail in panel (${String.fromCharCode(97 + spec.panels.findIndex((p) => p.id === z.to))})`).join("; ")));
  if (spec.note?.trim()) body.push(sentence(spec.note));
  if (disclosure) body.push(disclosure);
  const bodyText = body.join(" ");
  const alt = [`Figure with ${subs.length} lettered panels${fit ? `, in ${fit.rows === 1 && fit.layout.figure ? "a grid" : "rows"}` : ""}.`, ...subs.map((d, i) => `Panel (${String.fromCharCode(97 + i)}), ${spec.panels[i]!.title ?? spec.panels[i]!.id}. ${d.alt}`)];
  return { title, body: bodyText, text: bodyText ? `${title} ${bodyText}` : title, alt: alt.join(" ") };
}

export function describeDiagram(spec: DiagramSpec, fit: Fit | undefined, disclosure?: string): Caption {
  if (spec.panels.length) return describePanels(spec, fit, disclosure);
  const order = nodeOrder(spec);
  const byId = new Map(spec.nodes.map((n) => [n.id, n]));
  const label = (id: string) => richText(byId.get(id)?.label ?? id);
  const chain = order.slice(0, 5).map(label);
  const title = spec.title?.trim() ? sentence(spec.title) : sentence(`Overview of the method: ${chain.join(", ")}${order.length > 5 ? " and further steps" : ""}`);
  const body: string[] = [];
  if (spec.stages.length) {
    const used = spec.stages.filter((s) => spec.nodes.some((n) => n.stage === s.id));
    body.push(sentence(`The ${used.length} stages are ${list(used.map((s, i) => `(${i + 1}) ${s.title}`))}`));
  }
  const flow: string[] = ["Arrows show the flow of data"];
  const dashed = spec.edges.filter((e) => e.style === "dashed");
  const back = spec.edges.filter((e) => e.style === "feedback");
  if (dashed.length) flow.push("dashed arrows mark optional or indirect flow");
  if (back.length) flow.push(`the dash-dot arrow${back.length > 1 ? "s" : ""} ${back.map((e) => `from ${label(e.from)} to ${label(e.to)}${e.label ? ` (${e.label})` : ""}`).join(" and ")} feed${back.length > 1 ? "" : "s"} back to an earlier step`);
  body.push(sentence(flow.join("; ")));
  const badges = [...new Set(spec.nodes.flatMap((n) => n.badges))];
  const bt: Record<string, string> = { frozen: "a snowflake marks components whose weights are frozen", trainable: "a flame marks components that are trained", optional: "a question mark marks optional steps", new: "a sparkle marks what is new in this work" };
  if (badges.length) body.push(sentence(list(badges.map((b) => bt[b]!))));
  const key = spec.key.filter((k) => spec.nodes.some((n) => n.color === k.color));
  if (key.length) body.push(sentence(`Colours: ${key.map((k) => `${k.color} for ${k.text}`).join("; ")}`));
  if (spec.note?.trim()) body.push(sentence(spec.note));
  if (disclosure) body.push(disclosure);
  const bodyText = body.join(" ");

  // Alt text: reading order, stage by stage, then the connections.
  const where = fit ? `${fit.direction === "LR" ? "left to right" : "top to bottom"}${fit.rows > 1 ? `, in ${fit.rows} ${fit.direction === "LR" ? "rows" : "columns"}` : ""}` : "";
  const alt: string[] = [`Flow diagram${where ? `, ${where}` : ""}, with ${spec.nodes.length} steps${spec.stages.length ? ` in ${spec.stages.length} stages` : ""}.`];
  const nodeText = (id: string) => {
    const n = byId.get(id)!;
    return `${richText(n.label)}${n.n !== undefined ? ` (n = ${n.n})` : ""}${n.sub ? ` (${richText(n.sub)})` : ""}${n.badges.length ? ` [${n.badges.join(", ")}]` : ""}`;
  };
  if (spec.stages.length) {
    for (const [i, s] of spec.stages.entries()) {
      const ids = order.filter((id) => byId.get(id)?.stage === s.id);
      if (ids.length) alt.push(`Stage ${i + 1}, ${s.title}: ${ids.map(nodeText).join("; ")}.`);
    }
    const loose = order.filter((id) => !byId.get(id)?.stage || !spec.stages.some((s) => s.id === byId.get(id)?.stage));
    if (loose.length) alt.push(`Also: ${loose.map(nodeText).join("; ")}.`);
  } else alt.push(`Steps: ${order.map(nodeText).join("; ")}.`);
  const edgeText = (e: DiagramSpec["edges"][number]) => `${label(e.from)} to ${label(e.to)}${e.label ? ` (${e.label})` : ""}${e.style === "feedback" ? ", feeding back" : e.style === "dashed" ? ", optional" : ""}`;
  if (spec.edges.length) alt.push(`Connections: ${spec.edges.map(edgeText).join("; ")}.`);
  return { title, body: bodyText, text: bodyText ? `${title} ${bodyText}` : title, alt: alt.join(" ") };
}

// ---------- one diagram, ready to place ----------

export interface DiagramItem {
  kind: "diagram";
  spec: DiagramSpec;
  /** Position among the paper's figures, from 1. Diagrams come first. */
  number: number;
  theme: DiagramTheme;
  fit: Fit;
  svg: string;
  widthMm: number;
  heightMm: number;
  caption: Caption;
  tex: string;
  issues: DiagramIssue[];
  /** Paths relative to the output folder. */
  files: { svg: string; png: string; caption: string; tex: string };
  png: { dpi: number; options: PngOptions };
}

export interface DiagramBuildContext extends DiagramContext {
  /** An extra caption sentence for the AI-use disclosure, when the venue wants it in the caption. */
  disclosure?: string;
}

export async function buildDiagramItem(spec: DiagramSpec, number: number, ctx: DiagramBuildContext = {}, o: FitOptions = {}): Promise<DiagramItem> {
  const theme = findTheme(o.theme ?? spec.theme);
  const fit = await fitDiagram(spec, { dir: ctx.dir, ...o });
  const caption = describeDiagram(spec, fit, ctx.disclosure);
  const rendered = renderDiagram(fit.layout, spec, theme, { u: fit.u, title: caption.title, desc: caption.alt, uid: `d-${spec.id}-${theme.id}-${fit.direction.toLowerCase()}` });
  const issues = [...checkDiagramSpec({ ...spec, theme: theme.id }, ctx), ...checkDiagramLayout(spec, fit.layout, rendered.minTextPt)];
  const fraction = Math.min(1, Math.round((fit.widthMm / fit.columnMm) * 100) / 100);
  const png = `figures/${spec.id}.png`;
  const tex = [
    `\\begin{figure${fit.column === "double" ? "*" : ""}}[t]`,
    "\\centering",
    `\\includegraphics[width=${fraction}\\linewidth]{${png}}`,
    `\\caption{${texEscape(caption.title)}${caption.body ? ` ${texEscape(caption.body)}` : ""}}`,
    `\\label{fig:${spec.id}}`,
    `\\end{figure${fit.column === "double" ? "*" : ""}}`,
  ].join("\n");
  return {
    kind: "diagram",
    spec,
    number,
    theme,
    fit,
    svg: rendered.svg,
    widthMm: rendered.widthMm,
    heightMm: rendered.heightMm,
    caption,
    tex,
    issues,
    files: { svg: `figures/${spec.id}.svg`, png, caption: `figures/${spec.id}.caption.md`, tex: `figures/${spec.id}.tex` },
    png: { dpi: DIAGRAM_DPI, options: { fonts: theme.fontFiles, family: theme.pngFamily } },
  };
}

export const diagramPng = (item: DiagramItem): Promise<Png> => svgToPng(item.svg, item.widthMm, item.png.dpi, item.png.options);

/** Writes SVG, PNG (600 dpi), caption with alt text and the LaTeX snippet of each diagram into `outDir`. */
export async function writeDiagramFiles(items: DiagramItem[], outDir: string): Promise<string[]> {
  const written: string[] = [];
  const put = (rel: string, data: string | Uint8Array) => {
    const file = join(outDir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
    written.push(join("out", rel));
  };
  for (const i of items) {
    put(i.files.svg, i.svg);
    put(i.files.png, (await diagramPng(i)).data);
    put(i.files.tex, i.tex);
    put(i.files.caption, `# Figure ${i.number}.\n\n${i.caption.text}\n\n**Alt text:** ${i.caption.alt}\n\n**Size:** ${Math.round(i.widthMm * 10) / 10} × ${Math.round(i.heightMm * 10) / 10} mm, ${i.fit.column} column, ${i.fit.direction === "LR" ? "left to right" : "top to bottom"}${i.fit.rows > 1 ? `, ${i.fit.rows} rows` : ""}; labels ${Math.round(i.fit.labelPt * 10) / 10} pt, smallest text ${Math.round(i.fit.minTextPt * 10) / 10} pt. Theme: ${i.theme.label}.\n`);
  }
  return written;
}

// ---------- the gallery ----------

export interface GalleryCell {
  theme: DiagramThemeId;
  direction: Dir;
  item: DiagramItem;
}

/** Every theme in both directions for one diagram. */
export async function galleryCells(spec: DiagramSpec, ctx: DiagramBuildContext = {}): Promise<GalleryCell[]> {
  const cells: GalleryCell[] = [];
  for (const theme of DIAGRAM_THEMES) for (const direction of ["LR", "TB"] as Dir[]) cells.push({ theme, direction, item: await buildDiagramItem({ ...spec, theme }, 1, ctx, { theme, direction }) });
  return cells;
}

const CSS = `
:root{color-scheme:light}
body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;background:#f3f4f7;color:#1d2433;line-height:1.45}
header{padding:28px 32px 8px}
h1{font-size:1.5rem;margin:0 0 4px}
header p{margin:4px 0;color:#53607a;max-width:820px}
section{padding:8px 32px 28px}
h2{font-size:1.15rem;margin:22px 0 4px}
.tools{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin:10px 0 4px;font-size:.9rem}
.tools label{display:flex;gap:6px;align-items:center}
.theme{margin:16px 0 4px;display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.theme h3{margin:0;font-size:1rem}
.theme p{margin:0;color:#53607a;font-size:.88rem;max-width:760px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:14px}
.cell{background:#fff;border:1px solid #dfe3ec;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
.cell .art{display:flex;justify-content:center;align-items:center;overflow:auto}
.cell svg{max-width:100%;height:auto;display:block}
.meta{display:flex;justify-content:space-between;gap:8px;font-size:.8rem;color:#53607a;align-items:center;flex-wrap:wrap}
code{background:#eef0f5;padding:2px 6px;border-radius:5px;font-size:.78rem}
button{font:inherit;font-size:.8rem;border:1px solid #c9d0de;background:#fff;border-radius:6px;padding:3px 9px;cursor:pointer}
button:hover{background:#eef3ff}
.issues{font-size:.78rem;color:#8a4b00}
body.grey .art{filter:grayscale(1)}
body.protan .art{filter:url(#protan)}
body.deutan .art{filter:url(#deutan)}
body.tritan .art{filter:url(#tritan)}
`;

const FILTERS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<filter id="protan" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix" values="0.152286 1.052583 -0.204868 0 0 0.114503 0.786281 0.099216 0 0 -0.003882 -0.048116 1.051998 0 0 0 0 0 1 0"/></filter>
<filter id="deutan" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix" values="0.367322 0.860646 -0.227968 0 0 0.280085 0.672501 0.047413 0 0 -0.01182 0.04294 0.968881 0 0 0 0 0 1 0"/></filter>
<filter id="tritan" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix" values="1.255528 -0.076749 -0.178779 0 0 -0.078411 0.930809 0.147602 0 0 0.004733 0.691367 0.3039 0 0 0 0 0 1 0"/></filter>
</defs></svg>`;

const SCRIPT = `
const sel=document.getElementById('vision');
sel.addEventListener('change',()=>{document.body.className=sel.value});
document.querySelectorAll('button[data-cmd]').forEach(b=>b.addEventListener('click',()=>{
  const c=b.getAttribute('data-cmd');
  (navigator.clipboard?navigator.clipboard.writeText(c):Promise.reject()).then(()=>{b.textContent='Copied'},()=>{window.prompt('Run this command:',c)});
}));`;

/** One page with the researcher's diagrams in every theme and both directions, to pick from. */
export async function galleryHtml(specs: DiagramSpec[], o: { title: string; ctx?: DiagramBuildContext; command?: (id: string, theme: string, direction: string) => string }): Promise<string> {
  const command = o.command ?? ((id, theme, dir) => `urt diagram theme ${id} ${theme} ${dir}`);
  const sections: string[] = [];
  for (const spec of specs) {
    const cells = await galleryCells(spec, o.ctx);
    const blocks: string[] = [];
    for (const theme of DIAGRAM_THEMES) {
      const t = THEMES[theme];
      const mine = cells.filter((c) => c.theme === theme);
      blocks.push(`<div class="theme"><h3>${esc(t.label)}${spec.theme === theme ? " (chosen)" : ""}</h3><p>${esc(t.blurb)}</p></div><div class="grid">${mine
        .map((c) => {
          const bad = c.item.issues.filter((i) => i.severity !== "info");
          return `<div class="cell"><div class="art">${c.item.svg}</div><div class="meta"><span>${c.direction === "LR" ? "Left to right" : "Top to bottom"} · ${esc(c.item.fit.column)} column · ${Math.round(c.item.widthMm)} × ${Math.round(c.item.heightMm)} mm · labels ${Math.round(c.item.fit.labelPt * 10) / 10} pt</span><span><button data-cmd="${esc(command(spec.id, theme, c.direction))}">Copy “use this” command</button></span></div>${bad.length ? `<div class="issues">${bad.map((i) => `${esc(i.rule)} ${esc(i.message)}`).join("<br>")}</div>` : ""}</div>`;
        })
        .join("")}</div>`);
    }
    sections.push(`<section><h2>${esc(spec.title ?? spec.id)} <code>${esc(spec.id)}</code></h2>${blocks.join("")}</section>`);
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}: diagram gallery</title><style>${CSS}</style></head><body>${FILTERS}
<header><h1>${esc(o.title)}: diagram gallery</h1><p>Your diagram in every theme and both directions, drawn at the size it will have in the paper. Pick one, then run its command to save the theme in the spec. Code drew every picture; no image generator was used.</p>
<div class="tools"><label>Preview as <select id="vision"><option value="">normal vision</option><option value="grey">greyscale (black-and-white print)</option><option value="protan">protanopia</option><option value="deutan">deuteranopia</option><option value="tritan">tritanopia</option></select></label></div></header>
${sections.join("\n")}<script>${SCRIPT}</script></body></html>
`;
}

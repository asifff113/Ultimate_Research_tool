// CSV and Markdown of the three results. Each part says what it is and keeps stated and inferred gaps apart.

import { csvCell } from "../library/export.ts";
import type { Library } from "../library/index.ts";
import type { Matrix } from "../matrix/model.ts";
import type { ContradictionResult } from "./contradictions.ts";
import type { Grid } from "./grid.ts";
import { gapWorkLabel, gapScopeOf, type WorkInfos } from "./model.ts";
import { STATED_LABEL, groupByTheme, type StatedItem } from "./stated.ts";

/** The works of a matrix as the gap finder needs them, from the library. */
export function workInfos(lib: Library, m: Matrix): WorkInfos {
  const out: WorkInfos = {};
  for (const id of m.works) {
    const w = lib.getWork(id);
    out[id] = { id, title: w?.title ?? "(removed work)", authors: w?.authors ?? [], year: w?.year ?? "" };
  }
  return out;
}

const csv = (rows: (string | number)[][]) => `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
const titles = (ws: number[], works: WorkInfos) => ws.map((w) => works[w]?.title ?? `work ${w}`).join("; ");
const pipe = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

/** Every cell of the grid: its values, its count, and the works in it. "gap" marks cells with zero or one study in the matrix. */
export function gridCsv(g: Grid, works: WorkInfos): string {
  return csv([
    [...g.axes.map((a) => a.name), "studies in the matrix", "candidate gap (0 or 1)", "works"],
    ...g.cells.map((c) => [...c.labels, c.count, c.count <= 1 ? "yes" : "", titles(c.works, works)]),
    [],
    ["Unknown (not counted in any cell)", "", "", ""],
    ...g.unknown.map((u) => [works[u.workId]?.title ?? `work ${u.workId}`, u.missing.map((x) => `${x.axis}: ${x.reason}`).join("; ")]),
  ]);
}

export function statedCsv(items: StatedItem[], works: WorkInfos): string {
  return csv([
    ["list", "theme", "kind", "work", "sentence", "quote", "section", "page", "origin", "status"],
    ...items.map((i) => [STATED_LABEL, i.theme, i.kind, works[i.workId]?.title ?? `work ${i.workId}`, i.text, i.quote, i.section, i.page || "", i.origin === "column" ? `matrix column: ${i.column}` : "quoted by a model, checked against the paper", i.status]),
  ]);
}

export function contradictionsCsv(r: ContradictionResult, works: WorkInfos): string {
  return csv([
    ["population", "outcome", "kind", "work A", "effect A", "quote A", "work B", "effect B", "quote B"],
    ...r.groups.flatMap((g) => g.pairs.map((p) => [g.population, g.outcome, p.kind, works[p.a.workId]?.title ?? "", p.a.effect, p.a.quote, works[p.b.workId]?.title ?? "", p.b.effect, p.b.quote])),
  ]);
}

export interface GapsReport {
  grid?: Grid;
  stated?: StatedItem[];
  contradictions?: ContradictionResult;
}

/** One document with the parts that were asked for, each under its own heading. The stated list is never mixed into the grid's gaps. */
export function gapsMarkdown(m: Matrix, works: WorkInfos, r: GapsReport): string {
  const out = [`# Gaps in ${gapScopeOf(m)}: ${m.title}`, "", "Everything below is about the papers in this matrix only. It does not say what has or has not been studied elsewhere.", ""];
  if (r.grid) {
    const g = r.grid;
    out.push(`## Gaps shown by the grid (inferred from your matrix)`, "", g.coverage, "", `Axes: ${g.axes.map((a) => a.name).join(" × ")}`, "");
    if (!g.gaps.length) out.push("No cell holds zero or one study.", "");
    for (const x of g.gaps) {
      out.push(`- ${x.text}`);
      for (const a of x.along) out.push(`  - ${a.axis} = ${a.value}: ${a.works.length} paper${a.works.length === 1 ? "" : "s"} (${pipe(titles(a.works, works)) || "none"})`);
      if (x.count === 1) out.push(`  - the one study: ${pipe(titles(x.works, works))}`);
      if (x.mightFill.length) out.push(`  - might fill it (a value is unknown): ${pipe(titles(x.mightFill, works))}`);
    }
    out.push("");
    if (g.unknown.length) {
      out.push("### Unknown (not counted)", "");
      for (const u of g.unknown) out.push(`- ${pipe(gapWorkLabel(works[u.workId], u.workId))}: ${u.missing.map((x) => `${x.axis} ${x.reason}`).join("; ")}`);
      out.push("");
    }
  }
  if (r.stated) {
    out.push(`## ${STATED_LABEL} (limitations and future work, in the authors' words)`, "");
    if (!r.stated.length) out.push("None in the matrix.", "");
    for (const grp of groupByTheme(r.stated)) {
      out.push(`### ${grp.theme}`, "");
      for (const i of grp.items) out.push(`- ${i.kind}: ${i.text}${i.quote ? `\n  > "${i.quote}"` : "\n  (typed by you; no quote)"}\n  _${pipe(gapWorkLabel(works[i.workId], i.workId))}${i.section ? `, ${i.section}` : ""}${i.page ? `, page ${i.page}` : ""}_`);
      out.push("");
    }
  }
  if (r.contradictions) {
    const c = r.contradictions;
    out.push("## Papers that point different ways (found by rule from your matrix)", "", c.coverage, "");
    for (const g of c.groups.filter((x) => x.pairs.length)) {
      out.push(`### ${g.population} × ${g.outcome}`, "");
      for (const p of g.pairs) {
        out.push(`- ${p.kind}: ${p.text}`);
        for (const s of [p.a, p.b]) out.push(`  - ${pipe(gapWorkLabel(works[s.workId], s.workId))}: ${pipe(s.effect)}${s.quote ? ` > "${s.quote}"` : ""}`);
      }
      out.push("");
    }
  }
  return `${out.join("\n")}\n`;
}

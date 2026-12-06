// Checks that connect figures and tables to the text. Kept apart from check.ts; check.ts only calls figureFlags().

import type { Project } from "./project.ts";
import type { Draft } from "./writer.ts";
import type { Flag, Severity } from "./check.ts";
import { renderRefs } from "./refs.ts";
import { loadFigureSpecs } from "./figures.ts";
import { validateAll } from "./figure-rules.ts";
import { figuresCited } from "./figure-export.ts";
import { loadDiagramSpecs } from "./diagram.ts";
import { checkDiagramSpec } from "./diagram-checks.ts";
import { ledgerClaims } from "./diagram-plan.ts";

export const FIGURE_CHECK_RULES: Record<string, { title: string; severity: Severity; explain?: string }> = {
  URT401: { title: "Figure never cited in the text", severity: "warning", explain: "Every figure needs a sentence that points to it: write [fig:id] (shown as 'Figure N') or 'Figure N'." },
  URT402: { title: "Table never cited in the text", severity: "info", explain: "None of the table's values is used in the text, and no sentence names the table." },
  URT403: { title: "Numbers a figure shows are listed again in the text", severity: "info", explain: "A paragraph that gives this many values from one figure repeats what the reader can see; say what the figure shows and give only the comparison that matters." },
  URT404: { title: "Figure problem found before drawing", severity: "warning", explain: "The figure validator's finding (FIG001-FIG017, listed in docs/FIGURES.md). Errors mean the figure was not drawn." },
  URT405: { title: "Diagram problem found before drawing", severity: "warning", explain: "The diagram checker's finding (DGM101-DGM118, listed in docs/DIAGRAMS.md): an arrow to a missing step, a step the notes never state, colours that look alike. Errors mean the diagram was not drawn." },
};

/** A paragraph that lists this many values already shown in one figure is flagged. */
export const FIGURE_RELIST_MIN = 4;

const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function figureFlags(p: Project, draft: Draft): Flag[] {
  const flags: Flag[] = [];
  const parts = [{ heading: "Abstract", text: draft.abstract }, ...draft.sections];
  const paragraphs = parts.flatMap((part) => part.text.split(/\n\s*\n/).map((text, i) => ({ heading: part.heading, n: i + 1, text })));
  const all = paragraphs.map((x) => x.text).join("\n\n");
  const { specs, issues: fileIssues } = loadFigureSpecs(p.dir);
  const push = (rule: string, section: string, paragraph: number, excerpt: string, message: string, fix?: string, severity?: Severity) =>
    flags.push({ rule, severity: severity ?? FIGURE_CHECK_RULES[rule]!.severity, section, paragraph, excerpt: clip(excerpt), message, fix });

  // Tables: a value used anywhere, or the table named.
  const used = new Set<string>();
  const tableOf = new Map([...p.cells].map(([ref, c]) => [ref, c.table]));
  for (const m of renderRefs(all, p.cells).uses) for (const r of m.refs) used.add(tableOf.get(r) ?? "");
  const tableNumbers = new Set([...all.matchAll(/\bTables?\s+(\d+)/gi)].map((m) => Number(m[1])));
  if (all.trim()) {
    p.tables.forEach((t, i) => {
      const named = new RegExp(`\\btable\\s+(?:["“]?${t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["”]?)\\b`, "i").test(all);
      if (!used.has(t.name) && !named && !tableNumbers.has(i + 1)) push("URT402", "Tables", 0, `results/${t.name}.csv`, `Table "${t.name}" is never cited: no value of it is used in the text and no sentence mentions it.`, "Use its numbers with {{reference}}s, or leave it out of the paper's data.");
    });
  }

  // Diagrams are numbered first, so a typed "Figure 2" counts them before the charts.
  const diagrams = loadDiagramSpecs(p.dir);
  const ledger = ledgerClaims(p.dir);
  for (const d of diagrams.specs) {
    for (const issue of checkDiagramSpec(d, { dir: p.dir, ledger }).filter((i) => i.severity !== "info")) push("URT405", "Figures", 0, d.id, `${issue.rule}: ${issue.message}`, issue.fix, issue.severity);
  }
  for (const issue of diagrams.issues) push("URT405", "Figures", 0, "diagrams.json", `${issue.rule}: ${issue.message}`, issue.fix, issue.severity);
  if (!specs.length && !fileIssues.length && !diagrams.specs.length && !diagrams.issues.length) return flags;
  const numbered = [...diagrams.specs, ...specs];
  const cited = figuresCited(all, numbered);
  for (const d of diagrams.specs) if (!cited.has(d.id)) push("URT401", "Figures", 0, d.title ?? d.id, `Diagram "${d.id}" is never cited in the text.`, `Add [fig:${d.id}] where the text describes the method.`);
  const results = validateAll(p, specs);
  for (const spec of specs) {
    const r = results.get(spec.id)!;
    for (const issue of r.issues.filter((i) => i.severity !== "info")) push("URT404", "Figures", 0, spec.id, `${issue.rule}: ${issue.message}`, issue.fix, issue.severity);
    if (!cited.has(spec.id)) push("URT401", "Figures", 0, spec.title ?? spec.id, `Figure "${spec.id}" is never cited in the text.`, `Add [fig:${spec.id}] where the text discusses it.`);
    const shown = new Set(r.data?.shownRefs ?? []);
    if (!shown.size) continue;
    const number = diagrams.specs.length + specs.indexOf(spec) + 1;
    for (const para of paragraphs) {
      const hits = new Set<string>();
      for (const u of renderRefs(para.text, p.cells).uses) for (const ref of u.refs) if (shown.has(ref)) hits.add(ref);
      if (hits.size >= FIGURE_RELIST_MIN) push("URT403", para.heading, para.n, para.text, `This paragraph gives ${hits.size} values that Figure ${number} (${spec.id}) already shows.`, "Say what the figure shows and keep only the one or two comparisons that carry the argument.");
    }
  }
  for (const issue of fileIssues) push("URT404", "Figures", 0, "figures.json", `${issue.rule}: ${issue.message}`, issue.fix, issue.severity);
  return flags;
}

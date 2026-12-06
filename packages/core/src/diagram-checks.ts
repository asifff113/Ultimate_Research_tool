// Checks on a diagram: structure and claims before drawing, geometry and text size after.
// Errors stop a diagram from being drawn into the paper only when it cannot be drawn truthfully (an edge to a node
// that does not exist, overlapping nodes); everything else is shown to the researcher with the fix.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { type DiagramIssue, type DiagramSpec, bodies, diagramIssue, solidCycle } from "./diagram.ts";
import { hasIcon, matchIcon } from "./diagram-icons.ts";
import type { Layout } from "./diagram-layout.ts";
import { type DiagramTheme, findTheme, paletteReport } from "./diagram-themes.ts";
import { stageRoles } from "./diagram-layout.ts";
import { fontsOf } from "./diagram-shapes.ts";
import { parseRich } from "./diagram-rich.ts";

/** What the checks know about the project: its folder (for pictures) and the ledger's claims (for DGM104-106). */
export interface DiagramContext {
  dir?: string;
  ledger?: { claims: { id: string; type: string }[] };
}

/** Text below this size at the figure's width is flagged (points). */
export const MIN_TEXT_PT = 6;

const MAX_NODES_PER_ROW = 7;
const MAX_COLOURS = 4;

export function checkDiagramSpec(spec: DiagramSpec, ctx: DiagramContext = {}): DiagramIssue[] {
  if (spec.panels.length) {
    // a multi-panel figure: each panel is checked as a diagram of its own, and the messages say which one
    const out: DiagramIssue[] = [];
    const zoomOk = new Set(spec.panels.map((p) => p.id));
    for (const z of spec.zoom) if (!zoomOk.has(z.panel) || !zoomOk.has(z.to)) out.push(diagramIssue("DGM101", `Zoom from "${z.panel}" to "${z.to}": a panel of that name does not exist.`, "Name two panels of the figure.", spec.id));
    for (const z of spec.zoom) if (!spec.panels.find((p) => p.id === z.panel)?.nodes.some((n) => n.id === z.node)) out.push(diagramIssue("DGM101", `Zoom: panel "${z.panel}" has no node "${z.node}".`, "Name a node of the source panel.", spec.id));
    for (const [i, sub] of bodies(spec).entries()) for (const x of checkDiagramSpec({ ...sub, theme: spec.theme }, ctx)) out.push({ ...x, message: `Panel (${String.fromCharCode(97 + i)}): ${x.message}`, diagram: spec.id });
    const dup = spec.panels.map((p) => p.id).filter((id, i, a) => a.indexOf(id) !== i);
    for (const id of new Set(dup)) out.push(diagramIssue("DGM102", `Two panels are called "${id}".`, "Give each panel its own id.", spec.id));
    return out;
  }
  const out: DiagramIssue[] = [];
  const add = (rule: string, message: string, fix?: string) => out.push(diagramIssue(rule, message, fix, spec.id));
  const ids = new Set<string>();
  for (const n of spec.nodes) {
    if (ids.has(n.id)) add("DGM102", `Two nodes are called "${n.id}".`, "Give each node its own id.");
    ids.add(n.id);
  }
  const stages = new Set(spec.stages.map((s) => s.id));
  const claims = ctx.ledger ? new Map(ctx.ledger.claims.map((c) => [c.id, c.type])) : undefined;
  const claimRule = (what: string, claimIds: string[]) => {
    if (!claimIds.length) return false;
    if (!claims) return true;
    for (const c of claimIds) {
      const type = claims.get(c);
      if (type === undefined) add("DGM106", `${what} cites claim "${c}", which is not in the ledger.`, "Use an id from .urt/ledger.json (urt ledger).");
      else if (type !== "method") add("DGM106", `${what} cites claim "${c}", which is a ${type} claim, not a method claim.`, "A diagram shows the method: cite the claim that states this component or connection.");
    }
    return true;
  };

  for (const n of spec.nodes) {
    if (n.stage && !stages.has(n.stage)) add("DGM103", `Node "${n.id}" is in stage "${n.stage}", which does not exist.`, "Add the stage or remove it from the node.");
    if (!claimRule(`Node "${n.id}"`, n.claimIds)) {
      const sev = ctx.ledger ? undefined : "info";
      out.push({ ...diagramIssue("DGM104", `Node "${n.id}" (${n.label}) cites no ledger claim${ctx.ledger ? "" : " (there is no ledger yet)"}.`, "Add the id of the method claim that states it, or remove the node: a diagram should not show what the notes never say.", spec.id), ...(sev ? { severity: sev } : {}) });
    }
    if (n.shape === "thumbnail" && (!n.image || !ctx.dir || !existsSync(resolve(ctx.dir, n.image)))) add("DGM112", `Node "${n.id}" is a thumbnail but its picture ${n.image ? `"${n.image}" is not in the project folder` : "is not named"}.`, "Put the PNG, JPEG or SVG in the project folder and set `image` to its path.");
    if (n.icon && !hasIcon(n.icon)) {
      const m = matchIcon(n.icon);
      add("DGM113", `Icon "${n.icon}" of node "${n.id}" is not in the vocabulary${m ? `; "${m.id}" is drawn instead` : "; no icon is drawn"}.`, "See `urt diagram icons` for the ids.");
    }
    if (n.color && !spec.key.some((k) => k.color === n.color)) add("DGM118", `Node "${n.id}" uses the colour ${n.color} but the key does not say what it means.`, `Add {"color": "${n.color}", "text": "…"} to "key".`);
  }
  const touched = new Set<string>();
  const outDeg = new Map<string, number>();
  const inDeg = new Map<string, number>();
  for (const e of spec.edges) {
    const name = `Edge ${e.from} → ${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to)) {
      add("DGM101", `${name}: ${!ids.has(e.from) ? `"${e.from}"` : `"${e.to}"`} is not a node.`, "Add the node or remove the edge.");
      continue;
    }
    touched.add(e.from);
    touched.add(e.to);
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
    if (!claimRule(name, e.claimIds)) {
      const sev = ctx.ledger ? undefined : "info";
      out.push({ ...diagramIssue("DGM105", `${name} cites no ledger claim${ctx.ledger ? "" : " (there is no ledger yet)"}.`, "Add the id of the method claim that states this data flow.", spec.id), ...(sev ? { severity: sev } : {}) });
    }
  }
  for (const e of spec.edges) {
    if (e.label || !ids.has(e.from) || !ids.has(e.to)) continue;
    if (e.style === "feedback") add("DGM109", `The feedback edge ${e.from} → ${e.to} has no label.`, "Say what returns, for example 'gradient' or 'critique'.");
    else if ((outDeg.get(e.from) ?? 0) > 1 || (inDeg.get(e.to) ?? 0) > 1) add("DGM109", `${e.from} → ${e.to} joins a branch or merge and has no label.`, "A short label says what travels along it.");
  }
  if (spec.nodes.length > 1 && spec.edges.length) for (const n of spec.nodes) if (!touched.has(n.id)) add("DGM116", `Node "${n.id}" has no edge.`, "Connect it, or remove it.");
  const cyc = solidCycle(spec);
  if (cyc.length) add("DGM117", `Nodes ${cyc.join(", ")} form a loop of ordinary arrows.`, 'Mark the arrow that returns to an earlier step with "style": "feedback".');

  // DGM119: a character the theme's font lacks would be drawn as a blank
  const theme = findTheme(spec.theme);
  const face = fontsOf(theme).regular;
  const missing = (text: string | number | undefined) => {
    const bad = new Set<string>();
    for (const r of parseRich(String(text ?? ""))) for (const ch of r.t) if (!/\s/.test(ch) && !face.has(ch)) bad.add(ch);
    return [...bad];
  };
  const textOf = (n: DiagramSpec["nodes"][number]) => [n.label, n.sub, n.body, n.n, n.repeat, ...(n.items ?? []), ...(n.turns ?? []).map((t) => t.text), ...(n.callouts ?? [])];
  for (const n of spec.nodes) {
    const bad = [...new Set(textOf(n).flatMap(missing))];
    if (bad.length) add("DGM119", `Node "${n.id}" uses ${bad.map((c) => `"${c}"`).join(", ")}, which the ${theme.label} theme's font does not have.`, "Spell it out or use a plain character (for example 'd' for a derivative, '<=' for at most).");
  }
  for (const e of spec.edges) {
    const bad = missing(e.label);
    if (bad.length) add("DGM119", `The label of ${e.from} → ${e.to} uses ${bad.map((c) => `"${c}"`).join(", ")}, which the ${theme.label} theme's font does not have.`, "Spell it out or use a plain character.");
  }
  for (const st of spec.stages) {
    const bad = missing(st.title);
    if (bad.length) add("DGM119", `The title of stage "${st.id}" uses ${bad.map((c) => `"${c}"`).join(", ")}, which the ${theme.label} theme's font does not have.`, "Use a plain character.");
  }

  const colours = new Set<string>([...spec.nodes.flatMap((n) => (n.color ? [n.color] : [])), ...spec.stages.map((s, i) => s.color ?? stageRoles[i % stageRoles.length]!)]);
  if (colours.size > MAX_COLOURS) add("DGM114", `The diagram uses ${colours.size} colours; more than ${MAX_COLOURS} is hard to keep apart.`, "Give some stages the same colour, or use one theme colour and numbered headings.");
  out.push(...colourIssues(spec, theme));
  return out;
}

/** DGM110: colours that carry meaning (a node colour) but look alike for some readers. Stage colours are not checked: stages are numbered and titled. */
function colourIssues(spec: DiagramSpec, theme: DiagramTheme): DiagramIssue[] {
  const meaningful = [...new Set(spec.nodes.flatMap((n) => (n.color ? [n.color] : [])))];
  const rep = paletteReport(theme, meaningful);
  const out: DiagramIssue[] = [];
  const seen = new Set<string>();
  for (const a of rep.alike) {
    const key = `${a.a}/${a.b}`;
    if (seen.has(key) || a.vision === "normal") continue;
    seen.add(key);
    const carries = meaningful.includes(a.a) && meaningful.includes(a.b);
    if (!carries) continue; // stages are numbered and titled: their colour is only grouping
    const who = a.vision === "greyscale" ? "in greyscale" : `for readers with ${a.vision}`;
    out.push(diagramIssue("DGM110", `The colours ${a.a} and ${a.b} look alike ${who} in the ${theme.label} theme.`, "Change one of them, or tell them apart another way (a badge, a label).", spec.id));
  }
  return out;
}

export function checkDiagramLayout(spec: DiagramSpec, layout: Layout, minTextPt: number): DiagramIssue[] {
  const out: DiagramIssue[] = [];
  const add = (rule: string, message: string, fix?: string) => out.push(diagramIssue(rule, message, fix, spec.id));
  for (const o of layout.overlaps) add("DGM107", `Overlap: ${o}.`, "Shorten a label, or give the nodes more room (a different direction or fewer rows).");
  if (minTextPt < MIN_TEXT_PT) add("DGM108", `The smallest text is ${Math.round(minTextPt * 10) / 10} pt at this width; journals read below ${MIN_TEXT_PT} pt as too small.`, "Use the double column, split the pipeline in two diagrams, or shorten labels.");
  const perRow = spec.nodes.length / layout.rows;
  if (perRow > MAX_NODES_PER_ROW) add("DGM114", `About ${Math.round(perRow)} nodes per row; more than ${MAX_NODES_PER_ROW} is hard to read.`, "Group steps, or split the diagram.");
  return out;
}

// What leaves the tool: a traffic-light table and a summary bar chart (SVG), a CSV, and the methods sentence.
// Only judgements that stand are drawn: a domain still waiting for confirmed answers is shown as pending.

import { csvCell } from "../library/export.ts";
import type { Library } from "../library/index.ts";
import { evaluateAssessment, type AssessmentEval } from "./algorithm.ts";
import { questionKey, type Assessment, type ToolDef } from "./model.ts";
import { loadTool, variantOf } from "./tools.ts";
import { el, esc, luminance } from "../svg.ts";

/** Text on a coloured shape: dark on light colours (yellow), white on dark ones. */
const ink = (bg: string) => (bg === "#d0d0d0" || luminance(bg) > 0.35 ? "#222" : "#fff");

export interface ChartRow {
  label: string;
  /** A level id per domain, in the tool's order; null while pending. */
  domains: (string | null)[];
  overall: string | null;
}

const authorsOf = (a: string[]) => (a.length > 2 ? `${a[0]} et al.` : a.join(" and "));

/** A label for a study in a chart: authors and year, else the title. */
export function robWorkLabel(lib: Library, a: Assessment): string {
  const w = lib.getWork(a.workId);
  if (!w) return `work ${a.workId}`;
  const who = authorsOf(w.authors) || w.title;
  return `${who}${w.year ? ` ${w.year}` : ""}${a.outcome ? ` (${a.outcome})` : ""}`;
}

export function chartRows(lib: Library, assessments: Assessment[]): { tool: ToolDef; rows: ChartRow[]; evals: AssessmentEval[] } {
  const tools = new Set(assessments.map((a) => a.tool));
  if (tools.size !== 1) throw new Error("A chart shows assessments made with one tool. Choose assessments of one tool.");
  const tool = loadTool([...tools][0]!);
  const evals = assessments.map((a) => evaluateAssessment(tool, a));
  const rows = assessments.map((a, i) => ({ label: robWorkLabel(lib, a), domains: evals[i]!.domains.map((d) => d.level), overall: evals[i]!.overall.level }));
  return { tool, rows, evals };
}

const FONT = "font-family=\"system-ui, Segoe UI, Arial, sans-serif\"";
const PENDING = "#d0d0d0";

function legend(tool: ToolDef, x: number, y: number): string {
  let cx = x;
  const items = [...tool.levels.map((l) => ({ label: l.short, color: l.color, symbol: l.symbol })), { label: "Pending", color: PENDING, symbol: "?" }];
  return items
    .map((l) => {
      const out = el("circle", { cx: cx + 8, cy: y, r: 8, fill: l.color }) + el("text", { x: cx + 8, y: y + 4, "text-anchor": "middle", "font-size": 11, fill: ink(l.color), "font-weight": "bold" }, esc(l.symbol)) + el("text", { x: cx + 22, y: y + 4, "font-size": 12, fill: "#222" }, esc(l.label));
      cx += 40 + l.label.length * 6.5;
      return out;
    })
    .join("");
}

/** The traffic-light plot: one row per study, one column per domain and one for the overall judgement. */
export function trafficLightSvg(tool: ToolDef, rows: ChartRow[]): string {
  const labelW = Math.min(360, Math.max(120, ...rows.map((r) => r.label.length * 6.6 + 12)));
  const col = 54;
  const head = 44;
  const rowH = 30;
  const cols = tool.domains.length + 1;
  const width = labelW + cols * col + 16;
  const height = head + rows.length * rowH + 46;
  const level = (id: string | null) => (id ? tool.levels.find((l) => l.id === id) : undefined);
  const parts: string[] = [];
  tool.domains.forEach((d, i) => parts.push(el("text", { x: labelW + i * col + col / 2, y: head - 12, "text-anchor": "middle", "font-size": 12, "font-weight": "bold", fill: "#222" }, `D${i + 1}`)));
  parts.push(el("text", { x: labelW + tool.domains.length * col + col / 2, y: head - 12, "text-anchor": "middle", "font-size": 12, "font-weight": "bold", fill: "#222" }, "Overall"));
  rows.forEach((r, ri) => {
    const y = head + ri * rowH + rowH / 2;
    parts.push(el("text", { x: labelW - 8, y: y + 4, "text-anchor": "end", "font-size": 12, fill: "#222" }, esc(r.label)));
    [...r.domains, r.overall].forEach((id, ci) => {
      const l = level(id);
      const x = labelW + ci * col + col / 2;
      parts.push(el("circle", { cx: x, cy: y, r: 11, fill: l?.color ?? PENDING }));
      parts.push(el("text", { x, y: y + 4, "text-anchor": "middle", "font-size": 12, "font-weight": "bold", fill: ink(l?.color ?? PENDING) }, esc(l?.symbol ?? "?")));
    });
  });
  parts.push(legend(tool, 8, height - 22));
  const title = `<title>Risk of bias (${esc(tool.name)}): traffic-light plot</title>`;
  const desc = `<desc>${tool.domains.map((d, i) => `D${i + 1}: ${esc(d.name)}`).join("; ")}</desc>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" ${FONT}>${title}${desc}<rect width="${width}" height="${height}" fill="#fff"/>${parts.join("")}</svg>`;
}

/** The summary bar chart: for each domain and the overall judgement, the share of studies at each level. */
export function summaryBarSvg(tool: ToolDef, rows: ChartRow[]): string {
  const labelW = 250;
  const barW = 420;
  const rowH = 30;
  const top = 12;
  const width = labelW + barW + 24;
  const names = [...tool.domains.map((d, i) => `D${i + 1}: ${d.name}`), "Overall risk of bias"];
  const height = top + names.length * rowH + 52;
  const parts: string[] = [];
  names.forEach((name, i) => {
    const values = rows.map((r) => (i < tool.domains.length ? r.domains[i]! : r.overall));
    const y = top + i * rowH;
    parts.push(el("text", { x: labelW - 8, y: y + 17, "text-anchor": "end", "font-size": 12, fill: "#222" }, esc(name.length > 40 ? `${name.slice(0, 39)}…` : name)));
    let x = labelW;
    const total = values.length || 1;
    for (const l of [...tool.levels, { id: "", short: "Pending", color: PENDING, symbol: "" }]) {
      const n = values.filter((v) => (l.id ? v === l.id : v === null)).length;
      if (!n) continue;
      const w = (n / total) * barW;
      parts.push(el("rect", { x, y: y + 4, width: w, height: rowH - 10, fill: l.color }, `<title>${esc(l.short)}: ${n} of ${total}</title>`));
      if (w > 26) parts.push(el("text", { x: x + w / 2, y: y + 19, "text-anchor": "middle", "font-size": 11, fill: ink(l.color) }, `${Math.round((n / total) * 100)}%`));
      x += w;
    }
  });
  parts.push(legend(tool, 8, height - 22));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" ${FONT}><title>Risk of bias (${esc(tool.name)}): summary</title><rect width="${width}" height="${height}" fill="#fff"/>${parts.join("")}</svg>`;
}

/** One row per assessment: the study, each domain's judgement with the answers behind it, the overall judgement. */
export function robCsv(lib: Library, assessments: Assessment[]): string {
  const tool = loadTool(assessments[0]?.tool ?? "rob2");
  if (assessments.some((a) => a.tool !== tool.id)) throw new Error("A CSV holds assessments made with one tool.");
  const lab = (id: string | null) => (id ? (tool.levels.find((l) => l.id === id)?.label ?? id) : "pending");
  const head = ["work_id", "title", "year", "doi", "outcome", "reviewer", "tool", "finished", ...tool.domains.flatMap((d, i) => [`D${i + 1} ${d.name}`, `D${i + 1} answers`, `D${i + 1} note`]), "overall", "overall reason", "note"];
  const rows = assessments.map((a) => {
    const w = lib.getWork(a.workId);
    const e = evaluateAssessment(tool, a);
    const cells = e.domains.flatMap((d) => {
      const v = variantOf(tool, d.domain, a.variants);
      const answers = v.questions
        .map((q) => {
          const c = a.answers[questionKey(d.domain, v.id, q.id)]?.confirmed;
          return c ? `${q.id}=${c.value}` : "";
        })
        .filter(Boolean)
        .join("; ");
      return [`${lab(d.level)}${d.override ? " (set by reviewer)" : ""}`, answers, a.domainNotes[d.domain] ?? ""];
    });
    return [a.workId, w?.title ?? "(removed work)", w?.year ?? "", w?.doi ?? "", a.outcome, a.reviewer, tool.name, a.finished ? "yes" : "no", ...cells, `${lab(e.overall.level)}${e.overall.override ? " (set by reviewer)" : ""}`, e.overall.override?.reason ?? "", a.note];
  });
  return `${[head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/** A sentence for the methods section, naming the tool, its version and how the answers were made. */
export function methodsSentence(assessments: Assessment[], appVersion: string): string {
  if (!assessments.length) return "";
  const tool = loadTool(assessments[0]!.tool);
  const studies = new Set(assessments.map((a) => a.workId)).size;
  const reviewers = new Set(assessments.map((a) => a.reviewer)).size;
  const models = [...new Set(assessments.map((a) => a.model).filter(Boolean))];
  const confirmedFrom = assessments.flatMap((a) => Object.values(a.answers).map((x) => x.confirmed?.from)).filter(Boolean);
  const fromModel = confirmedFrom.filter((f) => f === "suggestion").length;
  const parts = [`Risk of bias of ${studies} ${studies === 1 ? "study" : "studies"} was assessed with ${tool.fullName} (${tool.name}; ${tool.version}).`, `Domain and overall judgements were computed from the signalling-question answers by the published algorithm, as implemented in Ultimate Research Tool version ${appVersion}.`];
  parts.push(models.length ? `Suggested answers, each with a supporting quote that was checked against the study's text, were pre-filled by ${models.join(", ")} at temperature 0 (${fromModel} of ${confirmedFrom.length} confirmed answers were taken over unchanged from a suggestion); no answer counted until ${reviewers > 1 ? "a reviewer" : "the reviewer"} had confirmed it.` : "All answers were entered by the reviewer.");
  if (reviewers > 1) parts.push(`${reviewers} reviewers assessed each study independently and disagreements were listed for resolution.`);
  const overridden = assessments.reduce((n, a) => n + Object.keys(a.overrides).length, 0);
  if (overridden) parts.push(`${overridden} judgement${overridden === 1 ? " was" : "s were"} set by the reviewers with a stated reason instead of by the algorithm.`);
  return parts.join(" ");
}

// Deterministic checks on a draft. No model needed; every flag explains itself.
// Rules are precision-first: they fire on patterns plus missing specifics, not on single words.

import type { Project } from "./project.ts";
import type { Draft } from "./writer.ts";
import { renderRefs, findStrayNumbers, citationKeys, CITATION_NEEDED, REF_RE, CITE_RE } from "./refs.ts";

export type Severity = "error" | "warning" | "info";

export interface Flag {
  rule: string;
  severity: Severity;
  section: string;
  paragraph: number;
  excerpt: string;
  message: string;
  fix?: string;
}

export const RULES: Record<string, { title: string; severity: Severity }> = {
  URT001: { title: "Invalid data reference", severity: "error" },
  URT002: { title: "Number typed by hand, not linked to your data", severity: "warning" },
  URT003: { title: "Citation needed", severity: "warning" },
  URT004: { title: "Citation key not in refs.bib", severity: "error" },
  URT101: { title: "Vague comparison", severity: "warning" },
  URT102: { title: "Stacked hedges", severity: "warning" },
  URT103: { title: "Filler phrase", severity: "info" },
  URT104: { title: "Generic opener", severity: "info" },
  URT105: { title: "Paragraph ends by restating itself", severity: "info" },
  URT106: { title: "Overused word", severity: "info" },
  URT107: { title: "Unsourced appeal to prior work", severity: "warning" },
  URT108: { title: "Priority claim", severity: "warning" },
  URT109: { title: "Repeated sentence", severity: "warning" },
  URT005: { title: "Internal claim id in the text", severity: "error" },
  URT006: { title: "Unit not supported by your data", severity: "warning" },
};

/** A "%" written after a value whose table column is not a percentage (e.g. a score of 25.9 written as "25.9%"). */
function percentMismatches(p: Project, para: string): string[] {
  const out: string[] = [];
  for (const m of para.matchAll(/\{\{\s*([^{}]+?)\s*\}\}\s*%/g)) {
    const expr = m[1]!;
    if (/pct\(/.test(expr)) continue;
    const refs = expr.match(/[A-Za-z_]\w*(?:\.\w+)+/g) ?? [];
    const cells = refs.map((r) => p.cells.get(r)).filter((c): c is NonNullable<typeof c> => !!c);
    // Metrics usually reported as percentages are fine even when the column header doesn't say "%".
    const pctLike = /%|percent|rate|proportion|share|recall|precision|accuracy|\bacc\b|f1|auc|coverage|agreement/i;
    if (cells.length && cells.every((c) => !/%/.test(c.raw) && !pctLike.test(c.col))) out.push(m[0]);
  }
  return out;
}

const sentences = (para: string) => para.split(/(?<=[.!?])\s+(?=[A-Z[{(])/).filter(Boolean);
const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const HAS_REF = /\{\{[^{}]+\}\}/;
const HAS_CITE = /\[@[^\]]+\]/;
const hasSpecifics = (s: string) => HAS_REF.test(s) ||/\d/.test(s.replace(REF_RE, "")) || /\bp\s*[<=>]/.test(s);

const FILLERS: [RegExp, string][] = [
  [/\bit is (?:worth|important to) not(?:e|ing) that\b/i, "Drop the lead-in and state the point."],
  [/\bplays? an? (?:crucial|vital|pivotal|key|important|central) role\b/i, "Say what it does, e.g. 'X reduces Y'."],
  [/\bin today'?s (?:rapidly )?(?:evolving|changing)\b/i, "Remove; start with the specific problem."],
  [/\bsheds? (?:new )?light on\b/i, "Say what was learned."],
  [/\bpaves? the way\b/i, "Name the concrete next step it enables."],
  [/\bopens? (?:up )?new avenues\b/i, "Name the avenue."],
  [/\ba testament to\b/i, "State the evidence directly."],
  [/\bnot only\b[^.]{3,80}\bbut also\b/i, "Two plain statements usually read better."],
];

const OPENERS = /^(?:in recent years|recently, there has been|over the past (?:few|several) (?:years|decades)|in today'?s|with the (?:rapid )?(?:advent|development|rise) of)\b|\bhas (?:garnered|attracted|received) (?:significant|considerable|increasing|growing|much) (?:attention|interest)\b/i;
const CLOSERS = /^(?:overall|taken together|in summary|collectively|in conclusion|ultimately|these (?:findings|results) (?:highlight|underscore|demonstrate|emphasi[sz]e))\b/i;
const VAGUE = /\b(?:significantly|substantially|greatly|markedly|considerably|dramatically|remarkably|vastly)\s+(?:improv|outperform|reduc|increas|enhanc|better|lower|higher|faster|boost)/i;
const STACKED = /\b(?:may|might|could)\s+(?:potentially|possibly|perhaps|conceivably)\b|\b(?:appears?|seems?)\s+to\s+(?:suggest|indicate)\b|\bpossibly\s+(?:suggest|indicate)/i;
const PRIORITY = /\b(?:the|our) first (?:to|work|study|paper|method|approach|system|controlled|systematic|comprehensive|large-scale|evaluation|comparison|analysis)\b|\bfor the first time\b|\bis the first\b|\bno (?:prior|previous|existing) (?:work|study|studies) ha(?:s|ve)\b/i;
const APPEAL =/\b(?:studies|research|prior work|previous work|literature) (?:has|have) (?:shown|demonstrated|found)\b|\bit is (?:well[- ]known|widely (?:accepted|recognized|believed))\b/i;
const OVERUSED = /\b(delv(?:e|es|ing)|underscor(?:e|es|ed|ing)|showcas(?:e|es|ed|ing)|tapestry|realm|intricate|multifaceted|meticulous(?:ly)?|noteworthy|groundbreaking|transformative|paramount|seamless(?:ly)?|bolster(?:s|ed|ing)?|garner(?:s|ed|ing)?|foster(?:s|ed|ing)?|pivotal(?! (?:trial|study|phase)))\b/gi;

export function checkDraft(p: Project, draft: Draft): Flag[] {
  const flags: Flag[] = [];
  const parts = [{ id: "abstract", heading: "Abstract", text: draft.abstract }, ...draft.sections];
  const totalWords = parts.reduce((n, s) => n + s.text.split(/\s+/).length, 0) || 1;
  const overusedTotal = parts.reduce((n, s) => n + [...s.text.matchAll(OVERUSED)].length, 0);
  const overusedDense = (overusedTotal / totalWords) * 1000 > 2;

  for (const part of parts) {
    part.text.split(/\n\s*\n/).forEach((para, pi) => {
      const add = (rule: string, excerpt: string, message: string, fix?: string, severity?: Severity) =>
        flags.push({ rule, severity: severity ?? RULES[rule]!.severity, section: part.heading, paragraph: pi + 1, excerpt: clip(excerpt), message, fix });

      for (const e of renderRefs(para, p.cells).errors) add("URT001", e.token, `${e.message}.`, "Use a reference from your tables, or fix the table.");
      for (const t of percentMismatches(p, para)) add("URT006", t, "A percent sign follows a value whose column in your data is not a percentage.", "Remove the % or use the right unit (points, hours, …).");
      for (const s of findStrayNumbers(para, p.notesNumbers)) {
        // In revise mode numbers are locked to the original draft instead of tables.
        if (!s.inNotes && p.config.mode !== "revise") add("URT002", s.context, `"${s.number}" does not come from your tables or notes.`, "Replace it with a {{reference}} to the cell it came from, or delete it.");
      }
      if (para.includes(CITATION_NEEDED)) add("URT003", para.slice(Math.max(0, para.indexOf(CITATION_NEEDED) - 80), para.indexOf(CITATION_NEEDED) + 18), "This statement needs a source that is not in your library.", "Add the reference to refs.bib and cite it, or cut the statement.");
      for (const key of citationKeys(para)) if (!p.bibKeys.has(key)) add("URT004", `[@${key}]`, `"${key}" is not in refs.bib.`, "Add the entry to refs.bib or fix the key.");

      const sents = sentences(para);
      sents.forEach((s, si) => {
        if (VAGUE.test(s) && !hasSpecifics(s)) add("URT101", s, "A comparison without a number or baseline. Reviewers will ask: by how much, and against what?", "e.g. 'improves F1 from {{a}} to {{b}} over <baseline> on <dataset>'.");
        if (STACKED.test(s)) add("URT102", s, "More than one hedge on the same claim weakens it without adding precision.", "Keep one hedge: 'suggests' or 'may'.");
        for (const [re, fix] of FILLERS) if (re.test(s)) add("URT103", s, "Adds words without information.", fix);
        if (APPEAL.test(s) && !HAS_CITE.test(s)) add("URT107", s, "Claims prior work without citing it.", "Cite the specific papers, or remove the appeal.");
        if (PRIORITY.test(s)) add("URT108", s, "A claim to be first. Reviewers check these, and a wrong one costs credibility.", "Keep it only if you have checked the literature; otherwise drop 'first'.");
        if (si === 0 && pi === 0 && OPENERS.test(s)) add("URT104", s, "A generic opener that could start any paper in the field.", "Open with the specific problem or finding.");
        if (si === sents.length - 1 && sents.length > 2 && CLOSERS.test(s.trim()) && part.id !== "conclusion" && part.id !== "abstract") add("URT105", s, "Ends the paragraph by summarising what it just said.", "End on the last piece of evidence, or a link to the next paragraph.");
      });
      for (const m of para.matchAll(/[[(]\s*C\d+(?:\s*[,;]\s*C\d+)*\s*[\])]/g)) add("URT005", m[0], "An internal claim id leaked into the text.", "Delete it.");
      for (const m of para.matchAll(OVERUSED)) {
        const i = m.index ?? 0;
        add("URT106", para.slice(Math.max(0, i - 50), i + m[0].length + 50), `"${m[0]}" is heavily overused in generated academic text.`, "Use a plainer, more specific word.", overusedDense ? "warning" : "info");
      }
    });
  }
  flags.push(...repeatedSentences(parts));
  return flags;
}

const words = (s: string) => new Set(s.replace(REF_RE, " N ").replace(/\[[^\]]*\]/g, " ").toLowerCase().match(/[a-z]+/g) ?? []);

/** Near-duplicate sentences anywhere in the paper (word overlap ≥ 75%), e.g. Related Work repeating the Introduction. */
function repeatedSentences(parts: { heading: string; text: string; id?: string }[]): Flag[] {
  const seen: { heading: string; paragraph: number; set: Set<string>; text: string }[] = [];
  const flags: Flag[] = [];
  for (const part of parts) {
    if (part.id === "abstract" || part.id === "conclusion") continue; // these restate the paper by design
    part.text.split(/\n\s*\n/).forEach((para, pi) => {
      for (const s of sentences(para)) {
        const set = words(s);
        if (set.size < 8) continue;
        const twin = seen.find((x) => {
          let shared = 0;
          for (const w of set) if (x.set.has(w)) shared++;
          return shared / (set.size + x.set.size - shared) >= 0.75;
        });
        if (twin) flags.push({ rule: "URT109", severity: "warning", section: part.heading, paragraph: pi + 1, excerpt: clip(s), message: `Says nearly the same thing as ${twin.heading} ¶${twin.paragraph}.`, fix: "Cut one, or make this one add something new." });
        else seen.push({ heading: part.heading, paragraph: pi + 1, set, text: s });
      }
    });
  }
  return flags;
}

export function summarize(flags: Flag[]) {
  return {
    errors: flags.filter((f) => f.severity === "error").length,
    warnings: flags.filter((f) => f.severity === "warning").length,
    info: flags.filter((f) => f.severity === "info").length,
  };
}

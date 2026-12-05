// Deterministic checks on a draft. No model needed; every flag explains itself.
// Rules are precision-first: they fire on patterns plus missing specifics, not on single words.

import type { Project } from "./project.ts";
import type { Draft, Ledger } from "./writer.ts";
import { suggestFor, unquantifiedComparison, attachToSentence, type Suggestion } from "./coach.ts";
import { consistencyFindings } from "./consistency.ts";
import { renderRefs, findStrayNumbers, citationKeys, percentMismatches, sampleSizeMismatches, statisticMismatches, significanceConflicts, mixedMeasureMath, unnamedGroupSizes, typedCitations, CITATION_NEEDED, REF_RE } from "./refs.ts";
import { fieldRate } from "./learn.ts";
import { readRefReport } from "./refcheck.ts";
import { FIGURE_CHECK_RULES, figureFlags } from "./figure-checks.ts";

export type Severity = "error" | "warning" | "info";

export interface Flag {
  rule: string;
  severity: Severity;
  section: string;
  paragraph: number;
  excerpt: string;
  message: string;
  fix?: string;
  /** Specificity coach: the value from your tables that belongs here, or the question to answer. */
  coach?: Suggestion & { sectionId: string; sentence: string };
}

export const RULES: Record<string, { title: string; severity: Severity; explain?: string }> = {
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
  URT110: { title: "Comparison without a number", severity: "warning" },
  URT005: { title: "Internal claim id in the text", severity: "error" },
  URT006: { title: "Unit not supported by your data", severity: "warning" },
  URT007: { title: "Sample size that is not a count", severity: "error" },
  URT008: { title: "Statistic under the wrong name", severity: "error" },
  URT009: { title: "Significance contradicts the p-value", severity: "error" },
  URT010: { title: "Arithmetic across different measures", severity: "warning" },
  URT011: { title: "Cites a retracted work", severity: "error", explain: "From the last online reference check (urt refs): Crossref lists a retraction for this entry." },
  URT012: { title: "Group size without its group", severity: "warning" },
  URT013: { title: "Citation typed as text", severity: "warning" },
  // Genre-specific checks (switched on in each genre file).
  URT201: { title: "Uncited claim about the literature", severity: "warning" },
  URT202: { title: "Too hedged for this genre", severity: "warning" },
  URT203: { title: "Planned work in the past tense", severity: "warning" },
  URT204: { title: "Possible identifying detail", severity: "warning" },
  URT205: { title: "No contributions statement", severity: "info" },
  URT206: { title: "Personal opinion", severity: "warning" },
  URT207: { title: "Chapter not signposted", severity: "info" },
  // Consistency across the whole manuscript.
  URT301: { title: "Abstract number missing from the paper", severity: "warning", explain: "Every number in the abstract should be reported in the body, normally in the Results." },
  URT302: { title: "Abstract and results disagree", severity: "error", explain: "Where both talk about the same values, they must say the same about significance and direction." },
  URT303: { title: "Claim only in the abstract", severity: "info", explain: "The abstract summarises the paper; it should not say things the paper never discusses." },
  URT304: { title: "Same quantity written differently", severity: "warning", explain: "One value, one number of decimals everywhere." },
  URT305: { title: "Mixed number style", severity: "info", explain: "Choose one way to write p-values, percentages and thousands, and keep it." },
  URT306: { title: "Abbreviation used before its definition", severity: "warning", explain: "Define an abbreviation where it first appears (the abstract and the body are read separately)." },
  URT307: { title: "Abbreviation defined twice", severity: "info", explain: "Define each abbreviation once, then use it." },
  URT308: { title: "Abbreviation never defined", severity: "info", explain: "Readers outside your niche need the full name once. Names from your tables and common abbreviations are not reported." },
  URT309: { title: "Long form after the abbreviation", severity: "info", explain: "Once defined, use the abbreviation." },
  URT310: { title: "Term written in different ways", severity: "warning", explain: "Hyphenation and capital letters of a key term should not change from section to section." },
  URT311: { title: "Mixed US and UK spelling", severity: "info", explain: "The paper's spelling setting decides which form is expected." },
  URT312: { title: "Different words for the same people", severity: "info", explain: "Switching between 'participants', 'subjects' and 'respondents' suggests different groups." },
};
Object.assign(RULES, FIGURE_CHECK_RULES);

const sentences =(para: string) => para.split(/(?<=[.!?])\s+(?=[A-Z[{(])/).filter(Boolean);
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
  const overusedCounts = new Map<string, number>();
  for (const part of parts) for (const m of part.text.matchAll(OVERUSED)) overusedCounts.set(m[0].toLowerCase(), (overusedCounts.get(m[0].toLowerCase()) ?? 0) + 1);

  for (const part of parts) {
    part.text.split(/\n\s*\n/).forEach((para, pi) => {
      const add = (rule: string, excerpt: string, message: string, fix?: string, severity?: Severity) =>
        flags.push({ rule, severity: severity ?? RULES[rule]!.severity, section: part.heading, paragraph: pi + 1, excerpt: clip(excerpt), message, fix });

      for (const e of renderRefs(para, p.cells).errors) add("URT001", e.token, `${e.message}.`, "Use a reference from your tables, or fix the table.");
      for (const t of sampleSizeMismatches(para, p.cells)) add("URT007", t, '"n =" is followed by a value that is not a whole number of participants or items.', "Use the value that holds the count, or drop the n.");
      for (const t of statisticMismatches(para, p.cells)) add("URT008", t, "The value shown here is listed in your data as a different statistic.", "Use the right name, or the right cell.");
      for (const c of significanceConflicts(para, p.cells)) add("URT009", c.sentence, `The sentence calls the result ${c.claims}, but its p-value says otherwise at the .05 level.`, "Check the p-value and the wording; if you use another threshold, say which.");
      for (const t of mixedMeasureMath(para, p.cells)) add("URT010", t, "This computes a number from two different measures.", "Subtract or compare values of the same measure only.");
      // A revised draft keeps its own citation style.
      if (p.config.mode !== "revise") for (const c of typedCitations(para)) add("URT013", c, "This citation is not linked to your library, so it gets no number and no reference entry.", "Write it as [@key] with a key from refs.bib.");
      for (const g of unnamedGroupSizes(para, p.cells)) add("URT012", g.sentence, `This number is the size of the group "${g.row}" only, and the sentence does not name it.`, "Name the group, or use the total.");
      for (const t of percentMismatches(para, p.cells)) add("URT006", t, "A percent sign follows a value whose column in your data is not a percentage.", "Remove the % or use the right unit (points, hours, …).");
      for (const s of findStrayNumbers(para, p.notesNumbers)) {
        // In revise mode numbers are locked to the original draft instead of tables.
        if (!s.inNotes && p.config.mode !== "revise") add("URT002", s.context, `"${s.number}" does not come from your tables or notes.`, "Replace it with a {{reference}} to the cell it came from, or delete it.");
      }
      if (para.includes(CITATION_NEEDED)) add("URT003", para.slice(Math.max(0, para.indexOf(CITATION_NEEDED) - 80), para.indexOf(CITATION_NEEDED) + 18), "This statement needs a source that is not in your library.", "Add the reference to refs.bib and cite it, or cut the statement.");
      for (const key of citationKeys(para)) if (!p.bibKeys.has(key)) add("URT004", `[@${key}]`, `"${key}" is not in refs.bib.`, "Add the entry to refs.bib or fix the key.");

      const sents = sentences(para);
      sents.forEach((s, si) => {
        const vague = VAGUE.test(s) && !hasSpecifics(s);
        const cue = coaching(part) ? unquantifiedComparison(s, sents[si - 1]) : null;
        if (vague || cue) {
          const coach = { ...suggestFor(p, s, cue ?? VAGUE.exec(s)![0]), sectionId: part.id, sentence: s };
          const rule = vague ? "URT101" : "URT110";
          // Outside the abstract and results a missing number is worth a look, not a warning.
          add(rule, s, "A comparison without a number or baseline. Reviewers will ask: by how much, and against what?", coach.question, rule === "URT101" || /abstract|result|finding/i.test(part.heading) ? undefined : "info");
          flags.at(-1)!.coach = coach;
        }
        if (STACKED.test(s)) add("URT102", s, "More than one hedge on the same claim weakens it without adding precision.", "Keep one hedge: 'suggests' or 'may'.");
        for (const [re, fix] of FILLERS) if (re.test(s)) add("URT103", s, "Adds words without information.", fix);
        if (APPEAL.test(s) && !HAS_CITE.test(s)) add("URT107", s, "Claims prior work without citing it.", "Cite the specific papers, or remove the appeal.");
        if (PRIORITY.test(s)) add("URT108", s, "A claim to be first. Reviewers check these, and a wrong one costs credibility.", "Keep it only if you have checked the literature; otherwise drop 'first'.");
        if (si === 0 && pi === 0 && OPENERS.test(s)) add("URT104", s, "A generic opener that could start any paper in the field.", "Open with the specific problem or finding.");
        if (si === sents.length - 1 && sents.length > 2 && CLOSERS.test(s.trim()) && part.id !== "conclusion" && part.id !== "abstract") add("URT105", s, "Ends the paragraph by summarising what it just said.", "End on the last piece of evidence, or a link to the next paragraph.");
      });
      for (const m of para.matchAll(/[[(]\s*C\d+(?:\s*[,;]\s*C\d+)*\s*[\])]/g)) add("URT005", m[0], "An internal claim id leaked into the text.", "Delete it.");
      for (const m of para.matchAll(OVERUSED)) {
        // If real papers in this field use the word at least half as often as this draft does, it is normal here.
        const word = m[0].toLowerCase();
        const human = fieldRate(p.field.id, word);
        const ours = ((overusedCounts.get(word) ?? 1) / totalWords) * 1000;
        if (human !== null && human >= ours / 2) continue;
        const i = m.index ?? 0;
        add("URT106", para.slice(Math.max(0, i - 50), i + m[0].length + 50), `"${m[0]}" is heavily overused in generated academic text.`, "Use a plainer, more specific word.", overusedDense ? "warning" : "info");
      }
    });
  }
  flags.push(...retractedCitations(p, parts));
  flags.push(...repeatedSentences(parts));
  for (const f of consistencyFindings(p, parts, draft.title)) flags.push({ ...f, severity: RULES[f.rule]!.severity, excerpt: clip(f.excerpt) });
  flags.push(...genreFlags(p, parts));
  flags.push(...figureFlags(p, draft));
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

/** Citations of works that the last online reference check found retracted or under an expression of concern. */
function retractedCitations(p: Project, parts: { heading: string; text: string }[]): Flag[] {
  const bad = new Map((readRefReport(p.dir)?.issues ?? []).filter((i) => i.kind === "retracted" || i.kind === "concern").map((i) => [i.key, i]));
  if (!bad.size) return [];
  return parts.flatMap((part) =>
    part.text.split(/\n\s*\n/).flatMap((para, i) =>
      citationKeys(para)
        .filter((k) => bad.has(k) && p.bibKeys.has(k))
        .map((k) => ({ rule: "URT011", severity: bad.get(k)!.kind === "retracted" ? ("error" as const) : ("warning" as const), section: part.heading, paragraph: i + 1, excerpt: `[@${k}]`, message: bad.get(k)!.message, fix: "Remove the citation, or say that the work was retracted and why you still mention it." })),
    ),
  );
}

/** Sections whose comparisons are the authors' own findings, so they need numbers. */
const coaching = (part: { id: string; heading: string }) => !/method|material|related|background|literature|approach|procedure|design|scope|reference/i.test(`${part.id} ${part.heading}`);

/** Claims that compare without pointing at any table value: caught before a word of the paper is written. */
export function claimSpecificity(p: Project, ledger: Ledger): { claim: string; text: string; suggestion: Suggestion }[] {
  return ledger.claims
    .filter((c) => (c.type === "observation" || c.type === "interpretation" || c.type === "contribution") && c.cells.length === 0)
    .flatMap((c) => {
      const cue = unquantifiedComparison(c.text);
      return cue ? [{ claim: c.id, text: c.text, suggestion: suggestFor(p, c.text, cue) }] : [];
    });
}

/** Adds one coach suggestion to the draft, in place. Returns the new sentence, or null if it no longer applies. */
export function attachSuggestion(p: Project, draft: Draft, flag: Pick<Flag, "paragraph" | "coach">): string | null {
  const c = flag.coach;
  if (!c?.attach) return null;
  const text = c.sectionId === "abstract" ? draft.abstract : draft.sections.find((s) => s.id === c.sectionId)?.text;
  if (text === undefined || !text.includes(c.sentence)) return null;
  const next = attachToSentence(c.sentence, c.attach);
  const out = text.replace(c.sentence, () => next);
  if (c.sectionId === "abstract") draft.abstract = out;
  else draft.sections.find((s) => s.id === c.sectionId)!.text = out;
  return next;
}

export function summarize(flags: Flag[]) {
  return {
    errors: flags.filter((f) => f.severity === "error").length,
    warnings: flags.filter((f) => f.severity === "warning").length,
    info: flags.filter((f) => f.severity === "info").length,
  };
}

// ---------- checks that depend on the genre ----------

const ANY_CITATION = /\[@[^\]]+\]|\[\d+(?:\s*[-–,]\s*\d+)*\]|\([A-Z][^()]{0,80}?(?:19|20)\d{2}[a-z]?\)|\\cite\w*\{|\[citation needed\]/;
const HEDGE = /\b(?:may|might|could|possibly|perhaps|suggests?|appears?|seems?|likely|potentially|arguably)\b/gi;
const PAST_PLANNED = /\bwe (?:collected|recruited|measured|analy[sz]ed|conducted|surveyed|tested|observed|interviewed|sampled|ran|trained|evaluated)\b|\b(?:was|were) (?:collected|recruited|measured|analy[sz]ed|conducted|surveyed|tested|observed|interviewed|sampled|evaluated)\b/i;
const NOT_PLANNED = /\b(?:preliminary|pilot|previous(?:ly)?|earlier|prior|already)\b/i;
const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const IDENTIFIERS = [
  new RegExp(String.raw`\b(?:Mr|Mrs|Ms|Miss|Dr|Prof)\.? [A-Z][a-z]+`, "g"),
  new RegExp(String.raw`\b\d{1,2}(?:st|nd|rd|th)? ${MONTH},? \d{4}\b|\b${MONTH} \d{1,2}(?:st|nd|rd|th)?,? \d{4}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b`, "g"),
  /\b(?:[A-Z][a-z]+ ){1,3}(?:Hospital|Clinic|Medical Cent(?:er|re)|Health Cent(?:er|re))\b/g,
  /\b[\w.+-]+@[\w-]+\.[\w.]+\b|\+?\d[\d -]{8,}\d/g,
];
const OPINION = /\b(?:we|I) (?:believe|think|feel)\b|\bin (?:our|my) (?:view|opinion)\b/i;

function genreFlags(p: Project, parts: { id: string; heading: string; text: string }[]): Flag[] {
  const c = p.genre.checks;
  const flags: Flag[] = [];
  const add = (rule: string, section: string, paragraph: number, excerpt: string, message: string, fix?: string) =>
    flags.push({ rule, severity: RULES[rule]!.severity, section, paragraph, excerpt: clip(excerpt), message, fix });
  const specFor = (part: { id: string; heading: string }) =>
    p.genre.sections.find((s) => s.id === part.id || s.heading.toLowerCase() === part.heading.toLowerCase());
  const body = parts.filter((x) => x.id !== "abstract");

  for (const part of body) {
    const spec = specFor(part);
    const paras = part.text.split(/\n\s*\n/);
    if (c.citeLiterature && spec?.takes.includes("background") && part.id !== "conclusion") {
      paras.forEach((para, i) => {
        if (sentences(para).length >= 2 && !ANY_CITATION.test(para))
          add("URT201", part.heading, i + 1, para, "This paragraph says what research shows but cites nothing.", "Cite the studies behind it, or mark it [citation needed].");
      });
    }
    if (c.firmStance && !/objection|counter|limitation/i.test(part.heading)) {
      const words = part.text.split(/\s+/).length;
      const hedges = [...part.text.matchAll(HEDGE)].length;
      if (hedges >= 6 && (hedges / words) * 100 > 3)
        add("URT202", part.heading, 1, part.text.slice(0, 140), `${hedges} hedges in ${words} words: a position paper needs a clear stance.`, "Keep hedges for genuinely uncertain points; state the position plainly.");
    }
    if (c.futureTenseIn?.length && spec && c.futureTenseIn.includes(spec.id)) {
      paras.forEach((para, i) => {
        for (const s of sentences(para))
          if (PAST_PLANNED.test(s) && !NOT_PLANNED.test(s)) add("URT203", part.heading, i + 1, s, "Planned work is written in the past tense, as if already done.", 'Use the future tense ("we will recruit"), or say it is preliminary work.');
      });
    }
    if (c.anonymize) {
      paras.forEach((para, i) => {
        for (const re of IDENTIFIERS) for (const m of para.matchAll(re)) add("URT204", part.heading, i + 1, m[0], "This may identify a person (a name, exact date, place, or contact detail).", "Remove it or replace it with a general description (e.g. 'a woman in her 50s', 'in spring').");
      });
    }
    if (c.noOpinion) {
      paras.forEach((para, i) => {
        for (const s of sentences(para)) if (OPINION.test(s)) add("URT206", part.heading, i + 1, s, "Personal opinion in a systematic review.", "State what the evidence shows and how certain it is.");
      });
    }
  }
  const intro = body.find((x) => specFor(x)?.id === "introduction") ?? body[0];
  if (c.contributionsStatement && intro && !/\bcontribut/i.test(intro.text))
    add("URT205", intro.heading, 1, intro.text.split(/\n\s*\n/).at(-1) ?? "", "The introduction does not state the paper's contributions explicitly.", 'End the introduction with "Our contributions are: …".');
  if (c.chapterSignposts && intro && !/\b(?:this chapter|previous chapter|next chapter|chapter \d+)\b/i.test(intro.text.split(/\n\s*\n/)[0] ?? ""))
    add("URT207", intro.heading, 1, intro.text.slice(0, 140), "The opening does not say how this chapter fits the thesis.", 'Open with what this chapter does and how it follows from the previous one ("This chapter …").');
  return flags;
}

// Reviewer simulation: the objections a paper is likely to meet, each tied to the sentences that invite it,
// with a suggested fix. First what can be seen without any model (support, limitations, overclaiming,
// baselines, statistics); then, if asked, a model reads the paper and points at sentences by their id.

import { z } from "zod";
import { type ChatModel, structured } from "./llm.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Paper, type Sentence, closestSentences, namePlaces, numberedChunks } from "./paper.ts";
import { Draft, Ledger } from "./writer.ts";
import { paths, readState, writeState } from "./project.ts";
import { checkDraft } from "./check.ts";
import { unquantifiedComparison } from "./coach.ts";
import { consistencyFindings } from "./consistency.ts";
import { numbersIn, CITATION_NEEDED, CITE_RE } from "./refs.ts";

export const CATEGORIES = ["support", "limitations", "overclaiming", "baselines", "statistics", "method", "clarity", "consistency", "novelty"] as const;
export type Category = (typeof CATEGORIES)[number];

export const Objection = z.object({
  id: z.string(),
  severity: z.enum(["major", "minor"]),
  category: z.enum(CATEGORIES),
  /** The objection as a reviewer would write it. */
  objection: z.string(),
  /** The exact sentences that trigger it. */
  sentences: z.array(z.object({ id: z.string(), section: z.string(), paragraph: z.number(), text: z.string() })),
  fix: z.string(),
  source: z.enum(["checks", "model"]),
});
export type Objection = z.infer<typeof Objection>;

export const Review = z.object({
  title: z.string(),
  createdAt: z.string(),
  /** "provider:model", or "" when only the built-in checks ran. */
  model: z.string(),
  objections: z.array(Objection),
  notes: z.array(z.string()),
});
export type Review = z.infer<typeof Review>;

type Found = Omit<Objection, "id" | "sentences" | "source"> & { sentences: Sentence[] };

const matches = (paper: Paper, re: RegExp, where?: (s: Sentence) => boolean) => paper.sentences.filter((s) => (!where || where(s)) && re.test(s.text));
const OWN = (s: Sentence) => s.kind !== "related" && !new RegExp(CITE_RE.source).test(s.raw);

const OVERCLAIM = /\b(?:prov(?:es?|en|ing)\b|undoubtedly|unquestionably|clearly (?:shows?|demonstrates?|establishes)|beyond (?:any )?doubt|always|never fails|in all cases|universally|completely (?:solves?|eliminates?|removes?)|fully solves?|guarantees?|state[- ]of[- ]the[- ]art|unprecedented|revolutioni[sz]\w+|definitive(?:ly)?|conclusively)\b/i;
const PRIORITY = /\b(?:first (?:to|work|study|paper|look|method|approach|system|evidence|evaluation|comparison|analysis)|for the first time|is the first|no (?:prior|previous|existing) (?:work|study|studies))\b/i;
const OBSERVATIONAL = /\b(?:cross[- ]sectional|observational|correlational|survey(?:ed)?|self[- ]report\w*|retrospective)\b/i;
const CAUSAL = /\b(?:caus(?:es|ed|ing)\b|leads? to|led to|results? in|resulted in|(?:the )?(?:effect|impact) of|due to|reduces|increases|improves|drives|mitigates|protects against|because of)\b/i;
const HEDGED = /\b(?:may|might|could|associat\w+|correlat\w+|suggests?|appears?|possib\w+|not\b|cannot|no causal)\b/i;
const LIMITATION = /\b(?:limitation\w*|caveat\w*|threats? to validity|cannot (?:conclude|generali[sz]e|establish)|generali[sz]ab\w+|should be interpreted with caution|we did not|future (?:work|research) (?:should|is needed))\b/i;
const IMPROVES = /\b(?:outperform\w*|improv\w+|better than|higher than|lower than|superior|gains?|reduc\w+ (?:the )?(?:error|latency|cost|time))\b/i;
const BASELINE = /\b(?:baselines?|control (?:group|condition)|placebo|compared (?:with|to|against)|in comparison|versus|vs\.?|than\b)/i;
const UNCERTAINTY = /\bp\s*[<=>≤≥]|±|confidence interval|\bCI\b|standard (?:deviation|error)|\bSD\b|\bSE\b|significan\w+ test|t[- ]test|anova|bootstrap|wilcoxon|mann[- ]whitney|chi[- ]squared?|\bseeds?\b|(?:five|three|ten|\d+) (?:independent )?runs|effect size|\bd\s*=/i;
const SIGNIFICANT = /\bsignificant(?:ly)?\b/i;
const SMALL_N = /\b(?:n\s*=\s*|(?:sample|total) of\s+)(\d{1,2})\b|\b(\d{1,2}) (?:participants|patients|subjects|students|teachers|samples)\b/i;
const AVAILABILITY = /\b(?:code|data(?:set)?s?|materials?)\b[^.]{0,60}\b(?:available|released?|repository|upon request|github|zenodo|osf)\b|data availability/i;

export function checkObjections(paper: Paper): Found[] {
  const out: Found[] = [];
  const add = (severity: Found["severity"], category: Category, objection: string, sentences: Sentence[], fix: string) => out.push({ severity, category, objection, sentences: sentences.slice(0, 4), fix });
  const body = paper.sentences.filter((s) => s.kind !== "abstract");
  const all = paper.sentences.map((s) => s.text).join(" ");
  const ownResults = paper.sentences.filter((s) => (s.kind === "results" || s.kind === "abstract") && OWN(s));
  const tail = paper.sentences.filter((s) => s.kind === "conclusion" || s.kind === "discussion").slice(-1);
  const empirical = paper.sentences.some((s) => s.kind === "results") || /\b(?:participants|dataset|experiment\w*|we measured|survey)\b/i.test(all);

  // ---------- support ----------
  for (const s of matches(paper, new RegExp(CITATION_NEEDED.replace(/[[\]]/g, "\\$&"))))
    add("major", "support", "This statement is presented as established but no source is given.", [s], "Cite the work that shows it, or cut the statement.");
  if (paper.project) {
    const ledger = readState(paths(paper.project.dir).ledger, Ledger);
    const known = paper.project.notesNumbers;
    for (const c of ledger?.claims ?? []) {
      const where = closestSentences(paper, c.text, 2, 3);
      if (!where.length) continue;
      if (c.type === "observation" && !c.cells.length && ![...numbersIn(`${c.text} ${c.source ?? ""}`)].some((n) => known.has(n)))
        add("major", "support", `The result "${c.text}" rests on no value in your tables or notes.`, where, "Report the number behind it (a table row), or drop the claim.");
      if (c.type === "interpretation" && !c.cells.length && !c.citations.length && c.strength !== "tentative")
        add("minor", "support", `The interpretation "${c.text}" is stated firmly with neither data nor a citation behind it.`, where, "Mark it as a possible explanation, or add the evidence.");
    }
  }

  // ---------- limitations ----------
  if (!paper.sections.some((s) => /limitation|threats/i.test(s.heading)) && !matches(paper, LIMITATION).length && tail.length)
    add("major", "limitations", "The paper states no limitations. Reviewers will supply their own, and less kindly.", tail, "Add a limitations paragraph: design, sample, measures, and what the results cannot show.");

  // ---------- overclaiming ----------
  for (const s of matches(paper, OVERCLAIM, OWN)) add("major", "overclaiming", `"${OVERCLAIM.exec(s.text)![0]}" claims more than a study of this kind can show.`, [s], "State what was measured and under which conditions; drop the absolute wording.");
  for (const s of matches(paper, PRIORITY, OWN)) add("minor", "novelty", "A claim to be first. A reviewer who knows one counterexample will reject the framing.", [s], "Say how the literature was searched, or write what is new without 'first'.");
  const design = matches(paper, OBSERVATIONAL)[0];
  if (design) {
    const causal = paper.sentences.filter((s) => s.kind !== "related" && OWN(s) && CAUSAL.test(s.text) && !HEDGED.test(s.text) && s.kind !== "methods");
    if (causal.length) add("major", "overclaiming", "Causal wording in a study that is observational: the design shows associations, not causes.", [design, ...causal], "Use 'is associated with', or explain what in the design supports a causal reading.");
  }

  // ---------- baselines and statistics ----------
  const claims = ownResults.filter((s) => IMPROVES.test(s.text));
  if (claims.length && !body.some((s) => BASELINE.test(s.text))) add("major", "baselines", "Improvements are reported without saying what they are measured against.", claims, "Name the baseline or comparison condition and report its values next to yours.");
  if (empirical && claims.length && !body.some((s) => UNCERTAINTY.test(s.text)))
    add("major", "statistics", "Differences are reported with no test, interval or spread, so a reviewer cannot tell them from noise.", claims, "Report variance or confidence intervals (over runs, seeds or participants) and the test used.");
  for (const s of matches(paper, SIGNIFICANT, (s) => s.kind === "results" && !/not significant|\bp\s*[<=>≤≥]|\bt\s*\(|\bF\s*\(/i.test(s.text)))
    add("major", "statistics", "'Significant' with no test or p-value beside it.", [s], "Give the test, statistic and p-value, or say how large the difference is instead.");
  for (const s of paper.sentences) {
    const m = SMALL_N.exec(s.text);
    const n = Number(m?.[1] ?? m?.[2]);
    if (m && n > 1 && n < 30 && (s.kind === "methods" || s.kind === "abstract" || s.kind === "results")) {
      add("minor", "statistics", `A sample of ${n} is small: expect questions about power and generality.`, [s], "Justify the sample size, report effect sizes with intervals, and limit the conclusions.");
      break;
    }
  }

  // ---------- method and clarity ----------
  const methods = paper.sections.filter((s) => s.kind === "methods");
  const methodWords = methods.reduce((n, s) => n + s.text.split(/\s+/).length, 0);
  if (empirical && (!methods.length || methodWords < 120))
    add("major", "method", methods.length ? `The method is described in ${methodWords} words: too little to reproduce it.` : "There is no methods section.", paper.sentences.filter((s) => s.kind === "methods").length ? paper.sentences.filter((s) => s.kind === "methods") : paper.sentences.slice(0, 1), "Describe data or participants, materials, procedure, measures, settings and analysis.");
  if (empirical && !AVAILABILITY.test(all) && methods.length)
    add("minor", "method", "No statement on whether data, code or materials are available.", paper.sentences.filter((s) => s.kind === "methods").slice(-1), "Add a data and code availability statement.");
  const vague = paper.sentences.filter((s, i) => (s.kind === "results" || s.kind === "abstract") && unquantifiedComparison(s.raw, paper.sentences[i - 1]?.raw));
  if (vague.length) add("minor", "clarity", "Comparisons without numbers: by how much, and against what?", vague, "Give the values (the specificity coach can take them from your tables).");

  // ---------- internal consistency ----------
  if (paper.project) {
    const draft = readState(paths(paper.project.dir).draft, Draft);
    if (draft) {
      for (const f of checkDraft(paper.project, draft)) {
        if (!["URT001", "URT004", "URT007", "URT008", "URT009", "URT010", "URT011", "URT301", "URT302"].includes(f.rule)) continue;
        const hit = paper.sentences.filter((s) => s.section === f.section && s.paragraph === f.paragraph);
        const exact = hit.filter((s) => s.raw.includes(f.excerpt.replace(/…$/, "")));
        add("major", "consistency", f.message, exact.length ? exact : hit.slice(0, 1), f.fix ?? "Correct it against your data.");
      }
    }
  } else {
    const parts = paper.sections.map((s) => ({ id: s.id, heading: s.heading, text: s.text }));
    for (const f of consistencyFindings({ cells: new Map(), tables: [], config: { spelling: /\b\w+(?:ise|isation|our)\b/.test(all) ? "UK" : "US" } } as never, parts, paper.title)) {
      if (f.rule !== "URT301" && f.rule !== "URT302") continue;
      const hit = paper.sentences.filter((s) => s.section === f.section && s.paragraph === f.paragraph && s.raw.includes(f.excerpt.replace(/…$/, "")));
      add("major", "consistency", f.message, hit, f.fix ?? "Make the abstract match the paper.");
    }
  }
  return out.filter((f) => f.sentences.length);
}

// ---------- the model's reading ----------

const ModelReview = z.object({
  objections: z.array(
    z.object({
      sentences: z.array(z.string()),
      category: z.enum(CATEGORIES),
      severity: z.enum(["major", "minor"]),
      objection: z.string(),
      fix: z.string(),
    }),
  ),
});

/** Asks a model for objections the checks cannot see. Anything not anchored to real sentences is dropped. */
export async function modelObjections(paper: Paper, model: ChatModel, already: Found[], say: (s: string) => void = () => {}): Promise<{ found: Found[]; dropped: number; failed: number }> {
  const chunks = numberedChunks(paper);
  const byId = new Map(paper.sentences.map((s) => [s.id, s]));
  const numbers = numbersIn(paper.sentences.map((s) => s.text).join(" "));
  const found: Found[] = [];
  let dropped = 0;
  let failed = 0;
  for (const [i, chunk] of chunks.entries()) {
    say(chunks.length > 1 ? `The model is reading part ${i + 1} of ${chunks.length}` : "The model is reading the paper");
    try {
      const reply = await structured(model, ModelReview, {
        system: "You are an experienced, fair, and demanding peer reviewer. You raise only objections that the text itself invites, and you point at the exact sentences.",
        user: `Paper title: ${paper.title}

The paper, one sentence per line, each with an id:
${chunk.text}

Objections already found by automatic checks (do not repeat them):
${already.map((f) => `- ${f.objection} [${f.sentences.map((s) => s.id).join(", ")}]`).join("\n") || "- none"}

List up to ${chunks.length > 1 ? 4 : 8} further objections a reviewer is likely to raise about reasoning, method, alternative explanations, missing comparisons, unclear terms, or conclusions that do not follow. For each give:
- sentences: the ids of the sentences that trigger it (at least one, from the list above)
- category and severity ("major" if it could sink the paper)
- objection: what the reviewer would write, specific to those sentences
- fix: what the authors should change. Never invent results, numbers or references.`,
      });
      for (const o of reply.objections) {
        const ids = [...new Set(o.sentences.map((s) => s.replace(/[[\]\s]/g, "").toUpperCase()))].filter((id) => chunk.ids.has(id));
        // Invented numbers in an objection or fix would mislead the authors.
        const invented = [...numbersIn(`${o.objection} ${o.fix}`.replace(/\bS\d+\b/g, ""))].filter((n) => !numbers.has(n) && !/^\d$/.test(n));
        if (!ids.length || invented.length || o.objection.trim().length < 15) {
          dropped++;
          continue;
        }
        const duplicate = [...already, ...found].some((f) => f.category === o.category && ids.every((id) => f.sentences.some((s) => s.id === id)));
        if (!duplicate) found.push({ severity: o.severity, category: o.category, objection: namePlaces(paper, o.objection.trim()), sentences: ids.slice(0, 4).map((id) => byId.get(id)!), fix: namePlaces(paper, o.fix.trim()) });
      }
    } catch (e) {
      failed++;
      say(`The model's answer for part ${i + 1} could not be used: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return { found, dropped, failed };
}

const ORDER = { major: 0, minor: 1 };

export async function reviewPaper(paper: Paper, model?: ChatModel, say: (s: string) => void = () => {}): Promise<Review> {
  say("Checking support, limitations, claims, baselines and statistics");
  const checks = checkObjections(paper);
  const notes: string[] = [];
  let fromModel: Found[] = [];
  if (model) {
    const r = await modelObjections(paper, model, checks, say);
    fromModel = r.found;
    if (r.dropped) notes.push(`${r.dropped} model objection(s) were left out because they pointed at no sentence of the paper or brought in numbers it does not contain.`);
    if (r.failed) notes.push(`The model gave no usable answer for ${r.failed} part(s) of the paper.`);
  }
  const pack = (f: Found, source: "checks" | "model") => ({ ...f, source, sentences: f.sentences.map((s) => ({ id: s.id, section: s.section, paragraph: s.paragraph, text: s.text })) });
  const objections = [...checks.map((f) => pack(f, "checks")), ...fromModel.map((f) => pack(f, "model"))]
    .sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
    .map((o, i) => ({ id: `O${i + 1}`, ...o }));
  return { title: paper.title, createdAt: new Date().toISOString(), model: model ? `${model.provider}:${model.model}` : "", objections, notes };
}

export const reviewFile = (dir: string) => join(paths(dir).state, "review.json");
export const readReview = (dir: string) => readState(reviewFile(dir), Review);

/** Keeps a project's review with the paper, and a readable copy in out/. */
export function saveReview(dir: string, review: Review): string[] {
  writeState(reviewFile(dir), review);
  mkdirSync(paths(dir).out, { recursive: true });
  const md = join(paths(dir).out, "review.md");
  writeFileSync(md, reviewMarkdown(review), "utf8");
  return [md];
}

export function reviewMarkdown(r: Review): string {
  const out = [`# Likely reviewer objections: ${r.title}`, "", `${r.objections.filter((o) => o.severity === "major").length} major, ${r.objections.filter((o) => o.severity === "minor").length} minor. ${r.model ? `Built-in checks and ${r.model}.` : "Built-in checks only."}`, ""];
  for (const o of r.objections) {
    out.push(`## ${o.id}. ${o.objection}`, "", `*${o.severity} · ${o.category} · from ${o.source === "model" ? "the model" : "the built-in checks"}*`, "");
    for (const s of o.sentences) out.push(`> ${s.text}`, `> — ${s.section} ¶${s.paragraph}`, "");
    out.push(`**Suggested fix:** ${o.fix}`, "");
  }
  for (const n of r.notes) out.push(`_${n}_`, "");
  return out.join("\n");
}

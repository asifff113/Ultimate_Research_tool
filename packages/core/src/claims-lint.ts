// Deterministic checks for claim strength, statistical reporting and limitations.

import type { Project } from "./project.ts";
import type { Cell } from "./tables.ts";
import type { Claim, Draft, Ledger } from "./writer.ts";
import type { Flag } from "./check.ts";
import { REF_RE, STATISTIC_RE, labelForStatistic, statisticName } from "./refs.ts";
import { APPEAL, HAS_CITE, sentencesOf, wordSet } from "./style.ts";

export const CLAIMS_LINT_RULES = {
  URT501: { title: "Verb stronger than the design", severity: "warning", explain: "Use associative wording for findings from designs the checker treats as observational." },
  URT502: { title: "Trend towards significance", severity: "warning", explain: "Report the exact p-value and describe the estimated effect and its uncertainty." },
  URT503: { title: "Incomplete reporting of an inferential test", severity: "warning", explain: "Report the effect size, its 95% confidence interval and an exact p-value where available." },
  URT504: { title: "Limitations missing", severity: "warning", explain: "Discuss how the study or evidence constrains interpretation of the findings." },
} as const;

const DESIGN_VERBS = {
  rct: "causal",
  experiment: "causal",
  "quasi-experiment": "defer",
  cohort: "associative",
  "case-control": "associative",
  "cross-sectional": "associative",
  qualitative: "associative",
  simulation: "defer",
  review: "defer",
} satisfies Record<NonNullable<Project["config"]["design"]>, "associative" | "causal" | "defer">;

const CAUSAL_VERBS: [RegExp, string][] = [
  [/\bcaus(?:es?|ed|ing)\b/i, "is associated with"],
  [/\b(?:leads?|led|leading)\s+to\b/i, "is linked to"],
  [/\bresult(?:s|ed|ing)?\s+in\b/i, "is associated with"],
  [/\b(?:drives?|drove|driven by|determines?|determined)\b/i, "is associated with"],
  [/\bthe effect of [^.!?]{1,80} on\b/i, "the association between X and Y"],
  [/\b(?:improv(?:e[ds]?|ing)|reduc(?:e[ds]?|ing)|increas(?:e[ds]?|ing)|lower(?:s|ed|ing)?)\b[^.!?]{0,70}\b(?:participants?|people|workers?|patients?|students?|users?|child(?:ren)?|adults?|adolescents?|employees?|staff|clinicians?|teachers?|humans?)\b/i, "is associated with"],
];
const STUDY_QUESTION = /\b(?:aim(?:s|ed)? to|hypothesi[sz](?:e[ds]?|ing)|(?:test(?:s|ed)?|examin(?:e[ds]?)|investigat(?:e[ds]?))\s+(?:whether|the effect))\b/i;
const CAUSAL_CAVEAT = /\b(?:no evidence (?:that|of)|(?:cannot|could not|did not|does not|do not)\b[^.!?]{0,75}\b(?:show|infer|conclude|establish|tell|determine|cause)|(?:hard|disk|storage)\s+drives?)\b/i;
const TREND_SIGNIFICANCE =
  /\btrends?\s+to(?:wards?)?\s+(?:statistical\s+)?significance\b|\bapproach(?:ed|es|ing)\s+(?:statistical\s+)?significance\b|\b(?:marginally|borderline|nearly|almost)\s+(?:statistically\s+)?significant\b|\bfailed\s+to\s+reach\s+(?:statistical\s+)?significance,?\s+but\b/i;
const DIRECTIONAL_TREND = /\b(?:a\s+)?trend\s+towards?\b/i;
const STATISTICAL_CONTEXT = /\b(?:statistical(?:ly)?|significan(?:t|ce)|p[- ]values?)\b/i;

const NUMBER = String.raw`[-+−]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?`;
const VALUE = String.raw`(?:\{\{[^{}]+\}\}|${NUMBER})`;
const EXTRA_TEST = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:z|U|chi[- ]square|Mann[-–]Whitney U)(?:\s*\(\s*\d+\s*\))?\s*=\s*${VALUE}`, "iu");
const P_VALUE_WORDS = new RegExp(String.raw`\bp[- ]value\s+(?:of\s+|was\s+)${VALUE}`, "iu");
const EFFECT_SYMBOLS = ["d", "g", "r", "η²", "OR", "RR", "HR", "β", "R²"];
const EFFECT_NAME = /\b(?:effect size|cohen['’]s d|hedges['’] g|correlation(?: coefficient)?|(?:partial )?eta(?:[ -]squared|2)|odds ratio|(?:relative risk|risk ratio)|hazard ratio|mean diff(?:erence)?|regression coefficient)\b/i;
const PROSE_EFFECT = new RegExp(String.raw`${EFFECT_NAME.source}\s*(?:of|was|=|:)?\s*${VALUE}`, "iu");
const CI_LABEL = /^(?:95\s*%\s*(?:CI|confidence interval)|(?:CI|confidence interval)(?:\s*\(?95\s*%\s*\)?)?)$/i;
const CI_BOUNDS = new RegExp(String.raw`^(?:[\[(]\s*${NUMBER}\s*[,;]\s*${NUMBER}\s*[\])]|${NUMBER}\s*(?:[-–—,;]|\bto\b)\s*${NUMBER})$`, "iu");
const PROSE_CI = new RegExp(String.raw`\b95\s*%\s*(?:CI|confidence interval)\b[\s:=]*(?:\{\{[^{}]+\}\}|[\[(]?\s*${NUMBER}\s*(?:[,;–—-]|\bto\b)\s*${NUMBER})`, "iu");
const EXACT_P = new RegExp(String.raw`^=?\s*(${NUMBER})$`, "iu");
const TEST_PLAN = /\b(?:pre-?specifi(?:ed|cations?)|significance (?:level|threshold|criterion)|(?:was|were) (?:considered|deemed) (?:statistically )?significant)\b/i;

const LIMITATION_HEADING = /^(?:(?:study|review)\s+)?limitations?(?:\s+(?:and|of)\b.*)?$/i;
const LIMITATION_PROSE =
  /\b(?:limitations? (?:is|was|are|were|include[ds]?)|(?:cannot|could not) (?:rule out|establish|infer|generali[sz]e|determine causality)|(?:may|might|could) limit (?:the |our )?generali[sz]ability|generali[sz]ability (?:is|was|may be) limited|(?:limited|restricted) to (?:a single|one) (?:site|center|centre|school)|(?:recruited|sampled) from (?:a single|one) (?:site|cent(?:er|re)|school|hospital|university)|(?:risk|possibility) of (?:selection bias|recall bias|residual confounding))\b/i;
const GENERIC_LIMITATION = /\b(?:no (?:known |major )?limitations?|limitations? (?:is|are|were|was) (?:discussed|described|listed) (?:below|above|elsewhere)|limitations? (?:apply|remain|exist))\b/i;
const STOP = new Set("a an and are as at be because been but by can did do does for from had has have in is it may of on only or our that the their these this to was we were which while will with would n".split(" "));

const clip = (s: string) => (s.length > 140 ? `${s.slice(0, 139)}…` : s);
const refsIn = (text: string) => [...text.matchAll(REF_RE)].map((m) => m[1]!.trim());
const wordsIn = (text: string) => [...wordSet(text)].filter((word) => !STOP.has(word));
const paragraphsOf = (text: string) => text.split(/\n\s*\n/);
const link = (cell: Cell) => `{{${cell.ref}}}`;

type Location = Pick<Flag, "section" | "paragraph">;

function flag(rule: keyof typeof CLAIMS_LINT_RULES, location: Location, text: string, message: string, fix: string): Flag {
  return { rule, severity: CLAIMS_LINT_RULES[rule].severity, ...location, excerpt: clip(text), message, fix };
}

function matchesClaim(text: string, claim: Claim, refs = refsIn(text)): boolean {
  const words = wordsIn(text);
  return [claim.text, claim.source ?? ""].some((content) => {
    const expected = wordsIn(content);
    const shared = expected.filter((word) => words.includes(word)).length;
    return (shared >= 2 && shared === expected.length) ||
      (shared >= 3 && shared / expected.length >= 0.75) ||
      (shared >= 2 && refs.some((ref) => claim.cells.includes(ref)));
  });
}

/** A ledger limitation often joins two limits in one sentence; the draft may state them apart. Either clause counts as reached. */
function reachesLimitation(text: string, claim: Claim): boolean {
  if (matchesClaim(text, claim)) return true;
  return claim.text.split(/\s*;\s*|,?\s+and\s+|,\s+/).some((part) =>
    wordsIn(part).length >= 3 && matchesClaim(text, { ...claim, text: part, source: undefined }));
}

function causalFinding(sentence: string, location: Location, design: NonNullable<Project["config"]["design"]>, claims: Claim[]): Flag | undefined {
  if (STUDY_QUESTION.test(sentence) || CAUSAL_CAVEAT.test(sentence) || APPEAL.test(sentence)) return;
  // A citation can be context for our result, or it can mark someone else's result.
  if (HAS_CITE.test(sentence) && !/\b(?:we|our|this study)\b/i.test(sentence)) return;
  const prose = sentence.replace(REF_RE, " ").replace(/\[@[^\]]*\]/g, " ");
  for (const [pattern, rewrite] of CAUSAL_VERBS) {
    const verb = pattern.exec(prose);
    if (!verb) continue;
    if (!claims.some((claim) => matchesClaim(sentence, claim))) return;
    return flag("URT501", location, sentence, `“${verb[0]}” makes a causal claim under a ${design} design.`,
      `Describe the finding as an association. Try “${rewrite}”.`);
  }
}

function trendFinding(sentence: string, location: Location): Flag | undefined {
  const phrase = TREND_SIGNIFICANCE.exec(sentence)?.[0] ??
    (STATISTICAL_CONTEXT.test(sentence) || [...sentence.matchAll(STATISTIC_RE)].some((m) => m[1] === "p")
      ? DIRECTIONAL_TREND.exec(sentence)?.[0] : undefined);
  if (!phrase || /\b(?:avoid|do not (?:use|describe)|misleading phrase)\b/i.test(sentence)) return;
  return flag("URT502", location, sentence, `“${phrase}” reports a result as almost significant.`,
    "Give the exact p-value and describe the estimated effect and its confidence interval.");
}

/** Tie a suggestion to one row in one table. Direct links take precedence over row names. */
function tableRow(p: Project, sentence: string, linked: Cell[]): Cell[] {
  if (linked.length) {
    const first = linked[0]!;
    const sameRow = linked.every((c) => c.table === first.table && c.row === first.row)
      && p.tables.find((t) => t.name === first.table)?.rows.filter(({ label }) => label === first.row).length === 1;
    return sameRow ? [...p.cells.values()].filter((c) => c.table === first.table && c.row === first.row) : [];
  }
  const words = (value: string) => value.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
  const prose = ` ${words(sentence.replace(REF_RE, " "))} `;
  const names = p.tables.flatMap((table) => table.rows
    .filter(({ label }) => words(label).length > 1 && prose.includes(` ${words(label)} `))
    .map(({ label }) => ({ table: table.name, label })));
  if (names.length !== 1) return [];
  return [...p.cells.values()].filter((c) => c.table === names[0]!.table && c.row === names[0]!.label);
}

function hasInterval(cell: Cell): boolean {
  return CI_LABEL.test(cell.col) && CI_BOUNDS.test(cell.raw);
}

function hasEffect(cell: Cell): boolean {
  return cell.value !== null && (EFFECT_NAME.test(cell.col) ||
    EFFECT_SYMBOLS.some((symbol) => labelForStatistic(symbol, cell.col) === "yes"));
}

function exactPIn(row: Cell[], report: RegExpMatchArray | undefined, p: Project): Cell | undefined {
  if (!report || !/^[<>≤≥]$/.test(report[2]!)) return;
  const [, , operator, raw] = report;
  const thresholdCell = p.cells.get(refsIn(raw!)[0] ?? "");
  const threshold = Number((thresholdCell?.raw ?? raw)!.replace(/^[<>≤≥]\s*/, ""));
  if (!(threshold > 0 && threshold < 1)) return;
  const candidates = row.filter((c) => {
    const exact = EXACT_P.exec(c.raw)?.[1];
    if (labelForStatistic("p", c.col) !== "yes" || !exact) return false;
    const value = Number(exact);
    if (!(value > 0 && value <= 1)) return false;
    if (operator === "<") return value < threshold;
    if (operator === "≤") return value <= threshold;
    if (operator === ">") return value > threshold;
    return value >= threshold;
  });
  return candidates.length === 1 ? candidates[0] : undefined;
}

function statisticFinding(p: Project, sentence: string, location: Location): Flag | undefined {
  const prose = sentence.replace(/\*{1,2}([A-Za-z])\*{1,2}(?=\s*[<=>≤≥(])/g, "$1");
  const statistics = [...prose.matchAll(STATISTIC_RE)];
  const tests = statistics.filter((m) => ["p", "t", "F", "χ²"].includes(statisticName(m[1]!)));
  if (!tests.length && !EXTRA_TEST.test(prose) && !P_VALUE_WORDS.test(prose)) return;
  if (TEST_PLAN.test(prose) && !tests.some((m) => m[1] !== "p" || m[2] === "=")) return;

  const linked = refsIn(sentence).map((ref) => p.cells.get(ref)).filter((c): c is Cell => !!c);
  const row = tableRow(p, sentence, linked);
  const pReports = tests.filter((m) => m[1] === "p");
  const exact = pReports.length === 1 && !P_VALUE_WORDS.test(prose) ? exactPIn(row, pReports[0], p) : undefined;
  const interval = row.find(hasInterval);
  const missing = !statistics.some((m) => EFFECT_SYMBOLS.includes(statisticName(m[1]!))) &&
    !PROSE_EFFECT.test(prose) && !PROSE_CI.test(prose) && !row.some(hasEffect) &&
    !(interval && linked.length) && !linked.some((c) => hasInterval(c) || hasEffect(c));

  if (!missing && !exact) return;
  const message = [
    missing && "This test needs an effect size and a 95% confidence interval.",
    exact && "The table gives an exact p-value for this result.",
  ].filter(Boolean).join(" ");
  const fix = [
    missing && (interval ? `Report the effect size with its 95% CI ${link(interval)}.`
      : "Report the effect size with its 95% confidence interval."),
    exact && `Report p = ${link(exact)}.`,
  ].filter(Boolean).join(" ");
  return flag("URT503", location, sentence, message, fix);
}

function limitationFindings(p: Project, draft: Draft, limitations: Claim[]): Flag[] {
  const discusses = (section: { id: string; heading: string }) =>
    section.id === "discussion" || /\bdiscussion\b/i.test(section.heading);
  const discussion = draft.sections.filter(discusses);
  const spec = p.genre.sections.find((section) => discusses(section) && section.takes.includes("limitation"));
  const location = { section: discussion[0]?.heading ?? spec?.heading ?? "Discussion", paragraph: 1 };
  const hasLimitations = draft.sections.some((part) => paragraphsOf(part.text).some((para) => {
    const body = para.replace(/^\s*#{1,6}\s+[^\n]*(?:\n|$)/, "").trim();
    if (!body) return false;
    return sentencesOf(body).some((sentence) =>
      limitations.some((claim) => reachesLimitation(sentence, claim)) ||
      (!GENERIC_LIMITATION.test(sentence) && (
        LIMITATION_PROSE.test(sentence) ||
        ((LIMITATION_HEADING.test(part.heading) || /^\s*#{1,6}\s+limitations?\b/i.test(para)) && wordsIn(sentence).length >= 3)
      )));
  }));
  const flags: Flag[] = [];
  if (spec && !hasLimitations)
    flags.push(flag("URT504", location, discussion[0]?.text ?? "", "The draft needs a limitations paragraph.",
      "Explain a concrete limit of the study or evidence and how it affects interpretation."));
  const discussionSentences = discussion.flatMap((part) => paragraphsOf(part.text).flatMap(sentencesOf));
  for (const claim of limitations) {
    if (discussionSentences.some((sentence) => reachesLimitation(sentence, claim))) continue;
    flags.push(flag("URT504", location, claim.text, `Ledger limitation ${claim.id} is missing from the Discussion.`,
      "Explain this limitation in the Discussion next to the finding it qualifies."));
  }
  return flags;
}

export function claimsLintFlags(p: Project, draft: Draft, ledger: Ledger | null): Flag[] {
  const flags: Flag[] = [];
  const claims = ledger?.claims ?? [];
  const findings = claims.filter((c) => c.type === "observation" || c.type === "interpretation");
  const design = p.config.design;
  const parts = [{ heading: "Abstract", text: draft.abstract }, ...draft.sections];
  for (const part of parts) {
    paragraphsOf(part.text).forEach((para, index) => {
      const location = { section: part.heading, paragraph: index + 1 };
      for (const sentence of sentencesOf(para)) {
        const causal = design && DESIGN_VERBS[design] === "associative" && causalFinding(sentence, location, design, findings);
        const trend = trendFinding(sentence, location);
        const statistic = statisticFinding(p, sentence, location);
        if (causal) flags.push(causal);
        if (trend) flags.push(trend);
        if (statistic) flags.push(statistic);
      }
    });
  }
  return [...flags, ...limitationFindings(p, draft, claims.filter((c) => c.type === "limitation"))];
}

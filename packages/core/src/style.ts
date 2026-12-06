// Prose patterns shared by the checker (urt check) and the writer's repair pass.
// The checker reports them to the researcher; the writer sends them back to the model to fix before anyone reads the draft.

import { REF_RE } from "./refs.ts";

export const FILLERS: [RegExp, string][] = [
  [/\bit is (?:worth|important to) not(?:e|ing) that\b/i, "Drop the lead-in and state the point."],
  [/\bplays? an? (?:crucial|vital|pivotal|key|important|central|critical|significant) role\b/i, "Say what it does, e.g. 'X reduces Y'."],
  [/\bin today'?s (?:rapidly )?(?:evolving|changing)\b/i, "Remove; start with the specific problem."],
  [/\bsheds? (?:new )?light on\b/i, "Say what was learned."],
  [/\bpaves? the way\b/i, "Name the concrete next step it enables."],
  [/\bopens? (?:up )?new avenues\b/i, "Name the avenue."],
  [/\ba testament to\b/i, "State the evidence directly."],
  [/\bnot only\b[^.]{3,80}\bbut also\b/i, "Two plain statements usually read better."],
];

/** Sentences that tell the reader a finding matters instead of saying what follows from it. */
export const HOLLOW: [RegExp, string][] = [
  [/\b(?:offers?|provides?|gives?|yields?|affords?) (?:a |an )?(?:more |much |deeper |better |richer |fuller )*(?:nuanced|deeper|richer|fuller|better|holistic|comprehensive) understanding\b/i, "Say what is now known that was not before."],
  [/\b(?:valuable|important|meaningful|key|novel|critical) insights?\b/i, "State the insight itself."],
  [/\bhighlights? the (?:importance|significance|need|value|role)\b/i, "Say what should change, or cut."],
  [/\bcontributes? to (?:the|a) (?:growing|expanding|emerging|existing) (?:body|literature|understanding)\b/i, "Say what it adds."],
  [/\bthis (?:distinction|finding|result|insight) is (?:important|significant|crucial|critical|noteworthy|valuable)\b/i, "Say what follows from it instead of rating it."],
  [/\bserves? as (?:a |an |the )?(?:critical|crucial|key|vital|primary|powerful|important|central|valuable) (?:factor|mechanism|tool|driver|component|foundation|lever)\b/i, "Say what it does: 'X reduces Y'."],
  [/\bhas (?:important|significant|profound|far-reaching|broad) implications\b/i, "Name the implication."],
  [/\bin (?:modern|contemporary|today'?s) [\w-]+ (?:settings?|environments?|contexts?|landscapes?)\b/i, "Name the setting, or cut."],
  [/\b(?:a|this) (?:specific|clear|concrete) pathway\b/i, "Name the step itself."],
  [/\bthe (?:unique|critical|crucial|important|key|central|vital) role of\b/i, "Say what it does."],
  [/\b(?:addresses|fills|closes|bridges) (?:a|the|this) (?:critical |important |significant )?gap in (?:the )?(?:existing |current )?(?:literature|research|knowledge)\b/i, "Say what is now known."],
  [/\b(?:this|these) (?:categori[sz]ation|classification|grouping|metrics|measures|sample|design) (?:allowed|enabled|permitted) (?:for )?(?:a |an |the )?(?:comparison|assessment|evaluation|analysis)\b/i, "Says what the method was for without a fact. Cut it unless a claim gives the reason."],
  // "This sample was gathered from multiple schools to assess ...": the method restated as its own purpose.
  [/\b(?:this|these|the (?:present|current)) (?:sample|samples|design|approach|method|sampling (?:strategy|frame)|recruitment (?:strategy|approach)|procedure|data collection|dataset|instrument|measures?|scales?|participants|respondents) (?:was|were|is|are) (?:gathered|collected|drawn|chosen|selected|used|employed|designed|intended|adopted|recruited) (?:from [^,.;]{3,60} )?(?:to|in order to|so as to) (?:assess|evaluate|examine|ensure|capture|explore|investigate|understand|gain|provide|allow|enable|reflect)\b/i, "Says what the method was for instead of what was done. Cut it unless a claim gives the reason."],
  // "..., the survey gathered data on weekly hours to further characterize the working conditions": a purpose tacked on to a measure.
  [/\b(?:gathered|collected|recorded|measured|asked about|assessed)\b[^.;]{0,80}?,? to further (?:characteri[sz]e|assess|evaluate|understand|examine|explore)\b/i, "Says what the measure was for instead of what it gave. Cut the purpose."],
  // "This statistical significance confirms the observed lower levels ...": the result said again as its own proof.
  [/\b(?:this|these|the) (?:statistical )?(?:significance|differences?|findings?|results?|patterns?|effects?|associations?|correlations?)\b[^.;]{0,40}?\b(?:confirms?|reinforces?|validates?|corroborates?|verifies?|underscores?|supports?) (?:the |this |these |that )?(?:observed|measured|reported|above|preceding)\b/i, "Repeats the result as its own proof. Cut it, or say what follows from the result."],
  // Rhetorical flourishes that carry no content: "The reason is simple.", "That constraint is the point."
  [/\bthe (?:reason|answer|idea|logic|point) is (?:simple|straightforward|clear)\b|\bthat (?:\w+ ){0,2}is the point\b/i, "A flourish with no content. Cut it and let the next sentence give the reason."],
  // "exhaustion was -19.3% different": a signed relative change followed by a noun.
  [/\{\{\s*pct\([^{}]*\}\}\s*%\s*(?:different|change|difference|shift)\b/i, "Say how many points apart, or 'X% lower' or 'X% higher'; never a signed percent followed by 'different'."],
  // "While earlier sections established this link, ...": the paper pointing at its own earlier text.
  [/\b(?:(?:earlier|previous|preceding|above) (?:sections?|chapters?|paragraphs?)|the (?:results|methods|introduction) section) (?:established|showed|demonstrated|noted|described|mentioned|discussed|reported|presented|indicated|revealed)\b/i, "Do not point back at the text. Name the point again in a few words, or cut it."],
  // "As previously noted, ...": a back-reference with no citation (a cited "as previously described [@x]" is a method idiom).
  [/^(?![^]*\[@)as (?:was )?(?:(?:previously|already|earlier) (?:noted|mentioned|stated|discussed|described)|(?:noted|mentioned|stated|discussed|described) (?:above|earlier|previously|before)|(?:noted|mentioned|stated|discussed) in the (?:introduction|preceding section|previous section))\b/i, "Do not point back at the text. Name the result again in a few words, or cut it."],
];

/** In Results, "This result indicates that the arrangement influenced exhaustion" says the sentence before it again. */
export const RESULT_ECHO =
  /^(?:this|these) (?:\w+ ){0,2}?(?:results?|findings?|differences?|mediation|outcomes?|patterns?|effects?) (?:indicates?|shows?|demonstrates?|suggests?|means|reveals?|confirms?|implies|reflects?)\b/i;

export const OPENERS =
  /^(?:in recent years|recently, there has been|over the past (?:few|several) (?:years|decades)|in today'?s|with the (?:rapid )?(?:advent|development|rise) of)\b|\bhas (?:garnered|attracted|received) (?:significant|considerable|increasing|growing|much) (?:attention|interest)\b/i;
export const CLOSERS =
  /^(?:overall|taken together|in summary|collectively|in conclusion|ultimately|these (?:findings|results|factors|observations) (?:highlight|underscore|demonstrate|emphasi[sz]e))\b/i;
export const VAGUE = /\b(?:significantly|substantially|greatly|markedly|considerably|dramatically|remarkably|vastly)\s+(?:improv|outperform|reduc|increas|enhanc|better|lower|higher|faster|boost)/i;
export const STACKED = /\b(?:may|might|could)\s+(?:potentially|possibly|perhaps|conceivably)\b|\b(?:appears?|seems?)\s+to\s+(?:suggest|indicate)\b|\bpossibly\s+(?:suggest|indicate)/i;
export const PRIORITY =
  /\b(?:the|our) first (?:to|work|study|paper|method|approach|system|controlled|systematic|comprehensive|large-scale|evaluation|comparison|analysis)\b|\bfor the first time\b|\bis the first\b|\bno (?:prior|previous|existing) (?:work|study|studies) ha(?:s|ve)\b/i;
export const APPEAL =
  /\b(?:(?:previous|prior|earlier|existing|past|recent|much|most) )?(?:studies|research|work|literature)\s+(?:has|have)\s+(?:(?:already|consistently|repeatedly|long|generally|largely) )?(?:shown|demonstrated|found|established|suggested|documented|reported)\b|\bit is (?:well[- ]known|widely (?:accepted|recognized|believed))\b/i;
export const OVERUSED =
  /\b(delv(?:e|es|ing)|underscor(?:e|es|ed|ing)|showcas(?:e|es|ed|ing)|tapestry|realm|intricate|multifaceted|meticulous(?:ly)?|noteworthy|groundbreaking|transformative|paramount|seamless(?:ly)?|bolster(?:s|ed|ing)?|garner(?:s|ed|ing)?|foster(?:s|ed|ing)?|pivotal(?! (?:trial|study|phase)))\b/gi;

export const HAS_CITE = /\[@[^\]]+\]/;

/** A claim to be first, in the paper's wording ("the first examination of", "the first controlled comparison"). */
const FIRST_CLAIM =
  /\b(?:the|our|a) first (?:(?:controlled|systematic|comprehensive|large-scale|empirical|direct|detailed|formal|quantitative|qualitative|specific) )?(?:to|work|study|paper|method|approach|system|look|examination|analysis|investigation|evaluation|comparison|attempt|evidence|demonstration|account|report)\b|\bfor the first time\b|\bis the first\b|\bno (?:prior|previous|existing) (?:work|study|studies|research) ha(?:s|ve)\b/i;
/** The same claim in a researcher's notes ("first look at", "first to"); "first five years" is not one. */
const FIRST_IN_NOTES = /\bfirst (?:look|study|work|paper|analysis|examination|attempt|comparison|evaluation|investigation|evidence|to)\b|\bfor the first time\b|\bnovel\b|\bno (?:prior|previous|existing) (?:work|study|studies|research)\b/i;
const PRIORITY_HEDGE = /\b(?:as far as (?:we|i) (?:know|can tell|are aware)|to (?:the best of )?(?:our|my) knowledge|we are not aware of)\b/i;


const ADVICE = /\b(?:polic(?:y|ies)|policy-?makers?|practitioners?|school leaders|administrators|recommend(?:s|ed|ations?)?|implications? for)\b/i;

/** Advice the researcher never gave: a sentence that turns the findings into policy or practice when the notes never mention it. */
export function adviceIssues(text: string, notes: string): ProseIssue[] {
  const out: ProseIssue[] = [];
  for (const s of text.split(/\n\s*\n/).flatMap(sentencesOf)) {
    const word = ADVICE.exec(s)?.[0];
    // (the notes use the same word or a form of it: "policy" / "policies")
    if (word && !new RegExp(`\\b${word.slice(0, 5).replace(/[^a-z]/gi, "")}`, "i").test(notes)) out.push({ sentence: s, problem: `gives advice ("${word}") that the researcher's notes never give. Remove it.` });
  }
  return out;
}

/** Method details a model adds from habit ("self-reported", "a 7-point Likert scale"): [as the text says it, as the notes would say it]. */
const INVENTED_DETAILS: [RegExp, RegExp][] = [
  [/\bself-?report(?:ed|s)?\b/i, /self-?report/i],
  [/\blikert\b/i, /likert/i],
  [/\banonymous(?:ly)?\b/i, /anonym/i],
  [/\bvoluntar(?:y|ily)\b/i, /voluntar/i],
  [/\brandomi[sz]ed\b/i, /randomi[sz]/i],
  [/\b(?:double-)?blinded\b/i, /blind/i],
  [/\binformed consent\b|\bethics (?:approval|committee|board)\b|\bIRB\b/i, /consent|ethic|\birb\b/i],
  [/\bresponse rate\b/i, /response rate/i],
  [/\bconvenience sampl\w+\b/i, /convenience/i],
  // Future work is the researcher's to name ("none if the notes give none").
  [/\b(?:future|later|further) (?:work|research|stud(?:y|ies)|investigation)\b/i, /(?:future|later|further) (?:work|research|stud|investigation)|next steps?/i],
];

/** A method detail the notes never give: models add them because they usually hold, and a reader takes them as fact. */
export function inventedDetailIssues(text: string, notes: string): ProseIssue[] {
  const out: ProseIssue[] = [];
  for (const s of text.split(/\n\s*\n/).flatMap(sentencesOf))
    for (const [said, given] of INVENTED_DETAILS) {
      const m = said.exec(s);
      if (m && !given.test(notes)) out.push({ sentence: s, problem: `states "${m[0]}", which the researcher's notes never say. Remove it.` });
    }
  return out;
}

/** A claim to be first is the researcher's to make: only as the notes make it, and with their hedge if they gave one. */
export function priorityIssues(text: string, notes: string): ProseIssue[] {
  const out: ProseIssue[] = [];
  const claimed = FIRST_IN_NOTES.test(notes);
  const hedged = claimed && PRIORITY_HEDGE.test(notes);
  for (const s of text.split(/\n\s*\n/).flatMap(sentencesOf)) {
    if (!FIRST_CLAIM.test(s) || PRIORITY_HEDGE.test(s)) continue;
    if (!claimed) out.push({ sentence: s, problem: 'claims to be first, which the researcher never claims. Remove the claim to be "first".' });
    else if (hedged) out.push({ sentence: s, problem: `claims to be first without the researcher's own hedge. Add "${PRIORITY_HEDGE.exec(notes)![0]}", as the notes do.` });
  }
  return out;
}

export const sentencesOf = (para: string) => para.split(/(?<=[.!?])\s+(?=[A-Z[{(])/).filter(Boolean);

/** The words of a sentence; values and citations count as one placeholder so wording, not data, is compared. */
export const wordSet = (s: string) => new Set(s.replace(REF_RE, " N ").replace(/\[[^\]]*\]/g, " ").toLowerCase().match(/[a-z]+/g) ?? []);

/** Share of words two sentences have in common (Jaccard). */
export function overlap(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / (a.size + b.size - shared || 1);
}

export interface ProseIssue {
  sentence: string;
  problem: string;
}

/**
 * Style problems the model can fix by rewording, without new facts. Precision first: each fires on a phrase
 * pattern, never on a word that has a plain meaning in the field.
 * `start` is true when the text opens its section (so a generic opener counts). With `notes`, claims to be
 * first are held to what the notes claim.
 */
export function proseIssues(text: string, opts: { sectionId: string; start?: boolean; notes?: string }): ProseIssue[] {
  const out: ProseIssue[] = opts.notes === undefined ? [] : [...priorityIssues(text, opts.notes), ...adviceIssues(text, opts.notes), ...inventedDetailIssues(text, opts.notes)];
  const restates = opts.sectionId !== "conclusion" && opts.sectionId !== "abstract";
  text.split(/\n\s*\n/).forEach((para, pi) => {
    const sents = sentencesOf(para.trim());
    sents.forEach((s, si) => {
      for (const [re, fix] of [...FILLERS, ...HOLLOW]) if (re.test(s)) out.push({ sentence: s, problem: `empty phrase "${re.exec(s)![0]}". ${fix}` });
      if (/result/i.test(opts.sectionId) && si > 0 && RESULT_ECHO.test(s.trim()) && !HAS_CITE.test(s)) out.push({ sentence: s, problem: "restates the result before it as 'this result indicates ...'. Cut it; Results reports, the Discussion interprets." });
      if (STACKED.test(s)) out.push({ sentence: s, problem: "more than one hedge on one claim. Keep one." });
      if (APPEAL.test(s) && !HAS_CITE.test(s)) out.push({ sentence: s, problem: "says what earlier research shows without a citation. Remove it unless a listed claim cites a source for it." });
      if (opts.start && pi === 0 && si === 0 && OPENERS.test(s)) out.push({ sentence: s, problem: "generic opener that could start any paper. Open with the specific problem." });
      if (restates && si === sents.length - 1 && sents.length > 2 && CLOSERS.test(s.trim())) out.push({ sentence: s, problem: "ends the paragraph by summing it up. End on the last piece of evidence instead, or cut the sentence." });
      for (const m of s.matchAll(OVERUSED)) out.push({ sentence: s, problem: `"${m[0]}" reads as generated text. Use a plainer word.` });
    });
  });
  return out;
}

/** Sentences of `text` that nearly repeat a sentence written in an earlier section. */
export function repeatedFrom(text: string, earlier: { heading: string; text: string }[], threshold = 0.5): { sentence: string; heading: string; twin: string }[] {
  const seen = earlier.flatMap((e) => e.text.split(/\n\s*\n/).flatMap(sentencesOf).map((s) => ({ heading: e.heading, text: s, set: wordSet(s) }))).filter((x) => x.set.size >= 6);
  const out: { sentence: string; heading: string; twin: string }[] = [];
  for (const s of text.split(/\n\s*\n/).flatMap(sentencesOf)) {
    const set = wordSet(s);
    if (set.size < 6) continue;
    const twin = seen.find((x) => overlap(set, x.set) >= threshold);
    if (twin) out.push({ sentence: s, heading: twin.heading, twin: twin.text });
  }
  return out;
}

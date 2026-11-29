// Consistency across the whole manuscript: the things no single paragraph shows. The abstract against the
// results, one way of writing each quantity, abbreviations defined once and then used, one form per term.
// Deterministic; every finding says where the other form is.

import type { Project } from "./project.ts";
import { CITE_RE, REF_RE, renderRefs } from "./refs.ts";
import { sectionKind } from "./learn.ts";

export interface Part {
  id: string;
  heading: string;
  text: string;
}

export interface Finding {
  rule: string;
  section: string;
  paragraph: number;
  excerpt: string;
  message: string;
  fix?: string;
}

interface Sentence {
  part: Part;
  paragraph: number;
  /** As written, with {{references}}. */
  raw: string;
  /** With values filled in. */
  text: string;
  refs: string[];
}

const splitSentences = (para: string) => para.split(/(?<!\b(?:e\.g|i\.e|vs|al|cf|Fig|Eq)\.)(?<=[.!?])\s+(?=[A-Z[{(])/).filter(Boolean);

function sentencesOf(p: Project, part: Part): Sentence[] {
  return part.text.split(/\n\s*\n/).flatMap((para, i) =>
    splitSentences(para).map((raw) => ({
      part,
      paragraph: i + 1,
      raw,
      text: renderRefs(raw, p.cells).text,
      // The values a sentence is about: its data references, or the decimal numbers typed in it.
      refs: [
        ...[...raw.matchAll(REF_RE)].flatMap((m) => m[1]!.match(/[A-Za-z_]\w*(?:\.\w+)+/g) ?? []),
        ...(raw.replace(REF_RE, " ").replace(/\bp\s*[<>=≤≥]\s*0?\.\d+/gi, " ").match(/(?<![\w.@])\d+\.\d+(?![\w@]|\.\d)/g) ?? []),
      ],
    })),
  );
}

const find = (s: Sentence, rule: string, message: string, fix?: string, excerpt = s.raw): Finding => ({ rule, section: s.part.heading, paragraph: s.paragraph, excerpt, message, fix });
const where = (s: Sentence) => `${s.part.heading} ¶${s.paragraph}`;

// ---------- 1. the abstract against the body ----------

const NUMBER = /(?<![\w.@])[-−]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?![\w@]|\.\d)/g;
const plainNumbers = (text: string) =>
  [...text.replace(CITE_RE, " ").replace(/\b(?:19|20)\d{2}\b/g, " ").matchAll(NUMBER)].map((m) => m[0]);
const value = (n: string) => Math.abs(Number(n.replace(/,/g, "").replace("−", "-")));

const NOT_SIGNIFICANT = /\b(?:not (?:statistically )?significant(?:ly)?|no (?:statistically )?significant|non-?significant|did not differ significantly)\b/i;
const SIGNIFICANT = /\bsignificant(?:ly)?\b/i;
const UP = /\b(?:increas\w+|higher|more|greater|rose|rises|raised|gain\w*)\b/i;
const DOWN = /\b(?:decreas\w+|lower\w*|fewer|less|fell|falls|reduc\w+|drop\w*|declin\w+)\b/i;

const stems = (s: string) => new Set((s.replace(CITE_RE, " ").toLowerCase().match(/\p{L}{4,}/gu) ?? []).map((w) => w.slice(0, 5)));
const COMMON = new Set(["these", "which", "where", "their", "there", "while", "among", "betwe", "using", "study", "resul", "findi", "paper", "also", "this", "that", "with", "from", "have", "were", "show", "shows", "sugge", "howev", "overa"]);

function abstractAgainstBody(abstract: Sentence[], body: Sentence[]): Finding[] {
  const out: Finding[] = [];
  const results = body.filter((s) => sectionKind(s.part.heading) === "results");
  const evidence = results.length ? results : body;
  const bodyNumbers = new Set(body.flatMap((s) => plainNumbers(s.text).map(value)));
  const bodyStems = body.map((s) => stems(s.text));

  for (const a of abstract) {
    const missing = plainNumbers(a.text).filter((n) => !/^\d$/.test(n) && !bodyNumbers.has(value(n)));
    if (missing.length)
      out.push(find(a, "URT301", `The abstract gives ${missing.map((n) => `"${n}"`).join(", ")}, which ${missing.length === 1 ? "appears" : "appear"} nowhere in the rest of the paper.`, "Report it in the Results, or take it out of the abstract."));

    // Statements about the same values must agree.
    const same = evidence.filter((s) => a.refs.some((r) => s.refs.includes(r)));
    for (const s of same) {
      const shared = a.refs.filter((r) => s.refs.includes(r));
      if (!shared.length) continue;
      const notA = NOT_SIGNIFICANT.test(a.text);
      const notB = NOT_SIGNIFICANT.test(s.text);
      const sigA = !notA && SIGNIFICANT.test(a.text);
      const sigB = !notB && SIGNIFICANT.test(s.text);
      const oneFindingEach = (a.text.match(/\bsignificant/gi)?.length ?? 0) === 1 && (s.text.match(/\bsignificant/gi)?.length ?? 0) === 1;
      if (oneFindingEach && ((sigA && notB) || (notA && sigB))) out.push(find(a, "URT302", `The abstract and ${where(s)} disagree about significance: "${s.text}"`, "Make both say what the test showed."));
      const [upA, downA, upB, downB] = [UP.test(a.text), DOWN.test(a.text), UP.test(s.text), DOWN.test(s.text)];
      if (a.refs.length === s.refs.length && shared.length === a.refs.length && ((upA && !downA && downB && !upB) || (downA && !upA && upB && !downB)))
        out.push(find(a, "URT302", `The abstract and ${where(s)} describe the same values as moving in opposite directions: "${s.text}"`, "Check which way round it is."));
    }

    // A claim made only in the abstract.
    const own = [...stems(a.text)].filter((w) => !COMMON.has(w));
    if (own.length >= 6) {
      const best = Math.max(0, ...bodyStems.map((b) => own.filter((w) => b.has(w)).length));
      const anywhere = new Set(bodyStems.flatMap((b) => [...b]));
      const covered = own.filter((w) => anywhere.has(w)).length / own.length;
      if (covered < 0.5 && best / own.length < 0.35) out.push(find(a, "URT303", "Most of what this abstract sentence says does not come up in the body of the paper.", "Support it in the body, or cut it from the abstract."));
    }
  }
  return out;
}

// ---------- 2. one way of writing each quantity ----------

interface Written {
  s: Sentence;
  text: string;
}

function quantityForms(all: Sentence[]): Finding[] {
  const out: Finding[] = [];
  // The same value with a different number of decimals ("71.4" and "71.40", "0.5" and "0.50").
  const byValue = new Map<string, Map<string, Written>>();
  // The same style choice made two ways ("p < .001" and "p < 0.001"; "percent" and "%").
  const styles = new Map<string, Map<string, Written[]>>();
  const style = (kind: string, form: string, w: Written) => {
    const forms = styles.get(kind) ?? new Map<string, Written[]>();
    forms.set(form, [...(forms.get(form) ?? []), w]);
    styles.set(kind, forms);
  };
  for (const s of all) {
    const text = s.text.replace(CITE_RE, " ");
    for (const m of text.matchAll(/(?<![\w.@])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\s?%|\s?percent\b)?(?![\w@]|\.\d)/g)) {
      const raw = `${m[1]}${m[2] ?? ""}`;
      const unit = m[3] ? "%" : "";
      // Only values that carry decimals or thousands: bare small integers are counts of different things.
      if (!m[2] && Number(raw.replace(/,/g, "")) < 1000) continue;
      if (/^(?:19|20)\d\d$/.test(raw)) continue;
      const key = `${Number(raw.replace(/,/g, ""))}${unit}`;
      const forms = byValue.get(key) ?? new Map<string, Written>();
      if (!forms.has(raw)) forms.set(raw, { s, text: m[0].trim() });
      byValue.set(key, forms);
    }
    for (const m of text.matchAll(/\bp\s*[<>=≤≥]\s*(0?)\.\d+/gi)) style("the leading zero of p-values", m[1] ? "with a leading zero (0.05)" : "without a leading zero (.05)", { s, text: m[0] });
    for (const m of text.matchAll(/\d\s?%|\d\s(?:percent|per cent)\b/g)) style("percentages", /%/.test(m[0]) ? "with %" : "spelled out", { s, text: m[0] });
    for (const m of text.matchAll(/(?<![\w.])\d{4,6}(?![\w.,]\d)|(?<![\w.])\d{1,3}(?:,\d{3})+/g)) {
      if (/^(?:19|20)\d\d$/.test(m[0])) continue;
      style("thousands separators", m[0].includes(",") ? "with commas (1,204)" : "without commas (1204)", { s, text: m[0] });
    }
  }
  for (const forms of byValue.values()) {
    if (forms.size < 2) continue;
    const [first, ...others] = [...forms.values()];
    for (const o of others) out.push(find(o.s, "URT304", `"${o.text}" is written "${first!.text}" in ${where(first!.s)}.`, "Use one form for the same quantity."));
  }
  for (const [kind, forms] of styles) {
    if (forms.size < 2) continue;
    const ranked = [...forms.entries()].sort((a, b) => b[1].length - a[1].length);
    const [usual, ...rare] = ranked;
    for (const [form, uses] of rare)
      out.push(find(uses[0]!.s, "URT305", `${kind[0]!.toUpperCase()}${kind.slice(1)}: "${uses[0]!.text}" is ${form}, but the paper mostly writes them ${usual![0]} (as in "${usual![1][0]!.text}").`, "Pick one style for the whole paper."));
  }
  return out;
}

// ---------- 3. abbreviations ----------

/** Abbreviations readers know without a definition. */
const KNOWN = new Set(
  "AI ANOVA API BMI CI CPU CSV DNA RNA DOI EEG EU FMRI GDP GPU HIV HTML HTTP ID IQ IRB ISO JSON LaTeX MRI NLP OK PC PCR PDF RAM SD SE SEM SQL UK UN US USA URL VS WHO XML II III IV VI VII VIII IX XI XII COVID AIDS NASA PRISMA".split(" "),
);
const ABBR = /(?<![\w@.-])([A-Z][A-Za-z]*[A-Z][A-Za-z]*|[A-Z]{2,})(s?)(?![\w@]|-\d)/g;

/** The words before "(ABBR)" whose initials spell it, e.g. "job demands-resources (JD-R)". */
export function longFormBefore(before: string, abbr: string): string | null {
  const letters = abbr.replace(/[^A-Za-z]/g, "").toLowerCase();
  const words = before.trim().split(/\s+/);
  for (let n = 1; n <= Math.min(words.length, letters.length + 3); n++) {
    const phrase = words.slice(-n);
    const parts = phrase.flatMap((w) => w.split(/-/)).filter(Boolean);
    if (!parts[0] || parts[0][0]!.toLowerCase() !== letters[0]) continue;
    // Every letter of the abbreviation appears in order, starting each word where possible.
    let i = 0;
    for (const ch of parts.join(" ").toLowerCase()) if (ch === letters[i]) i++;
    const initials = parts.filter((w) => !/^(?:of|the|and|for|in|on|a|an|to|with)$/i.test(w)).map((w) => w[0]!.toLowerCase()).join("");
    if (i === letters.length && initials.length >= Math.min(2, letters.length) && [...initials].filter((c) => letters.includes(c)).length >= Math.ceil(initials.length * 0.7)) return phrase.join(" ").replace(/^[("'“]+/, "");
  }
  return null;
}

function abbreviations(p: Project, abstract: Sentence[], body: Sentence[], title: string): Finding[] {
  const out: Finding[] = [];
  // Method and dataset names from the researcher's tables are names, not abbreviations to expand.
  const names = new Set(p.tables.flatMap((t) => [...t.rows.map((r) => r.label), ...t.columns]).flatMap((s) => s.match(/[A-Za-z]{2,}/g) ?? []).filter((w) => /[A-Z].*[A-Z]/.test(w)));
  for (const scope of [abstract, body]) {
    const defined = new Map<string, { s: Sentence; long: string }>();
    const firstUse = new Map<string, Sentence>();
    for (const s of scope) {
      const text = s.text.replace(CITE_RE, " ");
      for (const m of text.matchAll(ABBR)) {
        const abbr = m[1]!;
        if (KNOWN.has(abbr.toUpperCase()) || abbr.replace(/[^A-Z]/g, "").length < 2 || abbr.length > 8) continue;
        const at = m.index ?? 0;
        const inBrackets = text[at - 1] === "(" && /^[);,]/.test(text.slice(at + m[0].length));
        let long = inBrackets ? longFormBefore(text.slice(0, at - 1), abbr) : null;
        // "RRF (reciprocal rank fusion)" defines it the other way round.
        const after = /^\s*\(([^()]{6,80})\)/.exec(text.slice(at + m[0].length));
        if (!long && after && longFormBefore(after[1]!, abbr)) long = after[1]!;
        if (long) {
          const earlier = defined.get(abbr);
          if (earlier) out.push(find(s, "URT307", `"${abbr}" is defined again; it was already defined in ${where(earlier.s)}.`, `Use "${abbr}" on its own here.`));
          else {
            const used = firstUse.get(abbr);
            if (used) out.push(find(used, "URT306", `"${abbr}" is used here but only defined later, in ${where(s)}.`, "Define it at its first use."));
            defined.set(abbr, { s, long });
          }
        } else if (!firstUse.has(abbr)) firstUse.set(abbr, s);
      }
    }
    for (const [abbr, s] of firstUse) {
      if (defined.has(abbr) || names.has(abbr) || title.includes(`(${abbr})`)) continue;
      out.push(find(s, "URT308", `"${abbr}" is never defined ${scope === abstract ? "in the abstract" : "in the text"}.`, `Write it out the first time: "full name (${abbr})".`));
    }
    // After the definition, the short form should be used.
    for (const [abbr, d] of defined) {
      const long = d.long.toLowerCase();
      if (long.split(/\s+/).length < 2) continue;
      const from = scope.indexOf(d.s);
      const again = scope.slice(from + 1).find((s) => s.text.toLowerCase().includes(long));
      if (again) out.push(find(again, "URT309", `"${d.long}" is written out again after "${abbr}" was defined in ${where(d.s)}.`, `Use "${abbr}".`));
    }
  }
  return out;
}

// ---------- 4. one form per term ----------

const SPELLINGS: [uk: RegExp, us: RegExp][] = [
  [/\b(\w{3,})is(e|es|ed|ing|ation|ations)\b/i, /\b(\w{3,})iz(e|es|ed|ing|ation|ations)\b/i],
  [/\b(analys)(e|ed|es|ing)\b/i, /\b(analyz)(e|ed|es|ing)\b/i],
  [/\b(behaviour|colour|labour|favour|neighbour)(s|al)?\b/i, /\b(behavior|color|labor|favor|neighbor)(s|al)?\b/i],
  [/\b(modell|labell)(ed|ing)\b/i, /\b(model|label)(ed|ing)\b/i],
  [/\b(centre|metre|litre|fibre)(s)?\b/i, /\b(center|meter|liter|fiber)(s)?\b/i],
];
/** Words ending in -ise that every English spells with s. */
const ALWAYS_S = /^(?:rais|prais|nois|poise|promis|premis|precis|concis|revis|advis|devis|supervis|exercis|compris|surpris|enterpris|otherwis|likewis|wis|ris|aris|franchis|disguis|despis|improvis|televis|compromis|merchandis|apprais|chastis|advertis|rais|bois|cruis|bruis)/i;
const SYNONYMS: [string, RegExp][] = [["participants", /\bparticipants\b/i], ["subjects", /\bsubjects\b/i], ["respondents", /\brespondents\b/i]];

function terms(p: Project, all: Sentence[]): Finding[] {
  const out: Finding[] = [];
  const forms = new Map<string, Map<string, Written>>();
  const note = (key: string, form: string, s: Sentence) => {
    const m = forms.get(key) ?? new Map<string, Written>();
    if (!m.has(form)) m.set(form, { s, text: form });
    forms.set(key, m);
  };
  const spelled = new Map<"UK" | "US", Written[]>([["UK", []], ["US", []]]);
  for (const s of all) {
    const text = s.text.replace(CITE_RE, " ");
    const words = text.match(/[\p{L}\d]+(?:[-@][\p{L}\d]+)*/gu) ?? [];
    words.forEach((w, i) => {
      if (w.length < 3) return;
      // Hyphenated and closed spellings: "fine-tuning" / "finetuning"; also names that differ in capitals.
      note(w.toLowerCase().replace(/-/g, ""), w[0]!.toLowerCase() + w.slice(1), s);
      const next = words[i + 1];
      // "data set" only counts against a closed "dataset" found elsewhere.
      // Phrasal verbs ("set up the study") are not another spelling of the noun ("setup").
      if (next && /^[a-z]+$/i.test(w) && /^[a-z]+$/i.test(next) && !/^(?:up|out|in|off|on|down|over|back|to|by|of)$/i.test(next) && text.includes(`${w} ${next}`)) note(`${w}${next}`.toLowerCase(), `${w.toLowerCase()} ${next.toLowerCase()}`, s);
    });
    for (const [uk, us] of SPELLINGS) {
      for (const [side, re] of [["UK", uk], ["US", us]] as const) {
        for (const m of text.matchAll(new RegExp(re.source, "gi"))) {
          if (/is(?:e|es|ed|ing|ation|ations)$/i.test(m[0]) && ALWAYS_S.test(m[0])) continue;
          if (/iz(?:e|es|ed|ing)$/i.test(m[0]) && /^(?:size|prize|seize|capsize|resize|downsize)/i.test(m[0])) continue;
          spelled.get(side)!.push({ s, text: m[0] });
        }
      }
    }
  }
  for (const m of forms.values()) {
    const found = [...m.keys()];
    const closed = found.filter((f) => !/[ -]/.test(f));
    if (found.length < 2 || !closed.length) continue;
    // Two ordinary words next to each other are fine unless the closed form is a real term in the paper.
    const open = found.filter((f) => f !== closed[0] && (f.includes("-") || f.includes(" ") || f.toLowerCase() === closed[0]!.toLowerCase()));
    const first = m.get(closed[0]!)!;
    for (const other of open) {
      const o = m.get(other)!;
      const capitalsOnly = other.toLowerCase() === closed[0]!.toLowerCase();
      // Capital letters differ in names ("nDCG" / "NDCG"), not in ordinary words ("recall" / "ReCall" is not a thing).
      if (capitalsOnly && !/.[A-Z]/.test(`${other}`) && !/.[A-Z]/.test(closed[0]!)) continue;
      out.push(find(o.s, "URT310", `"${o.text}" here, "${first.text}" in ${where(first.s)}.`, "Use one spelling for the term."));
    }
  }
  const wanted = p.config.spelling;
  const other = wanted === "US" ? "UK" : "US";
  for (const w of spelled.get(other)!.slice(0, 20)) out.push(find(w.s, "URT311", `"${w.text}" is ${other} spelling; this paper is set to ${wanted} English.`, "Change the spelling, or the paper's spelling setting."));
  const used = SYNONYMS.map(([name, re]) => ({ name, s: all.filter((x) => re.test(x.text)) })).filter((x) => x.s.length);
  if (used.length > 1) {
    const [main, ...rest] = used.sort((a, b) => b.s.length - a.s.length);
    for (const r of rest) out.push(find(r.s[0]!, "URT312", `"${r.name}" here, but mostly "${main!.name}" elsewhere (${where(main!.s[0]!)}).`, "If they are the same people, use one word."));
  }
  return out;
}

export function consistencyFindings(p: Project, parts: Part[], title = ""): Finding[] {
  const abstract = parts.filter((x) => x.id === "abstract").flatMap((x) => sentencesOf(p, x));
  const body = parts.filter((x) => x.id !== "abstract").flatMap((x) => sentencesOf(p, x));
  const all = [...abstract, ...body];
  return [...(body.length ? abstractAgainstBody(abstract, body) : []), ...quantityForms(all), ...abbreviations(p, abstract, body, title), ...terms(p, all)];
}

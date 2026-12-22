// A sentence may only carry numbers that its passage has. Pure code, no model.

export interface NumberCheck {
  ok: boolean;
  /** The numbers of the sentence (as written) that the passage does not have. */
  missing: string[];
}

export interface NumberCheckOptions {
  /** Leave out whole numbers from 0 to 9 (the paper reader's old rule). Default: they are checked like any other. */
  ignoreSingleDigits?: boolean;
}

interface Found {
  raw: string;
  value: number;
  percent: boolean;
}

const SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const UNIT_WORD = SMALL.slice(1, 10).join("|");
const SIMPLE_WORD = `(?:${TENS.join("|")})(?:[ -](?:${UNIT_WORD}))?|${SMALL.join("|")}`;
const NUMBER_WORD = `(?:(?:${UNIT_WORD}) hundred(?: (?:and )?(?:${SIMPLE_WORD}))?|${SIMPLE_WORD})`;
const WORD_NUMBER = new RegExp(`\\b(${NUMBER_WORD})\\b(\\s*(?:%|percent\\b|per cent\\b))?`, "giu");

function wordValue(words: string): number {
  const [first, second, third, fourth] = words.toLowerCase().split(/[ -]+/).filter((w) => w !== "and");
  if (second === "hundred") return SMALL.indexOf(first!) * 100 + (third ? wordValue([third, fourth].filter(Boolean).join(" ")) : 0);
  const tens = TENS.indexOf(first!);
  return tens < 0 ? SMALL.indexOf(first!) : (tens + 2) * 10 + (second ? SMALL.indexOf(second) : 0);
}

/** Normalizes a leading English number written in words, leaving the following unit as written. */
export function normalizeNumberUnit(text: string): string {
  const match = new RegExp(`^(${NUMBER_WORD})\\b(?:\\s+|-(?=\\p{L})|(?=%|°))(?=[\\p{L}%°])`, "iu").exec(text);
  return match ? `${wordValue(match[1]!)} ${text.slice(match[0].length)}` : text;
}

export function withoutNumberLabels(text: string): string {
  return text.replace(/\[?\bP\d+\b\]?|\b(?:papers?|tables?|figures?|figs?\.?|stud(?:y|ies)|Appendix|Appendices|sections?|chapters?|equations?|eqs?\.?|supplements?)\s*(?:[.#]\s*)?\d+[a-z]?(?:\.\d+)*(?![\p{L}\p{N}%]|,\d|\s+(?:percent|per cent)\b)/giu, " ");
}

// 1,000 and 1000 and 0.5 and .5, with a % or the word percent after it. A number inside a word ("H2O", "v3") is not one.
const NUMBER = /(?<![\p{L}\p{N}.,])(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(?![\p{L}\p{N}]*\d)(\s*(?:%|percent\b|per cent\b))?/gu;

function numbersOf(text: string): Found[] {
  const out: Found[] = [];
  const clean = withoutNumberLabels(text.normalize("NFKC"));
  for (const m of clean.matchAll(NUMBER)) {
    if (!m[1] && !m[2]) continue;
    const whole = (m[1] ?? "").replace(/,/g, "");
    const value = Number(`${whole || "0"}${m[2] ?? ""}`);
    if (Number.isFinite(value)) out.push({ raw: `${m[1] ?? ""}${m[2] ?? ""}${m[3] ? "%" : ""}`.trim(), value, percent: !!m[3] });
  }
  for (const m of clean.matchAll(WORD_NUMBER)) out.push({ raw: m[1]!.toLowerCase(), value: wordValue(m[1]!), percent: !!m[2] });
  return out;
}

export function hasCount(text: string, count: number): boolean {
  return numbersOf(text).some((number) => !number.percent && number.value === count);
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Does the passage have every number of the sentence? Reformatting is allowed: 1,000 and 1000; .5 and 0.5;
 * 50% and 0.5 (and the reverse); "50 percent"; a number written as a word in the passage ("three" for 3).
 * A minus sign is ignored, so "5" matches "-5" and the second number of "0-54". The sentence's own number
 * words ("two") are checked too, except "one", which is usually not a number. Paragraph ids and numbered labels like Paper 01 are ignored.
 */
export function checkNumbers(sentence: string, passageText: string, opts: NumberCheckOptions = {}): NumberCheck {
  const have = numbersOf(passageText);
  const missing: string[] = [];
  for (const n of numbersOf(sentence)) {
    if (n.raw === "one") continue;
    if (opts.ignoreSingleDigits && Number.isInteger(n.value) && n.value < 10 && !n.percent && /^\d$/.test(n.raw)) continue;
    const found = have.some((h) => same(n.value, h.value) || (n.percent && !h.percent && same(n.value, h.value * 100)) || (!n.percent && h.percent && same(n.value * 100, h.value)));
    if (!found && !missing.includes(n.raw)) missing.push(n.raw);
  }
  return { ok: missing.length === 0, missing };
}

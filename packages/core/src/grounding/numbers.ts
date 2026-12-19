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

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

// 1,000 and 1000 and 0.5 and .5, with a % or the word percent after it. A number inside a word ("H2O", "v3") is not one.
const NUMBER = /(?<![\p{L}\p{N}.,])(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(?![\p{L}\p{N}]*\d)(\s*(?:%|percent\b|per cent\b))?/gu;

function numbersOf(text: string, withWords: boolean): Found[] {
  const out: Found[] = [];
  const clean = text.normalize("NFKC").replace(/\[?\bP\d+\b\]?/g, " ");
  for (const m of clean.matchAll(NUMBER)) {
    if (!m[1] && !m[2]) continue;
    const whole = (m[1] ?? "").replace(/,/g, "");
    const value = Number(`${whole || "0"}${m[2] ?? ""}`);
    if (Number.isFinite(value)) out.push({ raw: `${m[1] ?? ""}${m[2] ?? ""}${m[3] ? "%" : ""}`.trim(), value, percent: !!m[3] });
  }
  if (withWords) for (const m of clean.toLowerCase().matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(\s*(?:percent|per cent)\b)?/g)) out.push({ raw: m[1]!, value: WORDS[m[1]!]!, percent: !!m[2] });
  return out;
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Does the passage have every number of the sentence? Reformatting is allowed: 1,000 and 1000; .5 and 0.5;
 * 50% and 0.5 (and the reverse); "50 percent"; a number written as a word in the passage ("three" for 3).
 * A minus sign is ignored, so "5" matches "-5" and the second number of "0-54". The sentence's own number
 * words ("two") are checked too, except "one", which is usually not a number. A paragraph id like [P3] is ignored.
 */
export function checkNumbers(sentence: string, passageText: string, opts: NumberCheckOptions = {}): NumberCheck {
  const have = numbersOf(passageText, true);
  const missing: string[] = [];
  for (const n of numbersOf(sentence, true)) {
    if (n.raw === "one") continue;
    if (opts.ignoreSingleDigits && Number.isInteger(n.value) && n.value < 10 && !n.percent && /^\d$/.test(n.raw)) continue;
    const found = have.some((h) => same(n.value, h.value) || (n.percent && !h.percent && same(n.value, h.value * 100)) || (!n.percent && h.percent && same(n.value * 100, h.value)));
    if (!found && !missing.includes(n.raw)) missing.push(n.raw);
  }
  return { ok: missing.length === 0, missing };
}

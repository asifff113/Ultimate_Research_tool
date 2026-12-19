// Does a quote come from a table or a figure? Models read these worst (independent tests of Elicit found most of
// its errors there), so such a cell is flagged for a person to check. Pure code, no model.

const CAPTION = /^\s*(?:supplement(?:ary|al)?\s+)?(?:table|tab\.|figure|fig\.)\s*[A-Z]?\d+/i;
const MENTION = /\b(?:table|tab\.|figure|fig\.)\s*[A-Z]?\d+/i;
const NUMERIC = /^[(\[]?[-−+±]?\d[\d.,]*%?[)\]]?[;,]?$/;

function numericShare(text: string): { numbers: number; share: number } {
  const tokens = text.split(/\s+/).filter(Boolean);
  const numbers = tokens.filter((t) => NUMERIC.test(t)).length;
  return { numbers, share: tokens.length ? numbers / tokens.length : 0 };
}

/**
 * True when the quote or its paragraph is a table or figure caption, names a table or figure ("Table 2",
 * "Fig. 3"), sits in a section called after one, or is rows of numbers.
 */
export function looksLikeTableOrFigure(quote: string, paragraph: string, section = ""): boolean {
  if (CAPTION.test(paragraph) || CAPTION.test(quote)) return true;
  if (MENTION.test(quote)) return true;
  if (/^\s*(?:table|figure|fig\.)\b/i.test(section)) return true;
  const q = numericShare(quote);
  if (q.numbers >= 4 && q.share >= 0.5) return true;
  const p = numericShare(paragraph);
  return p.numbers >= 8 && p.share >= 0.4;
}

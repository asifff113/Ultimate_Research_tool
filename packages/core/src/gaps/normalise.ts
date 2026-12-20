// Making values comparable: case, accents, punctuation and plurals are folded, and a synonym list the user
// edits maps different wordings to one name. Pure code, no model.

import { z } from "zod";

export const SynonymGroup = z.object({
  /** The name shown in the grid. */
  canonical: z.string().min(1),
  /** Other wordings of it. A value matches when it equals an alias or contains it as whole words. */
  aliases: z.array(z.string()).default([]),
});
export type SynonymGroup = z.infer<typeof SynonymGroup>;

const singular = (w: string): string => {
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("sses")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
};

/** Lower case, no accents, punctuation as spaces, every word in the singular. "Randomised Trials" becomes "randomised trial". */
export function foldValue(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(singular)
    .join(" ");
}

export interface Normalised {
  /** What equal values share. */
  key: string;
  /** How it is shown. */
  label: string;
  /** The synonym group that matched, if one did. */
  viaSynonym: string | null;
}

/** A matcher for a synonym list: the longest alias found in the value wins; with none, the folded value is the key. */
export function makeNormaliser(synonyms: SynonymGroup[] = []): (value: string) => Normalised {
  const entries = synonyms
    .flatMap((g) => [g.canonical, ...g.aliases].map((a) => ({ alias: foldValue(a), group: g })))
    .filter((e) => e.alias)
    .sort((a, b) => b.alias.length - a.alias.length);
  return (value) => {
    const folded = foldValue(value);
    const padded = ` ${folded} `;
    const hit = entries.find((e) => padded.includes(` ${e.alias} `));
    if (hit) return { key: foldValue(hit.group.canonical), label: hit.group.canonical, viaSynonym: hit.group.canonical };
    return { key: folded, label: value.replace(/\s+/g, " ").trim(), viaSynonym: null };
  };
}

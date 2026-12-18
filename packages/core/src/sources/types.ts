import { z } from "zod";

export const Work = z.object({
  /** "doi:…", "arxiv:…", "pmid:…", "pmcid:…", "s2:…", "openalex:…" or "europepmc:…". */
  id: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  year: z.string(),
  venue: z.string(),
  doi: z.string(),
  arxiv: z.string(),
  url: z.string(),
  abstract: z.string(),
  /** Citation count; -1 when unknown. */
  citations: z.number(),
  type: z.string(),
  topic: z.string(),
  retracted: z.boolean(),
  openAccess: z.string(),
  sources: z.array(z.string()),
  /** The searches (or claim ids) that found it. */
  foundBy: z.array(z.string()),
  pmid: z.string().optional(),
  pmcid: z.string().optional(),
  s2: z.string().optional(),
  fieldsOfStudy: z.array(z.string()).optional(),
  oaUrl: z.string().optional(),
  oaLicence: z.string().optional(),
});
export type Work = z.infer<typeof Work>;

export const Citation = z.object({
  /** The citing work (for citations) or cited work (for references). */
  work: Work,
  contexts: z.array(z.string()),
  intents: z.array(z.string()),
  isInfluential: z.boolean(),
});
export type Citation = z.infer<typeof Citation>;

const NAMED_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "—",
};

/** Decodes common XML/HTML entities into plain characters. */
export function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&(lt|gt|quot|apos|nbsp|ndash|mdash);/g, (_, name: string) => NAMED_ENTITIES[name] ?? `&${name};`)
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** Strips tags, decodes entities, and collapses whitespace into a single-line plain string. */
export const tidyText = (s: string) => decodeXmlEntities(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

/** Reads the first matching XML tag body as plain text. */
export const xmlTag = (xml: string, name: string) => tidyText(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? "");

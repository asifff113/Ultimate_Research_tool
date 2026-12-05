// Export profiles: what each publisher wants a figure to look like, as data.
// Only what the research report confirmed from a primary page is stated as fact. Everything else is listed under
// `unconfirmed` and shown to the user as "check the journal site".

import { z } from "zod";

export const CHECK_SITE = "check the journal site";

const Profile = z.object({
  id: z.string(),
  label: z.string(),
  /** Column widths in millimetres, by name. The first one is the default. */
  widthsMm: z.record(z.string(), z.number().positive()),
  /** Text size range in points, and the size the renderer uses. */
  textPt: z.object({ min: z.number(), max: z.number(), use: z.number() }),
  /** Accepted file types, or "svg" only when the publisher's page was not read. */
  formats: z.array(z.string()),
  /** Resolution the publisher asks for, in dpi, when it asks. */
  dpi: z.string().optional(),
  /** `{n}` is the figure number, `{id}` the spec id, `{ext}` the extension. */
  fileName: z.string(),
  /** The caption's title may not exceed this many words. */
  titleWordLimit: z.number().optional(),
  /** What was read from the publisher's own page, and when the report was written. */
  confirmed: z.array(z.string()),
  /** What was not: the CLI and the docs print these as "check the journal site". */
  unconfirmed: z.array(z.string()),
  source: z.string().optional(),
  note: z.string().optional(),
});
export type FigureProfile = z.infer<typeof Profile>;

const IN = 25.4;

export const FIGURE_PROFILES: FigureProfile[] = z.array(Profile).parse([
  {
    id: "generic",
    label: "Generic (screen and preprints; not a journal)",
    widthsMm: { single: 90, double: 180 },
    textPt: { min: 6, max: 9, use: 7 },
    formats: ["svg", "tex"],
    fileName: "{id}.{ext}",
    confirmed: [],
    unconfirmed: [],
    note: "A neutral default. It follows no publisher.",
  },
  {
    id: "nature",
    label: "Nature",
    widthsMm: { single: 89, double: 183 },
    textPt: { min: 5, max: 7, use: 6 },
    formats: ["svg", "tex"],
    fileName: "{id}.{ext}",
    confirmed: ["single column 89 mm", "double column 183 mm", "text 5-7 pt"],
    unconfirmed: ["accepted file types", "resolution", "1.5-column width"],
    source: "http://research-figure-guide.nature.com/figures/preparing-figures-our-specifications/",
    note: "Nature-family journals also request the data behind each figure as source data; the CSV is written for that.",
  },
  {
    id: "elsevier",
    label: "Elsevier",
    widthsMm: { single: 90, onehalf: 140, double: 190 },
    textPt: { min: 6, max: 9, use: 7 },
    formats: ["svg", "tex"],
    dpi: "1000 dpi for line art",
    fileName: "{id}.{ext}",
    confirmed: ["widths 90, 140 and 190 mm", "1000 dpi for line art"],
    unconfirmed: ["text size", "accepted file types"],
    source: "https://www.elsevier.com/about/policies-and-standards/author/artwork-and-media-instructions/artwork-sizing",
  },
  {
    id: "ieee",
    label: "IEEE",
    widthsMm: { single: 3.5 * IN, double: 7.16 * IN },
    textPt: { min: 6, max: 10, use: 8 },
    formats: ["svg", "tex"],
    fileName: "{id}.{ext}",
    confirmed: ["single column 3.5 in", "double column 7.16 in"],
    unconfirmed: ["text size", "accepted file types", "resolution"],
    source: "https://journals.ieeeauthorcenter.ieee.org/create-your-ieee-journal-article/create-graphics-for-your-article/resolution-and-size/",
  },
  {
    id: "plos",
    label: "PLOS",
    widthsMm: { single: 90, double: 180 },
    textPt: { min: 6, max: 9, use: 7 },
    formats: ["tiff", "eps"],
    dpi: "300-600 dpi",
    fileName: "Fig{n}.{ext}",
    titleWordLimit: 15,
    confirmed: ["only TIFF or EPS accepted", "300-600 dpi", "files named Fig1, Fig2, …", "caption title at most 15 words", "captions go in the manuscript, not the figure file"],
    unconfirmed: ["column widths", "text size"],
    source: "https://journals.plos.org/plosone/s/figures",
    note: "PLOS does not accept SVG. The tool writes SVG and pgfplots only, so convert the SVG to EPS or TIFF before uploading (no converter is bundled).",
  },
  {
    id: "science",
    label: "Science",
    widthsMm: { single: 90, double: 180 },
    textPt: { min: 6, max: 9, use: 7 },
    formats: ["svg", "tex"],
    fileName: "{id}.{ext}",
    confirmed: [],
    unconfirmed: ["column widths", "text size", "accepted file types", "resolution"],
    note: "Not read first-hand. The widths are the generic ones.",
  },
  {
    id: "cell",
    label: "Cell Press",
    widthsMm: { single: 90, double: 180 },
    textPt: { min: 6, max: 9, use: 7 },
    formats: ["svg", "tex"],
    fileName: "{id}.{ext}",
    confirmed: [],
    unconfirmed: ["column widths", "text size", "accepted file types", "resolution"],
    note: "Not read first-hand. The widths are the generic ones.",
  },
  {
    id: "springer",
    label: "Springer",
    widthsMm: { single: 90, double: 180 },
    textPt: { min: 6, max: 9, use: 7 },
    formats: ["svg", "tex"],
    fileName: "{id}.{ext}",
    confirmed: [],
    unconfirmed: ["column widths", "text size", "accepted file types", "resolution"],
    note: "Not read first-hand. The widths are the generic ones.",
  },
]);

export function findProfile(id: string | undefined): FigureProfile {
  const found = FIGURE_PROFILES.find((p) => p.id === (id ?? "generic").toLowerCase());
  if (!found) throw new Error(`Unknown figure profile "${id}". Choose one of: ${FIGURE_PROFILES.map((p) => p.id).join(", ")}.`);
  return found;
}

/** Width in mm for a name ("single", "double", "onehalf") or a number of millimetres. */
export function profileWidth(profile: FigureProfile, width: string | number | undefined): number {
  if (typeof width === "number") return width;
  const names = Object.keys(profile.widthsMm);
  const key = width && names.includes(width) ? width : names[0]!;
  return profile.widthsMm[key]!;
}

export function profileFileName(profile: FigureProfile, number: number, id: string, ext: string): string {
  return profile.fileName.replace("{n}", String(number)).replace("{id}", id).replace("{ext}", ext);
}

/** Lines for a human: what is confirmed and what to look up. */
export function describeProfile(profile: FigureProfile): string[] {
  const widths = Object.entries(profile.widthsMm).map(([k, v]) => `${k} ${Math.round(v * 10) / 10} mm`).join(", ");
  const out = [`${profile.label}: ${widths}; text ${profile.textPt.min}-${profile.textPt.max} pt (drawn at ${profile.textPt.use} pt)`];
  if (profile.confirmed.length) out.push(`  confirmed: ${profile.confirmed.join("; ")}`);
  if (profile.unconfirmed.length) out.push(`  ${CHECK_SITE}: ${profile.unconfirmed.join("; ")}`);
  if (profile.note) out.push(`  ${profile.note}`);
  return out;
}

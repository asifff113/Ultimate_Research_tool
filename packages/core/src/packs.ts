// Genres and fields are skill files: Markdown with a YAML header (structure) and a body (style guidance).
// Built-ins live in packages/core/skills/; a project can add or override them in its own skills/ folder:
//   <project>/skills/genres/my-genre.md   <project>/skills/fields/my-field.md

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { z } from "zod";

export const CLAIM_TYPES = ["background", "method", "observation", "interpretation", "limitation", "contribution"] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];

const SectionSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/, "section ids use lowercase letters, digits and _"),
  heading: z.string(),
  purpose: z.string(),
  /** Target length in words; guides the writer, not enforced. */
  words: z.number().int().positive().default(500),
  /** Claim types this section presents. Used to place claims a model's outline forgot. */
  takes: z.array(z.enum(CLAIM_TYPES)).default([]),
  /** Claim types that never belong here (e.g. results in Methods). */
  excludes: z.array(z.enum(CLAIM_TYPES)).default([]),
});
export type SectionSpec = z.infer<typeof SectionSchema>;

/** Checks that only make sense for some genres. */
const GenreChecks = z
  .object({
    /** Every paragraph that states what the literature shows must cite something (reviews). */
    citeLiterature: z.boolean(),
    /** Heavy hedging undermines the genre (position papers). */
    firmStance: z.boolean(),
    /** Sections where planned work must be in the future tense (proposals). */
    futureTenseIn: z.array(z.string()),
    /** Flag details that could identify a person (case reports). */
    anonymize: z.boolean(),
    /** The introduction should state the contributions explicitly (conference papers). */
    contributionsStatement: z.boolean(),
    /** No personal opinion (systematic reviews). */
    noOpinion: z.boolean(),
    /** The opening should say how the chapter fits the thesis (thesis chapters). */
    chapterSignposts: z.boolean(),
  })
  .partial()
  .default({});
export type GenreChecks = z.infer<typeof GenreChecks>;

const GenreSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().default(""),
  /** What the claim list should concentrate on in this genre. */
  claimFocus: z.string().default(""),
  checks: GenreChecks,
  sections: z.array(SectionSchema).min(1),
});

/** Plain-language list of what makes a genre different, for the web page and `urt genres`. */
export function genreSpecialties(g: Genre): string[] {
  const out: string[] = [];
  const c = g.checks;
  if (c.citeLiterature) out.push("flags uncited claims about the literature");
  if (c.firmStance) out.push("flags over-hedging: takes a clear position");
  if (c.futureTenseIn?.length) out.push("flags planned work written in the past tense");
  if (c.anonymize) out.push("flags details that could identify a person");
  if (c.contributionsStatement) out.push("expects an explicit contributions statement");
  if (c.noOpinion) out.push("flags personal opinion");
  if (c.chapterSignposts) out.push("expects signposting to the rest of the thesis");
  return out;
}
export type Genre = z.infer<typeof GenreSchema> & { style: string[]; source: string };
/** Older name for a genre. */
export type PaperType = Genre;

const FieldSchema = z.object({
  id: z.string(),
  label: z.string(),
  reporting: z.array(z.string()).default([]),
  sectionGuidance: z.record(z.string(), z.string()).default({}),
});
export type FieldPack = z.infer<typeof FieldSchema> & { conventions: string[]; source: string };

/** What a venue counts when it limits words. */
export const WORD_COUNTS = ["main-text", "main-text-with-abstract"] as const;
/** Statements a venue can require; the gate looks for a heading or a statement paragraph of each kind. */
export const STATEMENT_KINDS = ["data-availability", "code-availability", "conflicts-of-interest", "funding", "ethics-approval", "author-contributions", "ai-use"] as const;
export type StatementKind = (typeof STATEMENT_KINDS)[number];

/** A word limit. `strict: false` is for a limit the venue words as "ideally" or "usually": over it is a warning, not a block. */
const WordLimit = z.object({
  words: z.number().int().positive(),
  counts: z.enum(WORD_COUNTS).default("main-text"),
  strict: z.boolean().default(true),
});
export type WordLimit = z.infer<typeof WordLimit>;

/** The limits and rules a venue's own author guidelines state. Every field is optional: leave one out when the venue does not state it plainly. */
const VenueLimits = {
  wordLimit: WordLimit.optional(),
  abstractWordLimit: WordLimit.optional(),
  /** Pages cannot be counted from the draft; the gate only reminds the author to check the compiled file. */
  pageLimit: z.number().int().positive().optional(),
  /** Section headings the venue requires (matched without regard to case). */
  requiredSections: z.array(z.string()).default([]),
  requiredStatements: z.array(z.enum(STATEMENT_KINDS)).default([]),
  review: z.enum(["single-blind", "double-blind", "open"]).optional(),
  referenceStyle: z.string().optional(),
  figureLimit: z.number().int().nonnegative().optional(),
  tableLimit: z.number().int().nonnegative().optional(),
  /** "required": the venue wants a declaration of AI use. "not-required": only some uses (see the notes). */
  aiDeclaration: z.enum(["required", "not-required"]).optional(),
  /** The venue's own author guidelines, and the day they were read. */
  guidelines: z.string().url().optional(),
  guidelinesChecked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
};

/** A publisher's or venue's rules on declaring AI use and on submission limits, read from its own pages on the date given. */
const VenueSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    /** Other names that select this policy when they appear in the venue field. */
    aliases: z.array(z.string()).default([]),
    source: z.string().url(),
    checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** The date the policy page itself gives, if it gives one. */
    policyDate: z.string().optional(),
    placement: z.enum(["before-references", "acknowledgments", "end"]),
    heading: z.string(),
    /** Statement wording for the two modes, with {tools} {purpose} {sections} {extent} {date} {evaluation}. */
    write: z.string(),
    revise: z.string(),
    coverLetter: z.string().optional(),
    ...VenueLimits,
  })
  .superRefine((v, ctx) => {
    // "Nothing invented": a limit without its source page and the day it was read is not accepted.
    const SOURCE_FIELDS = ["guidelines", "guidelinesChecked", "aiDeclaration"];
    const stated = Object.entries(v).filter(([k, x]) => k in VenueLimits && !SOURCE_FIELDS.includes(k) && (Array.isArray(x) ? x.length > 0 : x !== undefined)).map(([k]) => k);
    if (stated.length && !(v.guidelines && v.guidelinesChecked)) ctx.addIssue({ code: "custom", message: `${stated.join(", ")} need "guidelines" (the venue's own page) and "guidelinesChecked" (the day you read it)`, path: ["guidelines"] });
  });
export type VenuePolicy = z.infer<typeof VenueSchema> & { notes: string[]; source: string; file: string };

export interface Skills {
  genres: Genre[];
  fields: FieldPack[];
  venues: VenuePolicy[];
  errors: string[];
}

const BUILTIN_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "skills");

function parseSkillFile(file: string): { meta: unknown; bullets: string[] } {
  const text = readFileSync(file, "utf8").replace(/^﻿/, "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error("missing the --- YAML header ---");
  const bullets = m[2]!
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[-*]\s+/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, ""));
  return { meta: YAML.parse(m[1]!), bullets };
}

function readKind<T>(dir: string, schema: z.ZodType<T>, errors: string[], keepSource = false): (T & { bullets: string[]; source: string; file: string })[] {
  if (!existsSync(dir)) return [];
  const out: (T & { bullets: string[]; source: string; file: string })[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".md")).sort()) {
    const file = join(dir, f);
    try {
      const { meta, bullets } = parseSkillFile(file);
      const parsed = schema.safeParse(meta);
      if (!parsed.success) errors.push(`${file}: ${z.prettifyError(parsed.error)}`);
      else out.push({ ...parsed.data, bullets, file, source: keepSource ? (parsed.data as { source: string }).source : file });
    } catch (e) {
      errors.push(`${file}: ${(e as Error).message}`);
    }
  }
  return out;
}

let builtinCache: Skills | null = null;

/** Built-in skills plus any extra skill folders; a later folder overrides an earlier one with the same id. */
export function loadSkills(extraDirs: string[] = []): Skills {
  const dirs = [BUILTIN_DIR, ...extraDirs];
  if (extraDirs.length === 0 && builtinCache) return builtinCache;
  const errors: string[] = [];
  const genres = new Map<string, Genre>();
  const fields = new Map<string, FieldPack>();
  const venues = new Map<string, VenuePolicy>();
  for (const d of dirs) {
    // `source` in a venue file is the policy page; readKind's own "source" (the file path) is kept as `file`.
    for (const v of readKind(join(d, "venues"), VenueSchema, errors, true)) venues.set(v.id, { ...v, notes: v.bullets });
    for (const g of readKind(join(d, "genres"), GenreSchema, errors)) genres.set(g.id, { ...g, style: g.bullets });
    for (const f of readKind(join(d, "fields"), FieldSchema, errors)) fields.set(f.id, { ...f, conventions: f.bullets });
  }
  const skills = { genres: [...genres.values()], fields: [...fields.values()], venues: [...venues.values()], errors };
  if (extraDirs.length === 0) builtinCache = skills;
  return skills;
}

export function findGenre(skills: Skills, id: string | undefined): Genre {
  return skills.genres.find((g) => g.id === id) ?? skills.genres.find((g) => g.id === "research-article") ?? skills.genres[0]!;
}

export function findField(skills: Skills, id: string | undefined): FieldPack {
  return skills.fields.find((f) => f.id === id) ?? skills.fields.find((f) => f.id === "general") ?? skills.fields[0]!;
}

/** The policy a venue name selects: its id, or one of its names appearing in it ("IEEE Access" selects IEEE). */
export function findVenue(skills: Skills, venue: string | undefined): VenuePolicy | undefined {
  const name = venue?.trim();
  if (!name) return undefined;
  const exact = skills.venues.find((v) => v.id === name.toLowerCase() || v.label.toLowerCase() === name.toLowerCase());
  if (exact) return exact;
  const mentions = (alias: string) => new RegExp(`(?<![\\p{L}\\d])${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, alias === alias.toUpperCase() ? "u" : "iu").test(name);
  return skills.venues.find((v) => v.aliases.some(mentions));
}

// Older API, kept for callers that only need the built-ins.
export const PAPER_TYPES: Genre[] = loadSkills().genres;
export const FIELD_PACKS: FieldPack[] = loadSkills().fields;
export const paperType = (id: string) => findGenre(loadSkills(), id);
export const fieldPack = (id: string) => findField(loadSkills(), id);

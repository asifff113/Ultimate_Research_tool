// The shapes of the extraction matrix: columns, cells and the matrix file. Pure data, no files, no model.

import { z } from "zod";

export const COLUMN_TYPES = ["text", "number", "number-unit", "yes-no", "one-of"] as const;
export const ColumnType = z.enum(COLUMN_TYPES);
export type ColumnType = z.infer<typeof ColumnType>;

export const TYPE_LABELS: Record<ColumnType, string> = {
  text: "Text",
  number: "Number",
  "number-unit": "Number with unit",
  "yes-no": "Yes or no",
  "one-of": "One of a list",
};

export const Column = z.object({
  /** Lower case letters, digits and hyphens. Cells are stored under it. */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  name: z.string().min(1),
  /** What to find, in the words of the researcher ("sample size of the main analysis"). */
  instruction: z.string().default(""),
  type: ColumnType.default("text"),
  /** The allowed values of a "one of a list" column. */
  options: z.array(z.string()).default([]),
});
export type Column = z.infer<typeof Column>;

export const CELL_STATUSES = ["extracted", "not found", "dropped", "checked by you", "edited by you"] as const;
export const CellStatus = z.enum(CELL_STATUSES);
export type CellStatus = z.infer<typeof CellStatus>;

/** The statuses a person set. A run never changes a cell in one of them. */
export const isYours = (s: CellStatus) => s === "checked by you" || s === "edited by you";

export const HistoryEntry = z.object({
  time: z.string(),
  by: z.enum(["model", "you"]),
  action: z.enum(["extracted", "not found", "dropped", "checked", "unchecked", "edited", "cleared"]),
  /** The status the cell had before this entry. */
  from: z.string().default(""),
  status: CellStatus,
  value: z.string().default(""),
  quote: z.string().default(""),
  runId: z.string().default(""),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;

export const FLAG_TABLE = "check: from a table or figure";

export const ExtractedCell = z.object({
  value: z.string().default(""),
  /** Words copied from the work. Empty only for a cell that is not found or dropped, or a value you typed. */
  quote: z.string().default(""),
  /** "P7": the paragraph of the stored text the quote is in. */
  passage: z.string().default(""),
  section: z.string().default(""),
  page: z.number().default(0),
  fileId: z.number().nullable().default(null),
  fileName: z.string().default(""),
  /** True when the quote is in the work's title or abstract rather than in a stored file. */
  fromAbstract: z.boolean().default(false),
  source: z.string().default(""),
  license: z.string().default(""),
  status: CellStatus,
  /** Why the cell is dropped or not found, as a short code (a grounding reason, "wrong-type", "model-error"…). */
  reason: z.string().default(""),
  /** The same in plain words. */
  detail: z.string().default(""),
  /** Things a person should look at, such as "check: from a table or figure". */
  flags: z.array(z.string()).default([]),
  /** For a dropped cell: what the model said. It is not a result; it is kept so you can see what was refused. */
  rejected: z.object({ value: z.string(), quote: z.string() }).nullable().default(null),
  runId: z.string().default(""),
  time: z.string().default(""),
  history: z.array(HistoryEntry).default([]),
});
export type ExtractedCell = z.infer<typeof ExtractedCell>;

export const Matrix = z.object({
  version: z.literal(1).default(1),
  id: z.string(),
  title: z.string(),
  created: z.string(),
  updated: z.string(),
  columns: z.array(Column),
  /** The works (library ids), in row order. */
  works: z.array(z.number()),
  /** Cells by work id, then by column id. A missing cell has not been extracted yet. */
  rows: z.record(z.string(), z.record(z.string(), ExtractedCell)).default({}),
  /** The model of the last run, "provider:model", for the record. */
  model: z.string().default(""),
});
export type Matrix = z.infer<typeof Matrix>;

export const cellOf = (m: Matrix, workId: number, columnId: string): ExtractedCell | undefined => m.rows[String(workId)]?.[columnId];

/** The value a cell contributes to exports and scores: only a cell that holds a value counts. */
export const hasValue = (c: ExtractedCell | undefined): c is ExtractedCell => !!c && c.value.trim() !== "" && c.status !== "not found" && c.status !== "dropped";

// ---------- columns ----------

export const columnId = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "column";

/** What a column asks for, as a user-facing sentence and as a line for the model. */
export const typeHint = (c: Column): string => {
  switch (c.type) {
    case "number":
      return "a number (digits, as the paper writes it, for example 48 or 0.34)";
    case "number-unit":
      return "a number with its unit (for example twelve weeks, 12 weeks or 5 mg)";
    case "yes-no":
      return 'exactly "yes" or "no"';
    case "one-of":
      return `exactly one of: ${c.options.map((o) => `"${o}"`).join(", ")}`;
    default:
      return "a short phrase, in the paper's own words where possible";
  }
};

/** Checks a list of columns: unique ids, a name each, at least two options for "one of a list". Throws a plain message. */
export function checkColumns(columns: Column[]): Column[] {
  const seen = new Set<string>();
  for (const c of columns) {
    if (!c.name.trim()) throw new Error("Every column needs a name.");
    if (seen.has(c.id)) throw new Error(`Two columns are called "${c.name}". Give them different names.`);
    seen.add(c.id);
    if (c.type === "one-of" && c.options.filter((o) => o.trim()).length < 2) throw new Error(`The column "${c.name}" is "one of a list": give at least two allowed values.`);
  }
  return columns;
}

/** Fills in ids, trims text, and keeps ids unique. Accepts what a form or a command line gives. */
export function normalizeColumns(input: { id?: string; name: string; instruction?: string; type?: ColumnType; options?: string[] }[]): Column[] {
  const used = new Set<string>();
  const out = input.map((c) => {
    const name = c.name.replace(/\s+/g, " ").trim();
    let id = c.id && /^[a-z0-9][a-z0-9-]{0,40}$/.test(c.id) ? c.id : columnId(name);
    for (let n = 2; used.has(id); n++) id = `${columnId(name).slice(0, 36)}-${n}`;
    used.add(id);
    const type = c.type ?? "text";
    return { id, name, instruction: (c.instruction ?? "").trim(), type, options: type === "one-of" ? (c.options ?? []).map((o) => o.trim()).filter(Boolean) : [] };
  });
  return checkColumns(out);
}

// ---------- presets ----------

export interface Preset {
  id: string;
  name: string;
  instruction: string;
  type: ColumnType;
}

const OLD_DESIGN_INSTRUCTION = "the study design (for example randomised controlled trial, cohort, case-control, cross-sectional, qualitative)";
export const SAMPLE_SIZE_TERMS = "participants students pupils respondents enrolled patients sample of";
export const FOLLOW_UP_TERMS = "followed duration timing delayed retest measured weeks months years days term rounds";

/** Columns most reviews want. All are editable once added. */
export const PRESETS: Preset[] = [
  { id: "design", name: "Study design", instruction: "the design of this paper itself (for example randomised controlled trial, cohort, case-control, cross-sectional, qualitative, systematic review or meta-analysis). For a review, give the type of review, not the designs of the included studies", type: "text" },
  { id: "population", name: "Population", instruction: "who was studied: the participants, the setting and the country", type: "text" },
  { id: "n", name: "Sample size", instruction: "the number of participants in the main analysis (sample size, sample of, N, students, pupils, respondents, enrolled, patients)", type: "number" },
  { id: "intervention", name: "Intervention", instruction: "the intervention, exposure or method that was tested", type: "text" },
  { id: "comparator", name: "Comparator", instruction: "what the intervention was compared with (control group, placebo, usual care, baseline method)", type: "text" },
  { id: "outcome", name: "Main outcome", instruction: "the primary outcome, or the main measure the study reports", type: "text" },
  { id: "effect", name: "Effect size with CI", instruction: "the main effect size with its confidence interval (for example odds ratio, risk ratio, mean difference, with the 95% CI)", type: "text" },
  { id: "follow-up", name: "Follow-up", instruction: "the length of follow-up, the time until the outcome was measured, or the interval between measurements. Use the duration stated by the paper, whether written in words or digits", type: "number-unit" },
  { id: "funding", name: "Funding", instruction: "who funded the study (funded by, grant, supported by, sponsor)", type: "text" },
  { id: "limitations", name: "Limitations stated by the authors", instruction: "the limitations that the authors themselves state", type: "text" },
];

/** Use the updated instruction for an existing, unedited study-design preset. */
export function extractionInstruction(column: Column): string {
  return column.id === "study-design" && column.instruction === OLD_DESIGN_INSTRUCTION ? presetColumn("design").instruction : column.instruction;
}

export const presetColumn = (id: string): Column => {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`There is no preset column "${id}". Presets: ${PRESETS.map((x) => x.id).join(", ")}.`);
  return { id: columnId(p.name), name: p.name, instruction: p.instruction, type: p.type, options: [] };
};

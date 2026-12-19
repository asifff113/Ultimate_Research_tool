// A paper project is a plain folder. Inputs are files you edit; generated state lives in .urt/.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join, basename, extname } from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { type BibEntry, parseBib } from "./bib.ts";
import { type Cell, type Table, cellsOf, tableFromCsv } from "./tables.ts";
import { numbersIn } from "./refs.ts";
import { type FieldPack, type Genre, type VenuePolicy, findField, findGenre, findVenue, loadSkills } from "./packs.ts";

export const ModelConfig = z.object({
  /** One of PROVIDERS in llm.ts, e.g. ollama, lmstudio, anthropic, openai, gemini, openrouter, groq, mistral, deepseek, xai, together, azure, openai-compatible. */
  provider: z.string().default("ollama"),
  name: z.string().default("qwen3.8:27b"),
  baseUrl: z.string().optional(),
  apiKeyEnv: z.string().optional(),
  /** Command-line providers: the command that reads a prompt on stdin and prints the reply. */
  command: z.string().optional(),
  /** Ignored by Anthropic models, which do not accept sampling parameters. */
  temperature: z.number().min(0).max(2).default(0.4),
  maxTokens: z.number().int().positive().default(8192),
  /** Anthropic only: how much effort the model puts in. */
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  timeoutSeconds: z.number().int().positive().default(1800),
  /** Ollama only: context window to load the model with, and whether thinking models should think. */
  contextTokens: z.number().int().positive().default(16384),
  think: z.boolean().default(false),
  /** auto = one paragraph per request for local models (steadier), whole sections for hosted models (better flow). */
  draftUnit: z.enum(["auto", "section", "paragraph"]).default("auto"),
});
export type ModelConfig = z.infer<typeof ModelConfig>;

export const ProjectConfig = z.object({
  title: z.string().default("Untitled paper"),
  authors: z.array(z.string()).default([]),
  field: z.string().default("general"),
  /** Genre id (skills/genres/<id>.md). "paperType" is the older name and still accepted. */
  genre: z.string().optional(),
  /** "write": the paper is written from notes and tables. "revise": an existing draft is rewritten. */
  mode: z.enum(["write", "revise"]).default("write"),
  /** Append an AI-use statement to exports. Journals differ on what they require. */
  disclosure: z.boolean().default(true),
  paperType: z.string().default("research-article"),
  venue: z.string().optional(),
  spelling: z.enum(["US", "UK"]).default("US"),
  /** The study design. It tells the checker which claims the data can support (see URT501). */
  design: z.enum(["rct", "experiment", "quasi-experiment", "cohort", "case-control", "cross-sectional", "qualitative", "simulation", "review"]).optional(),
  model: ModelConfig.default(ModelConfig.parse({})),
  tables: z.record(z.string(), z.object({ caption: z.string().optional() })).default({}),
});
export type ProjectConfig = z.infer<typeof ProjectConfig>;

export interface Sample {
  file: string;
  text: string;
}

export interface Project {
  dir: string;
  config: ProjectConfig;
  notes: string;
  tables: Table[];
  cells: Map<string, Cell>;
  bib: BibEntry[];
  bibKeys: Set<string>;
  samples: Sample[];
  notesNumbers: Set<string>;
  genre: Genre;
  field: FieldPack;
  /** The AI-use policy selected by `venue`, when there is one for it. */
  venue?: VenuePolicy;
  /** Problems in skill files, shown to the user instead of failing. */
  skillErrors: string[];
}

export const paths = (dir: string) => ({
  config: join(dir, "urt.yaml"),
  notes: join(dir, "notes.md"),
  results: join(dir, "results"),
  bib: join(dir, "refs.bib"),
  /** Figure specifications: chart type and column mappings, edited by hand or by `urt figure`. */
  figures: join(dir, "figures.json"),
  /** Method and pipeline diagrams: stages, nodes and edges with the ledger claims behind them. */
  diagrams: join(dir, "diagrams.json"),
  samples: join(dir, "samples"),
  skills: join(dir, "skills"),
  state: join(dir, ".urt"),
  ledger: join(dir, ".urt", "ledger.json"),
  outline: join(dir, ".urt", "outline.json"),
  draft: join(dir, ".urt", "draft.json"),
  log: join(dir, ".urt", "log.jsonl"),
  out: join(dir, "out"),
});

const readIf = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");

export function loadProject(dir: string): Project {
  const p = paths(dir);
  if (!existsSync(p.config)) throw new Error(`No urt.yaml in ${dir}. Run "urt init" there first.`);
  const raw = YAML.parse(readFileSync(p.config, "utf8")) ?? {};
  const parsed = ProjectConfig.safeParse(raw);
  if (!parsed.success) throw new Error(`urt.yaml is invalid:\n${z.prettifyError(parsed.error)}`);
  const config = parsed.data;

  const tables: Table[] = [];
  if (existsSync(p.results)) {
    for (const f of readdirSync(p.results).filter((f) => extname(f).toLowerCase() === ".csv").sort()) {
      const name = basename(f, extname(f));
      tables.push(tableFromCsv(name, join("results", f), readFileSync(join(p.results, f), "utf8"), config.tables[name]?.caption));
    }
  }
  const cells = new Map<string, Cell>();
  for (const t of tables) for (const c of cellsOf(t)) cells.set(c.ref, c);

  const bib = parseBib(readIf(p.bib));
  const samples: Sample[] = existsSync(p.samples)
    ? readdirSync(p.samples)
        .filter((f) => [".md", ".txt", ".tex"].includes(extname(f).toLowerCase()))
        .sort()
        .map((f) => ({ file: join("samples", f), text: readFileSync(join(p.samples, f), "utf8") }))
    : [];
  const notes = readIf(p.notes);

  const skills = loadSkills(existsSync(p.skills) ? [p.skills] : []);
  return {
    dir,
    config,
    notes,
    tables,
    cells,
    bib,
    bibKeys: new Set(bib.map((b) => b.key)),
    samples,
    notesNumbers: numbersIn(notes),
    genre: findGenre(skills, config.genre ?? config.paperType),
    field: findField(skills, config.field),
    venue: findVenue(skills, config.venue),
    skillErrors: skills.errors,
  };
}

export function readState<T>(file: string, schema: z.ZodType<T>): T | null {
  if (!existsSync(file)) return null;
  const parsed = schema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  return parsed.success ? parsed.data : null;
}

export function writeState(file: string, data: unknown) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
}

/** Append-only record of what was sent to which model. Feeds the disclosure statement. */
export interface LogEntry {
  time: string;
  action: string;
  provider: string;
  model: string;
  remote: boolean;
  inputChars: number;
  outputChars: number;
  detail?: string;
  /** "lookup": a database search. "review": a model that read the paper but wrote none of it. */
  kind?: "lookup" | "review";
}

export function appendLog(dir: string, entry: Omit<LogEntry, "time">) {
  const p = paths(dir);
  mkdirSync(p.state, { recursive: true });
  appendFileSync(p.log, JSON.stringify({ time: new Date().toISOString(), ...entry }) + "\n", "utf8");
}

export function readLog(dir: string): LogEntry[] {
  return readIf(paths(dir).log)
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LogEntry);
}

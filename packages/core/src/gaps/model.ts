// What the gap finder works on: a matrix, the works behind its rows, and the choices a person made.

import { z } from "zod";
import { cellOf, hasValue, type ExtractedCell, type Matrix } from "../matrix/model.ts";
import { SynonymGroup } from "./normalise.ts";

/** The works of a matrix as the tool needs them. Built from the library by `workInfos`, or by hand in a test. */
export interface WorkInfo {
  id: number;
  title: string;
  authors: string[];
  year: string;
}
export type WorkInfos = Record<number, WorkInfo>;

export const gapWorkLabel = (w: WorkInfo | undefined, id: number): string => (w ? `${w.authors[0] ? `${w.authors[0]}${w.authors.length > 1 ? " et al." : ""}, ` : ""}${w.title}${w.year ? ` (${w.year})` : ""}` : `work ${id}`);

/** One axis of the grid: a matrix column, or "year" (the year of the work). `bin` groups numbers: 5 gives 2020–2024. */
export const Axis = z.object({ column: z.string().min(1), bin: z.number().int().positive().optional() });
export type Axis = z.infer<typeof Axis>;

export const GapSettings = z.object({
  version: z.literal(1).default(1),
  matrixId: z.string(),
  axes: z.array(Axis).max(3).default([]),
  synonyms: z.array(SynonymGroup).default([]),
  /** Matrix columns that hold limitations or future work. Empty: found by name. */
  statedColumns: z.array(z.string()).default([]),
  populationColumn: z.string().default(""),
  outcomeColumn: z.string().default(""),
  effectColumn: z.string().default(""),
  /** Optional: a column that holds only the confidence interval. */
  ciColumn: z.string().default(""),
});
export type GapSettings = z.infer<typeof GapSettings>;

/** The cells that count as known: extracted by the model and passed its checks, or ticked or typed by you. */
export const isKnown = (c: ExtractedCell | undefined): c is ExtractedCell => hasValue(c);

/** Why a cell is not known. */
export type UnknownReason = "not found" | "dropped" | "not extracted yet";
export function unknownReason(m: Matrix, workId: number, columnId: string): UnknownReason | null {
  const c = cellOf(m, workId, columnId);
  if (!c) return "not extracted yet";
  if (c.value.trim() !== "" && c.status !== "not found" && c.status !== "dropped") return null;
  return c.status === "dropped" ? "dropped" : "not found";
}

/** "your matrix of 12 papers": the only scope any sentence of this tool speaks about. */
export const gapScopeOf = (m: Matrix): string => `your matrix of ${m.works.length} paper${m.works.length === 1 ? "" : "s"}`;

export const findColumn = (m: Matrix, idOrName: string) => m.columns.find((c) => c.id === idOrName || c.name.toLowerCase() === idOrName.toLowerCase());

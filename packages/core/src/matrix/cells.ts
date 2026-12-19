// What a person does to a cell: tick it as checked, overwrite it, or hand it back to the model. Each is
// recorded in the cell's history. A run never changes a cell in "checked by you" or "edited by you".

import { type ExtractedCell, type CellStatus, type HistoryEntry, type Matrix } from "./model.ts";

function cellFor(m: Matrix, workId: number, columnId: string): ExtractedCell {
  if (!m.works.includes(workId)) throw new Error(`Work ${workId} is not in this matrix.`);
  if (!m.columns.some((c) => c.id === columnId)) throw new Error(`There is no column "${columnId}" in this matrix.`);
  const cell = m.rows[String(workId)]?.[columnId];
  if (!cell) throw new Error("That cell has not been extracted yet.");
  return cell;
}

const entry = (cell: ExtractedCell, now: Date, action: HistoryEntry["action"], status: CellStatus, from: string): HistoryEntry => ({
  time: now.toISOString(),
  by: "you",
  action,
  from,
  status,
  value: cell.value,
  quote: cell.quote,
  runId: cell.runId,
});

/**
 * Ticks the cell as checked (checked = true), or takes the tick back. A tick keeps the value and the quote as
 * they are; taking it back restores the status the cell had before. A cell you edited stays edited.
 */
export function checkCell(m: Matrix, workId: number, columnId: string, checked: boolean, now: Date = new Date()): ExtractedCell {
  const cell = cellFor(m, workId, columnId);
  if (checked) {
    if (cell.status === "checked by you" || cell.status === "edited by you") return cell;
    cell.history.push(entry(cell, now, "checked", "checked by you", cell.status));
    cell.status = "checked by you";
  } else if (cell.status === "checked by you") {
    const ticked = [...cell.history].reverse().find((h) => h.action === "checked");
    const back = (ticked?.from as CellStatus | undefined) ?? "extracted";
    cell.history.push(entry(cell, now, "unchecked", back, "checked by you"));
    cell.status = back;
  }
  cell.time = now.toISOString();
  return cell;
}

/**
 * Overwrites the value with one you typed. The model's quote no longer shows your value, so it is cleared
 * unless you give a quote. The old value stays in the history.
 */
export function editCell(m: Matrix, workId: number, columnId: string, input: { value: string; quote?: string }, now: Date = new Date()): ExtractedCell {
  const cell = m.rows[String(workId)]?.[columnId] ?? blankCell(m, workId, columnId, now);
  const from = cell.status;
  cell.value = input.value.trim();
  cell.quote = (input.quote ?? "").trim();
  if (input.quote === undefined || !input.quote.trim()) Object.assign(cell, { passage: "", section: "", page: 0, fileId: null, fileName: "", fromAbstract: false });
  cell.status = "edited by you";
  cell.reason = "";
  cell.detail = "You typed this value.";
  cell.flags = [];
  cell.rejected = null;
  cell.runId = "";
  cell.source = "";
  cell.license = "";
  cell.time = now.toISOString();
  cell.history.push(entry(cell, now, "edited", "edited by you", from));
  m.rows[String(workId)] ??= {};
  m.rows[String(workId)]![columnId] = cell;
  return cell;
}

function blankCell(m: Matrix, workId: number, columnId: string, now: Date): ExtractedCell {
  if (!m.works.includes(workId)) throw new Error(`Work ${workId} is not in this matrix.`);
  if (!m.columns.some((c) => c.id === columnId)) throw new Error(`There is no column "${columnId}" in this matrix.`);
  return { value: "", quote: "", passage: "", section: "", page: 0, fileId: null, fileName: "", fromAbstract: false, source: "", license: "", status: "not found", reason: "", detail: "", flags: [], rejected: null, runId: "", time: now.toISOString(), history: [] };
}

/** Removes the cell, so the next run extracts it again. This is the only way to give a cell of yours back to the model. */
export function clearCell(m: Matrix, workId: number, columnId: string): void {
  cellFor(m, workId, columnId);
  delete m.rows[String(workId)]![columnId];
}


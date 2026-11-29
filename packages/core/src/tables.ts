// Results tables: CSV in, addressable cells out.
// Every cell gets a stable reference like `main.ours.accuracy` that the writer
// uses instead of typing numbers, so the paper can never disagree with the data.

export interface Cell {
  ref: string;
  table: string;
  row: string;
  col: string;
  raw: string;
  value: number | null;
  decimals: number;
}

export interface Table {
  name: string;
  file: string;
  caption?: string;
  rowHeader: string;
  columns: string[];
  rows: { label: string; cells: string[] }[];
}

export function slug(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

/** Parses the leading number of a cell such as "84.3", "84.3%", "0.81 ± 0.02", "1,204", "−3.2". */
export function parseNumber(raw: string): { value: number | null; decimals: number } {
  const s = raw.replace(/−/g, "-").trim();
  const m = s.match(/^[<>≈~]?\s*([-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/);
  // "0-54" or "1–7" is a range, not the number 0 or 1.
  if (!m || /^[<>]/.test(s) || /^\d+(?:\.\d+)?\s*[-–—]\s*\d/.test(s)) return { value: null, decimals: 0 };
  const numText = m[1]!.replace(/,/g, "");
  const value = Number(numText);
  if (!Number.isFinite(value)) return { value: null, decimals: 0 };
  const dot = numText.indexOf(".");
  const decimals = dot === -1 || /e/i.test(numText) ? 0 : numText.length - dot - 1;
  return { value, decimals };
}

export function tableFromCsv(name: string, file: string, text: string, caption?: string): Table {
  const grid = parseCsv(text);
  if (grid.length < 2) throw new Error(`${file}: needs a header row and at least one data row`);
  const header = grid[0]!;
  const width = Math.max(...grid.map((r) => r.length));
  const columns = header.slice(1).concat(Array(Math.max(0, width - header.length)).fill(""));
  const rows = grid.slice(1).map((r) => ({
    label: r[0] ?? "",
    cells: columns.map((_, i) => r[i + 1] ?? ""),
  }));
  return { name, file, caption, rowHeader: header[0] ?? "", columns, rows };
}

export function cellsOf(table: Table): Cell[] {
  const cells: Cell[] = [];
  const seen = new Set<string>();
  const uniq = (base: string) => {
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}_${n}`;
    seen.add(id);
    return id;
  };
  const rowIds = table.rows.map((r, i) => slug(r.label) || `row${i + 1}`);
  const colIds = table.columns.map((c, i) => slug(c) || `col${i + 1}`);
  table.rows.forEach((r, ri) => {
    r.cells.forEach((raw, ci) => {
      if (raw === "") return;
      const ref = uniq(`${slug(table.name)}.${rowIds[ri]}.${colIds[ci]}`);
      const { value, decimals } = parseNumber(raw);
      cells.push({ ref, table: table.name, row: r.label, col: table.columns[ci] ?? "", raw, value, decimals });
    });
  });
  return cells;
}

/** How a single cell is written into prose: the raw text minus a trailing "%" (the writer adds units). */
export function cellText(cell: Cell): string {
  return cell.raw.replace(/\s*%\s*$/, "");
}

// The coverage grid: what a matrix holds for two or three axes, and the cells that hold zero or one study.
// A gap here is "no study in your matrix", never "no study in the literature". Pure code, no model.

import { cellOf, type Matrix } from "../matrix/model.ts";
import { Axis, findColumn, gapScopeOf, unknownReason, type UnknownReason, type WorkInfos } from "./model.ts";
import { makeNormaliser, type SynonymGroup } from "./normalise.ts";

export interface AxisValue {
  key: string;
  label: string;
  /** Works that have this value (and a known value on every axis). */
  count: number;
  works: number[];
}

export interface GridCell {
  keys: string[];
  labels: string[];
  count: number;
  works: number[];
}

export interface UnknownWork {
  workId: number;
  /** The axes it has no known value on, with the reason. */
  missing: { axis: string; reason: UnknownReason | "not a number" | "no year" }[];
}

export interface Gap {
  keys: string[];
  labels: string[];
  count: 0 | 1;
  /** The one study of a cell that holds one. */
  works: number[];
  /** For each axis: the works that have this cell's value on it, so you can see why the cell is empty. */
  along: { axis: string; value: string; works: number[] }[];
  /** Works with no known value on some axis whose other values fit this cell: they might fill it. */
  mightFill: number[];
  text: string;
}

export interface Grid {
  matrixId: string;
  title: string;
  axes: { column: string; name: string; bin: number | null; values: AxisValue[] }[];
  /** Every combination of values, with its count. */
  cells: GridCell[];
  gaps: Gap[];
  /** Works placed in the grid. */
  counted: number;
  /** Works of the matrix. */
  total: number;
  /** Works missing a known value on at least one axis. They are counted apart and are not in any cell. */
  unknown: UnknownWork[];
  /** One plain sentence on what the grid covers. */
  coverage: string;
}

export const MAX_CELLS = 5000;
const YEAR = /\b(1[5-9]\d\d|20\d\d)\b/;
const NUMBER = /[-−]?\d[\d,]*(?:\.\d+)?/;

type Placed = { key: string; label: string; sort: number } | { unknown: UnknownWork["missing"][number]["reason"] };

const binLabel = (lo: number, bin: number) => (bin === 1 ? String(lo) : `${lo}–${lo + bin - 1}`);

function valueOnAxis(m: Matrix, works: WorkInfos, workId: number, axis: Axis, norm: ReturnType<typeof makeNormaliser>): Placed {
  const column = findColumn(m, axis.column);
  let raw: string;
  if (column) {
    const reason = unknownReason(m, workId, column.id);
    if (reason) return { unknown: reason };
    raw = cellOf(m, workId, column.id)!.value;
  } else if (axis.column === "year") {
    const y = YEAR.exec(works[workId]?.year ?? "")?.[1];
    if (!y) return { unknown: "no year" };
    raw = y;
  } else throw new Error(`There is no column "${axis.column}" in this matrix.`);
  if (axis.bin) {
    const n = Number(NUMBER.exec(raw)?.[0]?.replace(/,/g, "").replace("−", "-"));
    if (!Number.isFinite(n)) return { unknown: "not a number" };
    const lo = Math.floor(n / axis.bin) * axis.bin;
    return { key: `bin:${lo}`, label: binLabel(lo, axis.bin), sort: lo };
  }
  const v = norm(raw);
  return { key: v.key, label: v.label, sort: Number.NaN };
}

const SEP = "\u0001";

/** Counts the matrix by the chosen axes (two or three). Only cells that are known count; the rest are listed apart as unknown. */
export function buildGrid(m: Matrix, works: WorkInfos, axes: Axis[], synonyms: SynonymGroup[] = []): Grid {
  if (axes.length < 2 || axes.length > 3) throw new Error("Choose two or three axes for the grid.");
  const norm = makeNormaliser(synonyms);
  const names = axes.map((a) => (a.column === "year" && !findColumn(m, "year") ? "Year" : (findColumn(m, a.column)?.name ?? a.column)));

  const placed = new Map<number, { key: string; label: string; sort: number }[]>();
  const partial: { workId: number; keys: (string | null)[] }[] = [];
  const unknown: UnknownWork[] = [];
  for (const w of m.works) {
    const vals = axes.map((a) => valueOnAxis(m, works, w, a, norm));
    const missing = vals.flatMap((v, i) => ("unknown" in v ? [{ axis: names[i]!, reason: v.unknown }] : []));
    if (missing.length) {
      unknown.push({ workId: w, missing });
      partial.push({ workId: w, keys: vals.map((v) => ("key" in v ? v.key : null)) });
    } else placed.set(w, vals as { key: string; label: string; sort: number }[]);
  }

  // The values of each axis: numbers and bins in order, the rest by how many works have them.
  const axisValues = axes.map((a, i) => {
    const byKey = new Map<string, { key: string; label: string; count: number; works: number[]; sort: number; spellings: Map<string, number> }>();
    for (const [w, vals] of placed) {
      const v = vals[i]!;
      const e = byKey.get(v.key) ?? { key: v.key, label: v.label, count: 0, works: [] as number[], sort: v.sort, spellings: new Map<string, number>() };
      e.count++;
      e.works.push(w);
      e.spellings.set(v.label, (e.spellings.get(v.label) ?? 0) + 1);
      byKey.set(v.key, e);
    }
    const list = [...byKey.values()].map((e) => ({ ...e, label: [...e.spellings.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]![0] }));
    list.sort((x, y) => (a.bin || axes[i]!.column === "year" ? 0 : y.count - x.count) || (Number.isNaN(x.sort) ? x.label.localeCompare(y.label) : x.sort - y.sort));
    return list.map(({ key, label, count, works }) => ({ key, label, count, works }));
  });

  const size = axisValues.reduce((n, v) => n * Math.max(v.length, 1), 1);
  if (size > MAX_CELLS) throw new Error(`The grid would have ${size} cells. Choose columns with fewer different values, or merge wordings with the synonym list.`);

  const byCell = new Map<string, number[]>();
  for (const [w, vals] of placed) {
    const k = vals.map((v) => v.key).join(SEP);
    byCell.set(k, [...(byCell.get(k) ?? []), w]);
  }
  const cells: GridCell[] = [];
  const walk = (i: number, keys: string[], labels: string[]) => {
    if (i === axes.length) {
      const ws = byCell.get(keys.join(SEP)) ?? [];
      cells.push({ keys: [...keys], labels: [...labels], count: ws.length, works: ws });
      return;
    }
    for (const v of axisValues[i]!) walk(i + 1, [...keys, v.key], [...labels, v.label]);
  };
  if (axisValues.every((v) => v.length)) walk(0, [], []);

  const scope = gapScopeOf(m);
  const gaps: Gap[] = cells
    .filter((c) => c.count <= 1)
    .map((c): Gap => {
      const along = c.keys.map((k, i) => ({ axis: names[i]!, value: c.labels[i]!, works: axisValues[i]!.find((v) => v.key === k)!.works }));
      const mightFill = partial.filter((p) => p.keys.every((k, i) => k === null || k === c.keys[i])).map((p) => p.workId);
      const combo = c.labels.join(" × ");
      const text = c.count === 0 ? `No study in ${scope} has: ${combo}.` : `Only one study in ${scope} has: ${combo}.`;
      return { keys: c.keys, labels: c.labels, count: c.count as 0 | 1, works: c.works, along, mightFill, text };
    })
    // The best-supported gaps first: both values are common in the matrix, and the cell is still empty.
    .sort((a, b) => a.count - b.count || Math.min(...b.along.map((x) => x.works.length)) - Math.min(...a.along.map((x) => x.works.length)) || a.labels.join().localeCompare(b.labels.join()));

  return {
    matrixId: m.id,
    title: m.title,
    axes: axes.map((a, i) => ({ column: a.column, name: names[i]!, bin: a.bin ?? null, values: axisValues[i]! })),
    cells,
    gaps,
    counted: placed.size,
    total: m.works.length,
    unknown,
    coverage: `${placed.size} of ${m.works.length} papers in the matrix have a known value on every axis and are counted${unknown.length ? `; ${unknown.length} do not (not found, dropped or not extracted yet) and are listed apart as unknown` : ""}. Empty cells say what ${scope} holds, not what has been studied.`,
  };
}

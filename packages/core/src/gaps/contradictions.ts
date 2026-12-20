// Papers that studied the same population and the same outcome but whose effects point different ways, found by
// rule from the matrix: the sign of each effect and whether its confidence interval includes "no effect".
// Each side shows its quote. The rule reads the numbers as written; it does not know how a paper coded its
// groups, so every pair is something to read in both papers, never a verdict.

import { cellOf, type Matrix } from "../matrix/model.ts";
import { findColumn, isKnown, gapScopeOf, type WorkInfos } from "./model.ts";
import { makeNormaliser, type SynonymGroup } from "./normalise.ts";

export type Direction = "positive" | "negative" | "none" | "unknown";

export interface ParsedEffect {
  /** The sign of the estimate as written ("2.6 grade points lower" is negative). */
  direction: Direction;
  estimate: number | null;
  ci: [number, number] | null;
  /** True for ratios (odds, risk, hazard), whose "no effect" is 1, not 0. */
  ratio: boolean;
  /** Does the interval stay clear of "no effect"? null when no interval was written. */
  clear: boolean | null;
}

const NUM = String.raw`[-−+]?\d+(?:\.\d+)?`;
const RATIO_WORDS = /\b(?:odds ratio|risk ratio|relative risk|hazard ratio|rate ratio)\b/i;
const RATIO_ABBR = /\b(?:OR|RR|HR|IRR)\b/;
const NEGATIVE = /\b(?:lower|decreas\w*|reduc\w*|fewer|worse|declin\w*|drop\w*|negative|less)\b/i;
const num = (s: string) => Number(s.replace("−", "-").replace(/^\+/, ""));

/** The confidence interval written in a text: "95% CI 1.9 to 6.5", "CI: -3.9, -1.3", "(0.2–2.6)". */
export function parseCi(text: string): [number, number] | null {
  const t = text.replace(/−/g, "-").replace(/—/g, "–");
  const at = /\bCI\b|confidence interval/i.exec(t);
  const m = new RegExp(String.raw`(${NUM})\s*(?:to|,|;|–|-(?=\d))\s*(${NUM})`).exec(at ? t.slice(at.index) : t);
  if (!m) return null;
  const [a, b] = [num(m[1]!), num(m[2]!)];
  return a <= b ? [a, b] : [b, a];
}

/** The direction of an effect as written in the matrix: the estimate, its words, and its interval if there is one. */
export function parseEffect(effect: string, ciText = ""): ParsedEffect {
  const text = effect.replace(/−/g, "-");
  const ratio = RATIO_WORDS.test(text) || RATIO_ABBR.test(text);
  const ci = parseCi(ciText) ?? (/\bCI\b|confidence interval/i.test(text) ? parseCi(text) : null);
  const head = text.split(/\(?\b(?:95%?\s*)?(?:CI|confidence interval)\b/i)[0]!;
  const found = new RegExp(NUM).exec(head);
  let estimate = found ? num(found[0]) : null;
  if (estimate !== null && estimate > 0 && !ratio && NEGATIVE.test(head)) estimate = -estimate;
  const none = ratio ? 1 : 0;
  const direction: Direction = estimate === null ? "unknown" : estimate > none ? "positive" : estimate < none ? "negative" : "none";
  const clear = ci ? ci[0] > none || ci[1] < none : null;
  return { direction, estimate, ci, ratio, clear };
}

export interface Side {
  workId: number;
  effect: string;
  quote: string;
  passage: string;
  section: string;
  page: number;
  parsed: ParsedEffect;
  /** Other columns shown beside it (intervention, comparator …), so you can see what was compared. */
  context: { column: string; value: string }[];
}

export type ContradictionKind = "opposite" | "effect and none";

export interface Contradiction {
  kind: ContradictionKind;
  a: Side;
  b: Side;
  text: string;
}

export interface ContradictionGroup {
  population: string;
  outcome: string;
  sides: Side[];
  pairs: Contradiction[];
}

export interface ContradictionResult {
  groups: ContradictionGroup[];
  /** Works left out and why (a value is not known, or no direction could be read). */
  skipped: { workId: number; reason: string }[];
  /** Columns used, or the names still to choose when the matrix has no such column. */
  columns: { population: string; outcome: string; effect: string; ci: string };
  needs: string[];
  coverage: string;
}

export interface ContradictionOptions {
  population?: string;
  outcome?: string;
  effect?: string;
  ci?: string;
  /** Columns shown beside each side. Default: any column named intervention, comparator or exposure. */
  context?: string[];
  synonyms?: SynonymGroup[];
}

const guess = (m: Matrix, re: RegExp) => m.columns.find((c) => re.test(c.id) || re.test(c.name))?.id ?? "";

export function findContradictions(m: Matrix, works: WorkInfos, o: ContradictionOptions = {}): ContradictionResult {
  const norm = makeNormaliser(o.synonyms ?? []);
  const pick = (given: string | undefined, re: RegExp) => (given ? (findColumn(m, given)?.id ?? "") : guess(m, re));
  const cols = { population: pick(o.population, /population|participants/i), outcome: pick(o.outcome, /outcome/i), effect: pick(o.effect, /effect/i), ci: o.ci ? (findColumn(m, o.ci)?.id ?? "") : guess(m, /^ci$|confidence/i) };
  const needs = (["population", "outcome", "effect"] as const).filter((k) => !cols[k]);
  const scope = gapScopeOf(m);
  const empty = { groups: [], skipped: [], columns: cols, needs, coverage: "" };
  if (needs.length) return { ...empty, coverage: `Choose a column for: ${needs.join(", ")}. The matrix has no column named like that.` };

  const contextCols = (o.context ?? []).length ? (o.context ?? []).flatMap((c) => findColumn(m, c) ?? []) : m.columns.filter((c) => /intervention|comparator|exposure/i.test(c.id));
  const skipped: ContradictionResult["skipped"] = [];
  const byGroup = new Map<string, { population: string; outcome: string; sides: Side[] }>();
  for (const w of m.works) {
    const [pop, out, eff] = [cellOf(m, w, cols.population), cellOf(m, w, cols.outcome), cellOf(m, w, cols.effect)];
    if (!isKnown(pop) || !isKnown(out) || !isKnown(eff)) {
      skipped.push({ workId: w, reason: `${!isKnown(pop) ? "population" : !isKnown(out) ? "outcome" : "effect"} is not known in the matrix` });
      continue;
    }
    const ciCell = cols.ci ? cellOf(m, w, cols.ci) : undefined;
    const parsed = parseEffect(eff.value, isKnown(ciCell) ? ciCell.value : "");
    if (parsed.direction === "unknown") {
      skipped.push({ workId: w, reason: "no number could be read from the effect" });
      continue;
    }
    const [p, q] = [norm(pop.value), norm(out.value)];
    const key = `${p.key}\u0001${q.key}`;
    const g = byGroup.get(key) ?? { population: p.label, outcome: q.label, sides: [] };
    g.sides.push({ workId: w, effect: eff.value, quote: eff.quote, passage: eff.passage, section: eff.section, page: eff.page, parsed, context: contextCols.flatMap((c) => (isKnown(cellOf(m, w, c.id)) ? [{ column: c.name, value: cellOf(m, w, c.id)!.value }] : [])) });
    byGroup.set(key, g);
  }

  const title = (id: number) => works[id]?.title ?? `work ${id}`;
  const groups: ContradictionGroup[] = [...byGroup.values()]
    .filter((g) => g.sides.length >= 2)
    .map((g) => {
      const pairs: Contradiction[] = [];
      for (let i = 0; i < g.sides.length; i++) {
        for (let j = i + 1; j < g.sides.length; j++) {
          const [a, b] = [g.sides[i]!, g.sides[j]!];
          const kind = pairKind(a.parsed, b.parsed);
          if (!kind) continue;
          const read = (s: Side) => `"${title(s.workId)}" reports ${s.effect}${s.parsed.clear === false ? " (its interval includes no effect)" : ""}`;
          pairs.push({ kind, a, b, text: `${kind === "opposite" ? "In opposite directions" : "One shows an effect, the other none"} in ${scope}: ${read(a)}; ${read(b)}. Read both papers: groups may be coded the other way round.` });
        }
      }
      return { population: g.population, outcome: g.outcome, sides: g.sides, pairs };
    })
    .sort((a, b) => b.pairs.length - a.pairs.length || b.sides.length - a.sides.length || a.population.localeCompare(b.population));

  const shared = groups.length;
  return { groups, skipped, columns: cols, needs: [], coverage: `${shared} group${shared === 1 ? "" : "s"} of two or more papers in ${scope} share a population and an outcome (after your synonym list). ${skipped.length} paper${skipped.length === 1 ? " was" : "s were"} left out because a value is not known.` };
}

function pairKind(a: ParsedEffect, b: ParsedEffect): ContradictionKind | null {
  const sig = (p: ParsedEffect) => p.clear;
  if (sig(a) === false && sig(b) === false) return null;
  if ((sig(a) === true && sig(b) === false) || (sig(a) === false && sig(b) === true)) return "effect and none";
  const signs = [a.direction, b.direction];
  if (signs.includes("positive") && signs.includes("negative")) return "opposite";
  return null;
}

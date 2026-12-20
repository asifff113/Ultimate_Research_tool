// Exports of a built map: CSV of the nodes and of the edges, and a standalone SVG of the picture.

import { OKABE_ITO, SERIES_COLORS, VIRIDIS, esc, n, ramp } from "../svg.ts";
import type { Library } from "../library/index.ts";
import type { CitationMap, MapNode, MapWork } from "./model.ts";

const cell = (v: string | number | boolean): string => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const row = (cells: (string | number | boolean)[]) => `${cells.map(cell).join(",")}\r\n`;

/** One row per node drawn. */
export function nodesCsv(map: CitationMap): string {
  let out = row(["id", "title", "authors", "year", "venue", "doi", "citations", "seed", "roles", "in_library", "cluster", "cocitation_with_seeds", "coupling_with_seeds", "x", "y"]);
  for (const nd of map.nodes) out += row([nd.id, nd.title, nd.authors.join("; "), nd.year ?? "", nd.venue, nd.doi, nd.citations < 0 ? "" : nd.citations, nd.seed, nd.roles.join(" "), nd.inLibrary, nd.cluster, nd.cocitation, nd.coupling, nd.x, nd.y]);
  return out;
}

/** One row per edge drawn: "cites" goes from the citing work to the cited one. */
export function edgesCsv(map: CitationMap): string {
  const title = new Map(map.nodes.map((nd) => [nd.id, nd.title]));
  let out = row(["source", "target", "kind", "weight", "source_title", "target_title"]);
  for (const e of map.edges) out += row([e.source, e.target, e.kind, e.weight, title.get(e.source) ?? "", title.get(e.target) ?? ""]);
  return out;
}

/** The "cited together, not in your library" list. */
export function togetherCsv(map: CitationMap): string {
  let out = row(["id", "title", "authors", "year", "doi", "papers_citing_it_with_a_seed", "seeds"]);
  for (const t of map.notInLibrary) out += row([t.work.id, t.work.title, t.work.authors.join("; "), t.work.year ?? "", t.work.doi, t.count, t.seeds.map((s) => `${s.title} (${s.count})`).join("; ")]);
  return out;
}

export interface SvgOptions {
  layout?: "network" | "year";
  /** Size by citations or by the co-citation count with the seeds. */
  size?: "citations" | "cocitation";
  color?: "cluster" | "year";
  /** Edge kinds left out. */
  hide?: ("cites" | "cocitation" | "coupling")[];
  /** Label the seeds and this many of the biggest other nodes (default 12). */
  labels?: number;
}

/** Radius of a node: 5 to 16, by the square root of its value, so area follows the count. */
export function nodeRadius(value: number, max: number): number {
  return 5 + 11 * Math.sqrt(Math.max(0, value) / Math.max(1, max));
}

export const nodeValue = (nd: MapNode, size: "citations" | "cocitation"): number => (size === "citations" ? Math.max(0, nd.citations) : nd.cocitation);

export function nodeColor(nd: MapNode, color: "cluster" | "year", years: [number, number]): string {
  if (color === "cluster") return SERIES_COLORS[nd.cluster % SERIES_COLORS.length]!;
  if (nd.year === null) return "#999999";
  return ramp(VIRIDIS, years[1] === years[0] ? 0.5 : (nd.year - years[0]) / (years[1] - years[0]));
}

const EDGE_STYLE = { cites: { stroke: "#8a8a8a", dash: "", opacity: 0.55 }, cocitation: { stroke: OKABE_ITO.vermillion, dash: "6 3", opacity: 0.45 }, coupling: { stroke: OKABE_ITO.blue, dash: "2 3", opacity: 0.45 } } as const;

/** The map as a standalone SVG (the same picture as the screen). */
export function mapSvg(map: CitationMap, opts: SvgOptions = {}): string {
  const layout = opts.layout ?? "network";
  const size = opts.size ?? "citations";
  const color = opts.color ?? "cluster";
  const hide = new Set(opts.hide ?? []);
  const pos = (nd: MapNode) => (layout === "year" ? { x: nd.yx, y: nd.yy } : { x: nd.x, y: nd.y });
  const pad = 60;
  const xs = map.nodes.map((nd) => pos(nd).x);
  const ys = map.nodes.map((nd) => pos(nd).y);
  const w = (xs.length ? Math.max(...xs) - Math.min(...xs) : 0) + pad * 2;
  const h = (ys.length ? Math.max(...ys) - Math.min(...ys) : 0) + pad * 2;
  const ox = pad - (xs.length ? Math.min(...xs) : 0);
  const oy = pad - (ys.length ? Math.min(...ys) : 0);
  const max = Math.max(1, ...map.nodes.map((nd) => nodeValue(nd, size)));
  const yearList = map.nodes.flatMap((nd) => (nd.year === null ? [] : [nd.year]));
  const years: [number, number] = [Math.min(...yearList, Infinity), Math.max(...yearList, -Infinity)];
  const at = new Map(map.nodes.map((nd) => [nd.id, { ...pos(nd), x: pos(nd).x + ox, y: pos(nd).y + oy }]));
  const biggest = new Set([...map.nodes].filter((nd) => !nd.seed).sort((a, b) => nodeValue(b, size) - nodeValue(a, size) || (a.id < b.id ? -1 : 1)).slice(0, opts.labels ?? 12).map((nd) => nd.id));

  const edges = map.edges
    .filter((e) => !hide.has(e.kind) && at.has(e.source) && at.has(e.target))
    .map((e) => {
      const a = at.get(e.source)!;
      const b = at.get(e.target)!;
      const st = EDGE_STYLE[e.kind];
      return `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="${st.stroke}" stroke-opacity="${st.opacity}" stroke-width="${e.kind === "cites" ? 1 : n(Math.min(4, 1 + Math.log2(e.weight) * 0.6))}"${st.dash ? ` stroke-dasharray="${st.dash}"` : ""}><title>${esc(`${e.kind}: ${e.weight}`)}</title></line>`;
    });
  const dots = map.nodes.map((nd) => {
    const p = at.get(nd.id)!;
    const r = nodeRadius(nodeValue(nd, size), max);
    const tip = `${nd.title} (${nd.authors[0] ?? "unknown"}${nd.authors.length > 1 ? " et al." : ""}, ${nd.year ?? "n.d."}), ${nd.citations < 0 ? "citations unknown" : `${nd.citations} citations`}${nd.seed ? ", seed" : ""}${nd.inLibrary ? ", in your library" : ""}`;
    const label = nd.seed || biggest.has(nd.id) ? `<text x="${n(p.x)}" y="${n(p.y + r + 11)}" text-anchor="middle" font-size="10" fill="#222222" stroke="#ffffff" stroke-width="3" paint-order="stroke">${esc(nd.label)}</text>` : "";
    return `<g><circle cx="${n(p.x)}" cy="${n(p.y)}" r="${n(r)}" fill="${nodeColor(nd, color, years)}" fill-opacity="0.85" stroke="${nd.seed ? "#000000" : "#ffffff"}" stroke-width="${nd.seed ? 3 : 1}"${nd.inLibrary && !nd.seed ? ' stroke-dasharray="3 2"' : ""}><title>${esc(tip)}</title></circle>${label}</g>`;
  });
  const legendH = 18;
  const legend = `<text x="10" y="${n(h + legendH - 4)}" font-size="10" fill="#444444">${esc(`${map.title}: ${map.coverage.worksShown} of ${map.coverage.worksFound} works found. Grey: cites. Dashed red: co-cited. Dotted blue: coupled. Black ring: seed.`)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h + legendH)}" viewBox="0 0 ${n(w)} ${n(h + legendH)}" font-family="sans-serif"><title>${esc(map.title)}</title><rect width="100%" height="100%" fill="#ffffff"/>${edges.join("")}${dots.join("")}${legend}</svg>\n`;
}

/** Adds a work of the map to the library. Returns what happened ("added", "merged", ...). */
export function addMapWorkToLibrary(lib: Library, w: MapWork): { id: number; status: string } {
  const r = lib.addWork({ title: w.title, authors: w.authors, year: w.year ?? "", venue: w.venue, doi: w.doi, citations: w.citations, retracted: w.retracted, url: w.doi ? `https://doi.org/${w.doi}` : `https://openalex.org/${w.id}` }, { source: "openalex" });
  return { id: r.id, status: r.status };
}

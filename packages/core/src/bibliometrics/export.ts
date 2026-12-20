// Exports: CSV of nodes, edges, tables and years; GraphML (opens in Gephi); the two text files VOSviewer reads (a map
// file and a network file); and the map as a standalone SVG.

import { SERIES_COLORS, esc, n } from "../svg.ts";
import type { BibMap, BibNode, TableRow, YearTable } from "./model.ts";

const cell = (v: string | number | boolean): string => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const row = (cells: (string | number | boolean)[]) => `${cells.map(cell).join(",")}\r\n`;

/** One row per node drawn. The weight follows the counting method of the map. */
export function bibNodesCsv(map: BibMap): string {
  let out = row(["id", "label", "papers", "weight", "citations", "cluster", "x", "y"]);
  for (const nd of map.nodes) out += row([nd.id, nd.label, nd.papers, nd.weight, nd.citations, nd.cluster + 1, nd.x, nd.y]);
  return out;
}

/** One row per tie drawn. */
export function bibEdgesCsv(map: BibMap): string {
  const label = new Map(map.nodes.map((nd) => [nd.id, nd.label]));
  let out = row(["source", "target", "source_label", "target_label", "weight", "papers"]);
  for (const e of map.edges) out += row([e.source, e.target, label.get(e.source) ?? "", label.get(e.target) ?? "", e.weight, e.papers]);
  return out;
}

export function bibTableCsv(rows: TableRow[], what: string): string {
  let out = row([what, "id", "papers", "count", "citations"]);
  for (const r of rows) out += row([r.name, r.id, r.papers, r.count, r.citations]);
  return out;
}

export function bibYearsCsv(table: YearTable): string {
  let out = row(["year", "papers", "citations_received"]);
  for (const r of table.rows) out += row([r.year, r.papers, r.citations]);
  return out;
}

// XML 1.0 cannot hold most control characters.
const xml = (s: string) => esc(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""));

/** The map as GraphML, an undirected graph. Gephi reads `label` and the edge `weight` as they are. */
export function bibGraphml(map: BibMap): string {
  const keys: [string, string, string, string][] = [
    ["label", "node", "label", "string"],
    ["papers", "node", "papers", "int"],
    ["nweight", "node", "weight", "double"],
    ["citations", "node", "citations", "int"],
    ["cluster", "node", "cluster", "int"],
    ["x", "node", "x", "double"],
    ["y", "node", "y", "double"],
    ["weight", "edge", "weight", "double"],
    ["epapers", "edge", "papers", "int"],
  ];
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">',
    ...keys.map(([id, kind, name, type]) => `  <key id="${id}" for="${kind}" attr.name="${name}" attr.type="${type}"/>`),
    `  <graph id="${map.method.map}" edgedefault="undirected">`,
  ];
  for (const nd of map.nodes)
    lines.push(`    <node id="${xml(nd.id)}"><data key="label">${xml(nd.label)}</data><data key="papers">${nd.papers}</data><data key="nweight">${nd.weight}</data><data key="citations">${nd.citations}</data><data key="cluster">${nd.cluster + 1}</data><data key="x">${nd.x}</data><data key="y">${nd.y}</data></node>`);
  map.edges.forEach((e, i) => lines.push(`    <edge id="e${i}" source="${xml(e.source)}" target="${xml(e.target)}"><data key="weight">${e.weight}</data><data key="epapers">${e.papers}</data></edge>`));
  lines.push("  </graph>", "</graphml>", "");
  return lines.join("\n");
}

/**
 * The files for VOSviewer's "Create a map based on network data" (Open a map and network file): the map file
 * (tab separated, a header, one line per node: id, label, x, y, cluster, weight<Documents>, weight<Citations>)
 * and the network file (tab separated, no header: id, id, strength). Ids are the numbers 1 to n in the order of
 * the map file. Positions are the map's own layout scaled to between -1 and 1; clusters count from 1.
 */
export function bibVosviewerFiles(map: BibMap): { map: string; network: string } {
  const ids = new Map(map.nodes.map((nd, i) => [nd.id, i + 1]));
  const xs = map.nodes.map((nd) => nd.x);
  const ys = map.nodes.map((nd) => nd.y);
  const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
  const cy = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
  const half = Math.max(1, ...xs.map((x) => Math.abs(x - cx)), ...ys.map((y) => Math.abs(y - cy)));
  const at = (v: number, c: number) => Math.round(((v - c) / half) * 1e4) / 1e4;
  const tab = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim();
  const mapFile = ["id\tlabel\tx\ty\tcluster\tweight<Documents>\tweight<Citations>", ...map.nodes.map((nd) => [ids.get(nd.id), tab(nd.label), at(nd.x, cx), at(nd.y, cy), nd.cluster + 1, nd.papers, nd.citations].join("\t"))].join("\n") + "\n";
  const networkFile = map.edges.map((e) => [ids.get(e.source), ids.get(e.target), e.weight].join("\t")).join("\n") + (map.edges.length ? "\n" : "");
  return { map: mapFile, network: networkFile };
}

export interface MapSvgOptions {
  /** Label this many of the biggest nodes (default 40). */
  labels?: number;
}

const radius = (weight: number, max: number) => 5 + 13 * Math.sqrt(Math.max(0, weight) / Math.max(1e-9, max));

/** The map as a standalone SVG: circles sized by weight, coloured by cluster, ties as lines whose width follows their weight. */
export function bibMapSvg(map: BibMap, title: string, opts: MapSvgOptions = {}): string {
  const pad = 70;
  const xs = map.nodes.map((nd) => nd.x);
  const ys = map.nodes.map((nd) => nd.y);
  const w = (xs.length ? Math.max(...xs) - Math.min(...xs) : 0) + pad * 2;
  const h = (ys.length ? Math.max(...ys) - Math.min(...ys) : 0) + pad * 2;
  const ox = pad - (xs.length ? Math.min(...xs) : 0);
  const oy = pad - (ys.length ? Math.min(...ys) : 0);
  const at = new Map(map.nodes.map((nd) => [nd.id, { x: nd.x + ox, y: nd.y + oy }]));
  const max = Math.max(0, ...map.nodes.map((nd) => nd.weight));
  const maxTie = Math.max(0, ...map.edges.map((e) => e.weight));
  const labelled = new Set(map.nodes.slice(0, opts.labels ?? 40).map((nd) => nd.id)); // nodes come biggest first
  const edges = map.edges.map((e) => {
    const a = at.get(e.source)!;
    const b = at.get(e.target)!;
    return `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="#8a8a8a" stroke-opacity="0.5" stroke-width="${n(0.6 + 3.4 * (e.weight / Math.max(1e-9, maxTie)))}"><title>${esc(`${e.papers} paper${e.papers === 1 ? "" : "s"} together, weight ${e.weight}`)}</title></line>`;
  });
  const dots = map.nodes.map((nd: BibNode) => {
    const p = at.get(nd.id)!;
    const r = radius(nd.weight, max);
    const label = labelled.has(nd.id) ? `<text x="${n(p.x)}" y="${n(p.y + r + 11)}" text-anchor="middle" font-size="10" fill="#222222" stroke="#ffffff" stroke-width="3" paint-order="stroke">${esc(nd.label)}</text>` : "";
    return `<g><circle cx="${n(p.x)}" cy="${n(p.y)}" r="${n(r)}" fill="${SERIES_COLORS[nd.cluster % SERIES_COLORS.length]!}" fill-opacity="0.85" stroke="#ffffff" stroke-width="1"><title>${esc(`${nd.label}: ${nd.papers} paper${nd.papers === 1 ? "" : "s"}, weight ${nd.weight}, ${nd.citations} citations`)}</title></circle>${label}</g>`;
  });
  const m = map.method;
  const note = `${title}: ${map.nodes.length} ${m.map === "coauthors" ? "authors" : "keywords"}, ${map.edges.length} ties, ${m.counting} counting, at least ${m.minPapers} paper${m.minPapers === 1 ? "" : "s"}. Colour: cluster. Size: ${m.counting === "full" ? "papers" : "share of papers"}.`;
  const total = h + 18;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(total)}" viewBox="0 0 ${n(w)} ${n(total)}" font-family="sans-serif"><title>${esc(title)}</title><rect width="100%" height="100%" fill="#ffffff"/>${edges.join("")}${dots.join("")}<text x="10" y="${n(h + 14)}" font-size="10" fill="#444444">${esc(note)}</text></svg>\n`;
}

/** Papers and citations by year as a standalone SVG: bars for papers, a line for citations received. */
export function bibYearsSvg(table: YearTable, title: string): string {
  const rows = table.rows;
  const W = Math.max(360, rows.length * 24 + 80);
  const H = 260;
  const base = H - 40;
  const top = 24;
  const maxP = Math.max(1, ...rows.map((r) => r.papers));
  const maxC = Math.max(1, ...rows.map((r) => r.citations));
  const step = (W - 70) / Math.max(1, rows.length);
  const bw = Math.max(3, Math.min(18, step - 4));
  const bars = rows.map((r, i) => {
    const bh = (r.papers / maxP) * (base - top);
    return `<rect x="${n(50 + i * step)}" y="${n(base - bh)}" width="${n(bw)}" height="${n(bh)}" fill="#56B4E9"><title>${r.year}: ${r.papers} paper${r.papers === 1 ? "" : "s"}, ${r.citations} citations received</title></rect>`;
  });
  const pts = rows.map((r, i) => `${n(50 + i * step + bw / 2)},${n(base - (r.citations / maxC) * (base - top))}`);
  const labels = rows.map((r, i) => (i % Math.ceil(rows.length / 14) === 0 ? `<text x="${n(50 + i * step + bw / 2)}" y="${base + 14}" font-size="10" text-anchor="middle" fill="#222222">${r.year}</text>` : ""));
  const line = table.countYears ? `<polyline points="${pts.join(" ")}" fill="none" stroke="#D55E00" stroke-width="2"/>` : "";
  const note = `Bars: papers per year (up to ${maxP}). Line: citations received per year (up to ${maxC}), as OpenAlex counts them${table.countYears ? ` for ${table.countYears[0]} to ${table.countYears[1]}` : ""}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="sans-serif"><title>${esc(title)}</title><rect width="100%" height="100%" fill="#ffffff"/><text x="10" y="14" font-size="12" fill="#222222">${esc(title)}</text><line x1="46" y1="${base}" x2="${W - 10}" y2="${base}" stroke="#444444"/>${bars.join("")}${line}${labels.join("")}<text x="10" y="${H - 8}" font-size="10" fill="#444444">${esc(note)}</text></svg>\n`;
}

// `urt citation-map build|show|export|list|delete`: the citation map from the command line.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildCitationMap, deleteMap, edgesCsv, listMaps, mapSvg, nodesCsv, openAlexRef, openLibrary, readMap, saveMap, seedRefsFromLibrary, seedRefsFromSearch, togetherCsv, type CitationMap } from "@urt/core";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = { workspace?: string; title?: string; seeds?: string; works?: string; search?: string; cap?: string; refresh?: boolean; what?: string; out?: string; layout?: string; size?: string; color?: string };

const need = (x: string | undefined, usage: string): string => {
  if (!x) throw new Error(`Usage: ${usage}`);
  return x;
};

async function buildOf(workspace: string, id: string, v: V, say?: (m: string) => void, offline = false): Promise<CitationMap> {
  const lib = openLibrary(workspace);
  try {
    return await buildCitationMap(workspace, readMap(workspace, id), { lib, ...(v.refresh ? { refresh: true } : {}), ...(offline ? { offline: true } : {}), ...(say ? { say } : {}) });
  } finally {
    lib.close();
  }
}

function print(map: CitationMap) {
  console.log(`${bold(map.title)}\n${dim(map.coverage.line)}\n`);
  console.log(`${bold("Seeds")}`);
  for (const s of map.coverage.seeds) console.log(`  ${s.title} ${dim(`(${s.referencesRead}/${s.referencesTotal} references, ${s.citedByRead}/${s.citedByTotal} citing papers read)`)}`);
  const edges = map.coverage.edges;
  console.log(`\n${map.nodes.length} works drawn, ${edges.cites} citations, ${edges.cocitation} co-citation ties, ${edges.coupling} coupling ties, ${map.clusters.count} clusters (modularity ${map.clusters.modularity}).`);
  console.log(`\n${bold("Often cited together with your seeds, not in your library")}`);
  if (!map.notInLibrary.length) console.log(dim("  None."));
  for (const t of map.notInLibrary.slice(0, 15)) console.log(`  ${String(t.count).padStart(3)}  ${t.work.title} ${dim(`(${t.work.authors[0] ?? "unknown"}${t.work.authors.length > 1 ? " et al." : ""}, ${t.work.year ?? "n.d."}) with ${t.seeds.map((s) => `${s.title.slice(0, 30)} ×${s.count}`).join("; ")}`)}`);
  console.log(`\n${bold("Timeline")} ${dim("(works found per year; seeds in brackets)")}`);
  for (const y of map.timeline) console.log(`  ${String(y.year ?? "n.d.").padEnd(5)} ${"█".repeat(Math.min(60, y.works))} ${y.works}${y.seeds ? yellow(` [${y.seeds} seed]`) : ""}`);
}

async function citationMapCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (!sub || sub === "list") {
    const list = listMaps(workspace);
    if (!list.length) return void console.log(dim('No citation maps yet. Make one: urt citation-map build --title "My topic" --seeds 10.1000/abc,W123'));
    for (const m of list) console.log(`${bold(m.id)}  ${m.title} ${dim(`(${m.seeds.length} seeds, cap ${m.cap})`)}`);
    return;
  }
  if (sub === "build") {
    const refs = (v.seeds ?? "").split(/[\s,;]+/).filter(Boolean);
    const notes: string[] = [];
    if (v.works) {
      const lib = openLibrary(workspace);
      try {
        const r = seedRefsFromLibrary(lib, v.works.split(",").map((x) => Number(x.trim())).filter(Number.isFinite));
        refs.push(...r.refs);
        if (r.skipped.length) notes.push(`Left out (no DOI, PMID or arXiv id): ${r.skipped.join("; ")}`);
      } finally {
        lib.close();
      }
    }
    if (v.search) {
      const r = await seedRefsFromSearch(v.search, 5);
      say(`Search "${v.search}" gave ${r.titles.length} seed(s): ${r.titles.join("; ")}`);
      refs.push(...r.refs);
    }
    const bad = refs.filter((r) => !openAlexRef(r));
    if (bad.length) throw new Error(`Not a DOI, PMID, arXiv id or OpenAlex id: ${bad.join(", ")}.`);
    if (!refs.length) throw new Error("Choose seeds: --seeds <DOI or OpenAlex id, ...>, --works <library work ids> or --search <words>.");
    for (const n of notes) console.log(yellow(n));
    const map = saveMap(workspace, { title: v.title ?? "Citation map", seeds: refs, ...(v.cap ? { cap: Number(v.cap) } : {}) });
    say("Only DOIs, ids and search words are sent to OpenAlex.");
    const built = await buildOf(workspace, map.id, v, say);
    console.log(`${green("Saved")} ${bold(map.id)}.\n${dim(built.coverage.line)}\nShow it: urt citation-map show ${map.id}`);
    return;
  }
  const id = need(args[0], `urt citation-map ${sub} <map-id>`);
  if (sub === "show") return print(await buildOf(workspace, id, v, say, !v.refresh));
  if (sub === "export") {
    const map = await buildOf(workspace, id, v, undefined, true);
    const what = v.what ?? (v.out?.endsWith(".svg") ? "svg" : "nodes");
    const body =
      what === "nodes" ? nodesCsv(map) : what === "edges" ? edgesCsv(map) : what === "together" ? togetherCsv(map)
      : what === "svg" ? mapSvg(map, { ...(v.layout === "year" ? { layout: "year" as const } : {}), ...(v.size === "cocitation" ? { size: "cocitation" as const } : {}), ...(v.color === "year" ? { color: "year" as const } : {}) })
      : (() => { throw new Error("--what is nodes, edges, together or svg."); })();
    if (v.out) {
      writeFileSync(resolve(v.out), body, "utf8");
      console.log(`${green("Saved:")} ${resolve(v.out)}`);
    } else process.stdout.write(body);
    return;
  }
  if (sub === "delete") {
    deleteMap(workspace, id);
    console.log(`Deleted ${id}. What was read from OpenAlex stays in the cache.`);
    return;
  }
  throw new Error("Usage: urt citation-map build|show|export|list|delete ...");
}

const command: Command = {
  names: ["citation-map"],
  options: { seeds: { type: "string" }, works: { type: "string" }, search: { type: "string" }, cap: { type: "string" }, refresh: { type: "boolean" }, what: { type: "string" }, out: { type: "string" }, layout: { type: "string" }, size: { type: "string" }, color: { type: "string" } },
  order: 120,
  help: `  citation-map build|show|export|list|delete   Map what papers cite and what cites them (OpenAlex), with the papers often cited together
                    build --title "..." (--seeds 10.1000/abc,W123 | --works 1,2 | --search "words") [--cap 50]   show <id> [--refresh]
                    export <id> --what nodes|edges|together|svg [--out file] [--layout network|year --size citations|cocitation --color cluster|year]`,
  run: ({ dirArg, args, values }) => citationMapCommand(dirArg, args.slice(1), values as V),
};

export default command;

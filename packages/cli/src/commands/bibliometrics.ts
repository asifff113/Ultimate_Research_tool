// `urt bibliometrics coauthors|keywords|by-year|export|searches`: co-authorship and keyword maps, top tables and
// citations by year, for the library or a search, from OpenAlex.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { BibSettings, EXPORTS, analyseInput, bibExport, deleteSearch, listSearches, openLibrary, runSearch, type BibResult, type BibTables, type TableRow } from "@urt/core";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

type V = {
  workspace?: string; collection?: string; tag?: string; works?: string; search?: string; saved?: string; title?: string; cap?: string; counting?: string; "min-papers"?: string; "min-link"?: string; "max-nodes"?: string;
  "max-authors"?: string; keywords?: string; synonyms?: string; top?: string; what?: string; map?: string; out?: string; refresh?: boolean; offline?: boolean;
};

const num = (x: string | undefined, name: string): number | undefined => {
  if (x === undefined) return undefined;
  const n = Number(x);
  if (!Number.isFinite(n)) throw new Error(`--${name} needs a number.`);
  return n;
};

/** The settings the flags describe, for the map `map`. */
function settingsOf(v: V, map: "coauthors" | "keywords", savedId: string | undefined): BibSettings {
  const counting = v.counting ?? "full";
  if (counting !== "full" && counting !== "fractional") throw new Error("--counting is full or fractional.");
  const source = v.keywords ?? "auto";
  if (!["auto", "author", "openalex", "topics"].includes(source)) throw new Error("--keywords is auto, author, openalex or topics.");
  const cap = num(v.cap, "cap");
  const minPapers = num(v["min-papers"], "min-papers");
  const minLink = num(v["min-link"], "min-link");
  const maxNodes = num(v["max-nodes"], "max-nodes");
  const maxAuthors = num(v["max-authors"], "max-authors");
  const limit = num(v.top, "top");
  return BibSettings.parse({
    input: savedId ? { kind: "search", id: savedId } : { kind: "library", ...(v.collection ? { collection: v.collection } : {}), ...(v.tag ? { tag: v.tag } : {}), ...(v.works ? { workIds: v.works.split(",").map((x) => Number(x.trim())).filter(Number.isInteger) } : {}) },
    map,
    counting,
    keywordSource: source,
    synonyms: v.synonyms ? readFileSync(resolve(v.synonyms), "utf8") : "",
    ...(cap !== undefined ? { cap } : {}),
    ...(minPapers !== undefined ? { minPapers } : {}),
    ...(minLink !== undefined ? { minLink } : {}),
    ...(maxNodes !== undefined ? { maxNodes } : {}),
    ...(maxAuthors !== undefined ? { maxAuthors } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
}

const fixed = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function printTable(title: string, rows: TableRow[], counting: BibTables["counting"], count = 10) {
  console.log(`\n${bold(title)} ${dim(counting === "full" ? "(papers)" : "(fractional count; papers in brackets)")}`);
  if (!rows.length) return void console.log(dim("  None."));
  for (const r of rows.slice(0, count)) console.log(`  ${fixed(r.count).padStart(6)}${counting === "fractional" ? dim(` [${r.papers}]`) : ""}  ${r.name} ${dim(r.citations ? `${r.citations} citations` : "")}`);
}

function printMap(result: BibResult) {
  const { map, coverage } = result;
  console.log(`${dim(coverage.line)}\n`);
  for (const n of map.notes) console.log(dim(n));
  const m = map.method;
  console.log(`\n${map.nodes.length} ${m.map === "coauthors" ? "authors" : "keywords"} drawn (of ${map.counts.candidates}; at least ${m.minPapers} paper${m.minPapers === 1 ? "" : "s"}, at most ${m.maxNodes}), ${map.edges.length} ties, ${map.clusters.count} cluster${map.clusters.count === 1 ? "" : "s"} (modularity ${map.clusters.modularity}).`);
  if (map.counts.isolatedDropped) console.log(dim(`${map.counts.isolatedDropped} with no tie left out.`));
  console.log(`\n${bold("Biggest")} ${dim(`(${m.counting} counting; cluster number first)`)}`);
  for (const nd of map.nodes.slice(0, 15)) console.log(`  ${String(nd.cluster + 1).padStart(2)}  ${fixed(nd.weight).padStart(6)}  ${nd.label} ${dim(`${nd.papers} paper${nd.papers === 1 ? "" : "s"}, ${nd.citations} citations`)}`);
  console.log(`\n${bold("Strongest ties")}`);
  const label = new Map(map.nodes.map((nd) => [nd.id, nd.label]));
  for (const e of [...map.edges].sort((a, b) => b.weight - a.weight || b.papers - a.papers).slice(0, 10)) console.log(`  ${fixed(e.weight).padStart(6)}  ${label.get(e.source)} — ${label.get(e.target)} ${dim(`${e.papers} paper${e.papers === 1 ? "" : "s"}`)}`);
}

function printYears(result: BibResult) {
  const y = result.years;
  console.log(`${dim(result.coverage.line)}\n`);
  if (!y.rows.length) return void console.log("No years known.");
  const max = Math.max(1, ...y.rows.map((r) => r.papers));
  console.log(`${bold("Year")}  ${bold("Papers")}  ${bold("Cited that year")}`);
  for (const r of y.rows) console.log(`${String(r.year).padEnd(5)} ${"█".repeat(Math.round((r.papers / max) * 30)).padEnd(30)} ${String(r.papers).padStart(3)}  ${r.citations ? String(r.citations).padStart(6) : dim("     -")}`);
  console.log(dim(`\nCitations received are OpenAlex's yearly counts${y.countYears ? ` (${y.countYears[0]} to ${y.countYears[1]}; it keeps about ten years)` : " (none were found)"}. ${y.withCounts} of ${result.coverage.found} papers have them.${y.noYear ? ` ${y.noYear} paper${y.noYear === 1 ? " has" : "s have"} no year.` : ""}`));
}

async function bibliometricsCommand(sub: string | undefined, args: string[], v: V) {
  const workspace = resolve(v.workspace ?? "papers");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (sub === "searches") {
    if (args[0] === "delete") {
      if (!args[1]) throw new Error("Usage: urt bibliometrics searches delete <id>");
      deleteSearch(workspace, args[1]);
      return void console.log(`Deleted search ${args[1]}. What was read from OpenAlex stays in the cache.`);
    }
    const list = listSearches(workspace);
    if (!list.length) return void console.log(dim('No saved searches. Make one: urt bibliometrics coauthors --search "words"'));
    for (const s of list) console.log(`${bold(s.id)}  ${s.query} ${dim(`(${s.ids.length} of ${s.total} papers, fetched ${s.fetched_at.slice(0, 10)})`)}`);
    return;
  }
  if (sub !== "coauthors" && sub !== "keywords" && sub !== "by-year" && sub !== "export") throw new Error("Usage: urt bibliometrics coauthors|keywords|by-year|export|searches ...  (see urt --help)");

  // The input: the library (all, a collection or a tag), a saved search, or a new search.
  let savedId = v.saved;
  if (v.search) {
    if (v.offline) throw new Error("--search asks OpenAlex; leave out --offline, or use --saved <id> for a search you saved.");
    say(`Searching OpenAlex. Only your search words are sent.`);
    const s = await runSearch(workspace, { query: v.search, ...(v.title ? { title: v.title } : {}) }, { ...(num(v.cap, "cap") ? { cap: num(v.cap, "cap")! } : {}), say });
    say(`Saved the search as ${bold(s.id)}: ${s.ids.length} of ${s.total} papers.`);
    savedId = s.id;
  }
  const map = sub === "keywords" || (sub === "export" && v.map === "keywords") ? "keywords" : "coauthors";
  const settings = settingsOf(v, map, savedId);
  const lib = openLibrary(workspace);
  let result: BibResult;
  try {
    if (!v.offline) say("Papers not read yet are fetched from OpenAlex: only DOIs, PMIDs, arXiv ids and OpenAlex ids are sent.");
    result = await analyseInput(workspace, settings, { lib, ...(v.offline ? { offline: true } : {}), ...(v.refresh ? { refresh: true } : {}), ...(v.offline ? {} : { say }) });
  } finally {
    lib.close();
  }

  if (sub === "coauthors" || sub === "keywords") {
    printMap(result);
    if (sub === "coauthors") {
      printTable("Top authors", result.tables.authors, result.tables.counting);
      printTable("Top institutions", result.tables.institutions, result.tables.counting, 8);
      printTable("Top countries", result.tables.countries, result.tables.counting, 8);
    } else printTable("Top keywords", result.tables.keywords, result.tables.counting, 15);
    printTable("Top venues", result.tables.venues, result.tables.counting, 8);
    console.log(dim("\nExport: urt bibliometrics export --what graphml|nodes|edges|vos-map|vos-network|svg --out file (same flags)"));
    return;
  }
  if (sub === "by-year") return printYears(result);

  const what = v.what ?? "nodes";
  const f = bibExport(result, what, savedId ?? "library");
  if (v.out) {
    writeFileSync(resolve(v.out), f.body, "utf8");
    console.log(`${green("Saved:")} ${resolve(v.out)}${what === "vos-map" ? yellow("  (VOSviewer also needs the network file: --what vos-network)") : ""}`);
  } else process.stdout.write(f.body);
}

const command: Command = {
  names: ["bibliometrics"],
  options: {
    collection: { type: "string" }, tag: { type: "string" }, works: { type: "string" }, search: { type: "string" }, saved: { type: "string" }, title: { type: "string" }, cap: { type: "string" }, counting: { type: "string" },
    "min-papers": { type: "string" }, "min-link": { type: "string" }, "max-nodes": { type: "string" }, "max-authors": { type: "string" }, keywords: { type: "string" }, synonyms: { type: "string" },
    top: { type: "string" }, what: { type: "string" }, map: { type: "string" }, out: { type: "string" }, refresh: { type: "boolean" }, offline: { type: "boolean" },
  },
  order: 125,
  help: `  bibliometrics coauthors|keywords|by-year|export|searches   Maps of authors and keywords, top tables and citations by year (OpenAlex)
                    Input: the library, or --collection <path> / --tag <name> / --works 1,2,3 (library work ids), or --search "words" (asks OpenAlex, saved under --title), or --saved <id>
                    --counting full|fractional  --min-papers N  --min-link X  --max-nodes N  --max-authors N  --cap 300  --top 20  --offline  --refresh
                    keywords: --keywords auto|author|openalex|topics  --synonyms <file: "name = variant; variant" a line>
                    export --what ${EXPORTS.join("|")} [--map coauthors|keywords] [--out file]`,
  run: ({ dirArg, args, values }) => bibliometricsCommand(dirArg, args.slice(1), values as V),
};

export default command;

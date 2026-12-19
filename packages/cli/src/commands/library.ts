// `urt library`: list, show, import, export, tag, note, remove, restore, fetch and stats of the library of a
// workspace (default: papers/). The parsing of the words is separate from running them, so it can be tested alone.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { exportBibtex, exportCsv, exportRis, fetchOpenFullTexts, importFile, importReadingList, importZotero, openLibrary, type FetchResult, type Library, type LibraryImportReport, type WorkFilter } from "@urt/core";
import { bold, cyan, dim, green, red, yellow } from "../ui.ts";
import type { Command, Values } from "./index.ts";

const USAGE = `Usage: urt library <list|show|import|export|tag|collect|note|remove|restore|fetch|stats> ...
  list [--tag <t>] [--collection <path>] [--year <y>] [--text "<words>"] [--removed]
  show <id>
  import <file.bib|file.ris|file.json|zotero|reading-list> [--tag <t>] [--collection <path>]
  export <bib|ris|csv> [-o <file>]  (the same filters as list)
  tag <id> <name> [--untag]      collect <id> <collection> [--untag]
  note <id> <text>
  remove <id> [--reason "<why>"]      restore <id>
  fetch <id>|--all [--force]
  stats`;

export type LibraryAction =
  | { do: "list"; filter: WorkFilter }
  | { do: "show"; id: number }
  | { do: "import"; from: string; tags: string[]; collection?: string }
  | { do: "export"; format: "bib" | "ris" | "csv"; filter: WorkFilter; out?: string }
  | { do: "tag"; id: number; name: string; untag: boolean }
  | { do: "collect"; id: number; name: string; untag: boolean }
  | { do: "note"; id: number; text: string }
  | { do: "remove"; id: number; reason: string }
  | { do: "restore"; id: number }
  | { do: "fetch"; ids: number[] | "all"; force: boolean }
  | { do: "stats" };

const workId = (word: string | undefined, what: string): number => {
  const n = Number(word);
  if (!word || !Number.isInteger(n) || n < 1) throw new Error(`${what}: give the number of a work (see: urt library list).`);
  return n;
};

/** What the user typed → what to do. Throws a plain message when it makes no sense. */
export function parseLibraryArgs(args: string[], values: Values): LibraryAction {
  const [sub, ...rest] = args;
  const text = (k: string) => (typeof values[k] === "string" && (values[k] as string).trim() ? (values[k] as string).trim() : undefined);
  const filter = (): WorkFilter => {
    const f: WorkFilter = {};
    if (text("tag")) f.tag = text("tag");
    if (text("collection")) f.collection = text("collection");
    if (text("year")) {
      const y = Number(text("year"));
      if (!Number.isInteger(y)) throw new Error("--year needs a year, for example 2021.");
      f.year = y;
    }
    if (text("text")) f.text = text("text");
    if (values.removed) f.removed = "include";
    return f;
  };
  switch (sub) {
    case "list":
      return { do: "list", filter: filter() };
    case "show":
      return { do: "show", id: workId(rest[0], "show") };
    case "import":
      if (!rest[0]) throw new Error("Import what? Give a .bib, .ris or .json file, or zotero, or reading-list.");
      return { do: "import", from: rest[0], tags: text("tag") ? [text("tag")!] : [], collection: text("collection") };
    case "export": {
      const format = rest[0];
      if (format !== "bib" && format !== "ris" && format !== "csv") throw new Error("Export as bib, ris or csv: urt library export bib -o library.bib");
      return { do: "export", format, filter: filter(), out: text("out") };
    }
    case "tag":
    case "collect": {
      const name = rest.slice(1).join(" ").trim();
      if (!name) throw new Error(sub === "tag" ? "Usage: urt library tag <id> <name>" : "Usage: urt library collect <id> <collection>");
      return { do: sub, id: workId(rest[0], sub), name, untag: !!values.untag };
    }
    case "note": {
      const body = rest.slice(1).join(" ").trim();
      if (!body) throw new Error("Usage: urt library note <id> <text>");
      return { do: "note", id: workId(rest[0], "note"), text: body };
    }
    case "remove":
      return { do: "remove", id: workId(rest[0], "remove"), reason: text("reason") ?? "" };
    case "restore":
      return { do: "restore", id: workId(rest[0], "restore") };
    case "fetch":
      if (values.all) return { do: "fetch", ids: "all", force: !!values.force };
      return { do: "fetch", ids: [workId(rest[0], "fetch")], force: !!values.force };
    case "stats":
      return { do: "stats" };
    default:
      throw new Error(sub ? `urt library ${sub}: not a library command.\n${USAGE}` : USAGE);
  }
}

const authors = (a: string[]) => `${a.slice(0, 3).join(", ")}${a.length > 3 ? " et al." : ""}`;

function printImport(r: LibraryImportReport & { available?: boolean }) {
  if (r.available === false) return void console.log(yellow(r.notes.join("\n")));
  console.log(`${bold(`${r.format}:`)} ${r.found} found · ${green(`${r.added} added`)} · ${r.merged} merged${r.restored ? ` · ${r.restored} restored` : ""} · ${r.skipped} skipped · ${r.filesAttached} files attached`);
  for (const n of r.notes) console.log(yellow(`  ${n}`));
}

function printFetch(list: FetchResult[]) {
  for (const f of list) {
    const head = f.status === "fetched" ? green(`fetched from ${f.source}${f.license ? ` (${f.license})` : ", no licence stated"}`) : f.status === "has text" ? dim("already has text") : red("not found");
    console.log(`  ${f.workId}. ${f.title.slice(0, 70)}: ${head}`);
    if (f.status === "not found") for (const t of f.tried) console.log(dim(`       ${t}`));
  }
  const got = list.filter((f) => f.status === "fetched").length;
  console.log(`\n${got} of ${list.length} fetched. Only free copies are looked for: "not found" means not found in Europe PMC, Unpaywall or arXiv today, not that none exists.`);
}

async function execute(a: LibraryAction, lib: Library, say: (s: string) => void) {
  switch (a.do) {
    case "list": {
      const works = lib.listWorks({ ...a.filter, sort: "title" });
      for (const w of works) {
        const files = lib.listFiles(w.id);
        console.log(`${String(w.id).padStart(4)}  ${w.removed ? red("[removed] ") : ""}${w.retracted ? red("[retracted] ") : ""}${w.title}\n      ${dim(`${authors(w.authors)} ${w.year}${w.venue ? ` · ${w.venue}` : ""}${w.doi ? ` · ${w.doi}` : ""}${files.some((f) => f.parsed) ? " · full text" : ""}${lib.tagsOf(w.id).length ? ` · ${lib.tagsOf(w.id).join(", ")}` : ""}`)}`);
      }
      console.log(dim(`${works.length} work(s)`));
      return;
    }
    case "show": {
      const w = lib.getWork(a.id);
      if (!w) throw new Error(`No work number ${a.id} in the library.`);
      console.log(`${bold(w.title)}\n${authors(w.authors)} · ${w.year}${w.venue ? ` · ${w.venue}` : ""}${w.removed ? red(`\nRemoved ${w.removed.slice(0, 10)}${w.removedReason ? `: ${w.removedReason}` : ""}`) : ""}`);
      console.log(dim(`key ${w.citekey}${w.doi ? ` · doi ${w.doi}` : ""}${w.arxiv ? ` · arXiv ${w.arxiv}` : ""}${w.pmcid ? ` · ${w.pmcid}` : ""}\nfrom ${w.source || "unknown"}${w.fetchedAt ? ` on ${w.fetchedAt.slice(0, 10)}` : ""} · licence ${w.license || "not recorded"}`));
      const tags = lib.tagsOf(a.id);
      const collections = lib.collectionsOf(a.id).map((c) => c.path);
      if (tags.length) console.log(`Tags: ${tags.join(", ")}`);
      if (collections.length) console.log(`Collections: ${collections.join(", ")}`);
      if (w.abstract) console.log(`\n${w.abstract}`);
      for (const f of lib.listFiles(a.id)) console.log(dim(`File: ${f.name} (${f.kind}, ${f.parsed ? "text read" : f.parseError || "text not read"}) · from ${f.source || "unknown"} · licence ${f.license || "not recorded"}`));
      for (const n of lib.listNotes(a.id)) console.log(`\nNote (${n.created.slice(0, 10)}): ${n.text}`);
      for (const d of lib.listDecisions({ workId: a.id, history: true })) console.log(dim(`Decision at ${d.stage} by ${d.reviewer}: ${d.decision}${d.reason ? ` — ${d.reason}` : ""}`));
      return;
    }
    case "import": {
      const opts = { say, tags: a.tags, collection: a.collection };
      if (a.from === "zotero") return printImport(await importZotero(lib, opts));
      if (a.from === "reading-list") return printImport(await importReadingList(lib, resolve(lib.workspace, "literature"), opts));
      return printImport(await importFile(lib, resolve(a.from), opts));
    }
    case "export": {
      const text = a.format === "bib" ? exportBibtex(lib, a.filter) : a.format === "ris" ? exportRis(lib, a.filter) : exportCsv(lib, a.filter);
      if (!a.out) return void process.stdout.write(text);
      const file = resolve(a.out);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text, "utf8");
      console.log(`${green("Saved:")} ${file}`);
      return;
    }
    case "tag":
      if (a.untag) lib.removeTag(a.id, a.name);
      else lib.addTag(a.id, a.name);
      console.log(green(`${a.untag ? "Removed" : "Added"} tag "${a.name}" ${a.untag ? "from" : "to"} work ${a.id}.`));
      return;
    case "collect":
      if (a.untag) lib.removeFromCollection(a.id, a.name);
      else lib.addToCollection(a.id, a.name);
      console.log(green(`${a.untag ? "Took work" : "Put work"} ${a.id} ${a.untag ? "out of" : "in"} "${a.name}".`));
      return;
    case "note":
      lib.addNote(a.id, a.text);
      console.log(green(`Note added to work ${a.id}.`));
      return;
    case "remove":
      lib.removeWork(a.id, a.reason);
      console.log(green(`Work ${a.id} removed. Nothing is deleted: urt library restore ${a.id} brings it back.`));
      return;
    case "restore":
      lib.restoreWork(a.id);
      console.log(green(`Work ${a.id} is back in the library.`));
      return;
    case "fetch": {
      const ids = a.ids === "all" ? lib.listWorks({ hasText: false }).filter((w) => w.pmcid || w.doi || w.arxiv).map((w) => w.id) : a.ids;
      if (!ids.length) return void console.log("Every work with an identifier already has full text.");
      say("Looking for free full text. Only identifiers are sent (a PMC id to Europe PMC, a DOI and your Unpaywall email to Unpaywall, an arXiv id to arXiv).");
      return printFetch(await fetchOpenFullTexts(lib, ids, { force: a.force, say }));
    }
    case "stats": {
      const s = lib.stats();
      console.log(`${bold(`${s.works} works`)} (${s.removed} removed) · ${s.files} files (${s.filesParsed} with readable text, ${s.paragraphs} paragraphs) · ${s.tags} tags · ${s.collections} collections · ${s.notes} notes · ${s.decisions} decisions`);
      return;
    }
  }
}

const command: Command = {
  names: ["library"],
  options: {
    tag: { type: "string" }, collection: { type: "string" }, year: { type: "string" }, text: { type: "string" }, out: { type: "string", short: "o" },
    reason: { type: "string" }, workspace: { type: "string" }, removed: { type: "boolean" }, untag: { type: "boolean" }, all: { type: "boolean" }, force: { type: "boolean" },
  },
  order: 110,
  help: `  library list      Your papers: list [--tag <t>] [--collection <path>] [--year <y>] [--text "<words>"] [--removed]
  library show <id>      one work with its files, tags, notes, source and licence
  library import <file.bib|.ris|.json|zotero|reading-list> [--tag <t>] [--collection <path>]
  library export <bib|ris|csv> [-o <file>]   (same filters as list)
  library tag <id> <name>   collect <id> <collection>   note <id> <text>   (--untag takes a tag or collection away)
  library remove <id> [--reason "..."]   restore <id>   (a removed work is hidden, never deleted)
  library fetch <id>|--all [--force]   look for free full text: sends the id (and your Unpaywall email) to Europe PMC, Unpaywall or arXiv
  library stats     counts.   All of them take --workspace <folder> (default papers)`,
  run: async ({ args, values }) => {
    if (!args.length || args[0] === "help") return void console.log(USAGE);
    const action = parseLibraryArgs(args, values);
    const lib = openLibrary(resolve(typeof values.workspace === "string" ? values.workspace : "papers"));
    try {
      await execute(action, lib, (m) => console.log(`${cyan("›")} ${m}`));
    } finally {
      lib.close();
    }
  },
};

export default command;

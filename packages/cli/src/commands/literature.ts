// `urt search`: search OpenAlex, arXiv, PubMed and Europe PMC (and Semantic Scholar when named), keep results in a reading list, add them to a paper's refs.bib.

import { resolve, join } from "node:path";
import { addToBib, addToReadingList, addWorksToLibrary, libraryAddSummary, readReadingList, readState, Search, searchCoverage, searchLiterature, SOURCES, writeState, type Source } from "@urt/core";
import { toolModel, whereItRuns } from "../run.ts";
import { bold, cyan, dim, green, red, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

async function searchCommand(input: string, values: { claims?: boolean; source?: string; group?: boolean; keep?: string; add?: string; library?: string; to?: string; reading?: boolean; provider?: string; model?: string }) {
  const folder = resolve("papers", "literature");
  const lastFile = join(folder, "last-search.json");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (values.reading) {
    const items = readReadingList(folder).items;
    if (!items.length) return void console.log(dim("The reading list is empty. Add results with: urt search --keep 1,3"));
    for (const [i, x] of items.entries()) console.log(`  ${i + 1}. ${x.read ? dim("(read) ") : ""}${x.work.title} ${dim(`${x.work.authors[0] ?? ""} ${x.work.year} ${x.work.url}`)}${x.note ? `\n     ${x.note}` : ""}`);
    return;
  }
  if (values.keep || values.add || values.library) {
    const last = readState(lastFile, Search);
    if (!last) throw new Error("Search first.");
    const order = last.themes.flatMap((th) => th.works);
    const picked = (values.add ?? values.keep ?? values.library!).split(",").map((n) => {
      const work = last.works.find((w) => w.id === order[Number(n) - 1]);
      if (!work) throw new Error(`There is no result number ${n.trim()} in the last search.`);
      return work;
    });
    if (values.library) {
      const r = addWorksToLibrary(resolve("papers"), picked, { fetchedAt: last.createdAt });
      console.log(green(`Library: ${libraryAddSummary(r)}`));
    }
    if (values.keep) console.log(green(`Added ${addToReadingList(folder, picked)} work(s) to your reading list.`));
    if (values.add) {
      if (!values.to) throw new Error("Which paper? urt search --add 1,3 --to <paper-folder>");
      const r = addToBib(resolve(values.to), picked);
      for (const a of r.added) console.log(`${green("+")} @${a.key}  ${a.title}`);
      for (const a of r.skipped) console.log(dim(`  already there as @${a.key}: ${a.title}`));
    }
    return;
  }
  const paper = values.claims ? resolve(input || ".") : undefined;
  if (!values.claims && !input) throw new Error('Usage: urt search "<topic>"   or   urt search <paper-folder> --claims');
  const sources = values.source?.split(",").map((x) => x.trim().toLowerCase()) as Source[] | undefined;
  if (sources?.some((x) => !SOURCES.includes(x))) throw new Error(`Sources are: ${SOURCES.join(", ")}.`);
  const model = values.group ? await toolModel(values, paper, "literature themes") : undefined;
  if (model) say(`${whereItRuns(model).replace("the paper's text", "the titles of the results")}`);
  const search = await searchLiterature({ topic: input, project: paper, fromClaims: values.claims, sources, model, folder, say });
  writeState(lastFile, search);
  const byId = new Map(search.works.map((w) => [w.id, w]));
  console.log(`\n${bold(`${search.works.length} work(s)`)}${dim(`, grouped by ${search.groupedBy}`)}`);
  let n = 0;
  for (const theme of search.themes) {
    console.log(`\n${bold(theme.name)}`);
    for (const id of theme.works) {
      const w = byId.get(id)!;
      console.log(`  ${String(++n).padStart(3)}. ${w.retracted ? red("[retracted] ") : ""}${w.title}\n       ${dim(`${w.authors.slice(0, 3).join(", ")}${w.authors.length > 3 ? " et al." : ""} · ${w.year}${w.venue ? `  · ${w.venue}` : ""}${w.citations >= 0 ? ` · cited ${w.citations}×` : ""}${w.foundBy[0] !== "topic" ? ` · ${w.foundBy.join(", ")}` : ""}\n       ${w.url}`)}`);
    }
  }
  for (const note of search.notes) console.log(yellow(`\n${note}`));
  console.log(dim(`\n${searchCoverage(search).line}`));
  console.log(dim("\nKeep some: urt search --keep 1,3    Cite them: urt search --add 1,3 --to <paper-folder>"));
}

const command: Command = {
  names: ["search"],
  options: {
    claims: { type: "boolean" }, source: { type: "string" }, group: { type: "boolean" }, keep: { type: "string" }, add: { type: "string" }, library: { type: "string" },
    to: { type: "string" }, reading: { type: "boolean" }, provider: { type: "string" }, model: { type: "string" },
  },
  order: 30,
  help: `  search <topic>    Search OpenAlex, arXiv, PubMed, Europe PMC (the search words are sent to them); results grouped by theme
  search <paper> --claims   search for the claims of a paper
                    --source openalex,arxiv,pubmed,europepmc,semanticscholar (Semantic Scholar only when named)   --group (a model names the themes)
                    --keep 1,3  add results of the last search to your reading list   --reading  show it
                    --add 1,3 --to <paper>    add them to that paper's refs.bib
                    --library 1,3  add results to the library of the papers folder`,
  run: ({ args, values }) => searchCommand(args.join(" "), values as Parameters<typeof searchCommand>[1]),
};

export default command;

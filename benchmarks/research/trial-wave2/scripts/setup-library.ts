// Puts the 12 fictional corpus papers in a fresh library: the trial's workspace.
// Each paper's YAML header gives the work (title, authors, year, venue, DOI); the Markdown file is attached to it.
// `urt library import` reads only .bib/.ris/.json, so this uses the library's API directly.
// Run from the repository root: node benchmarks/research/trial-wave2/scripts/setup-library.ts [workspace]
import { readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { openLibrary } from "../../../../packages/core/src/index.ts";
import { CORPUS, readHeader, WORKSPACE } from "./common.ts";

const workspace = resolve(process.argv[2] ?? WORKSPACE);
if (existsSync(join(workspace, "library"))) rmSync(join(workspace, "library"), { recursive: true, force: true });
const lib = openLibrary(workspace);
try {
  for (const name of readdirSync(CORPUS).filter((f) => /^paper-\d+\.md$/.test(f)).sort()) {
    const path = join(CORPUS, name);
    const h = readHeader(readFileSync(path, "utf8"));
    const authors = (h.authors ?? "").replace(/^\[|\]$/g, "").split(",").map((a) => a.trim().replace(/^"(.*)"$/, "$1"));
    const work = lib.addWork({ title: h.title!, authors, year: Number(h.year), venue: h.venue ?? "", doi: h.doi ?? "", type: "article" }, { source: "trial-corpus" }).work;
    await lib.attachFile(work.id, path, { source: "trial-corpus" });
    console.log(`${name} -> work ${work.id}: ${work.title}`);
  }
  console.log(`${lib.listWorks().length} works in ${join(workspace, "library")}`);
} finally {
  lib.close();
}

// Maps on disk: <workspace>/library/citation-map/maps/<id>.json. Only the seeds and the cap are saved; the
// picture is computed from the cache, so the same map always gives the same picture.

import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { openAlexRef } from "../sources/openalex.ts";
import { clampCap, citationMapDir, writeJson } from "./fetch.ts";
import { MapDefinition } from "./model.ts";

export const mapsDir = (workspace: string) => join(citationMapDir(workspace), "maps");

const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const fileOf = (workspace: string, id: string) => {
  if (!ID.test(id)) throw new Error(`"${id}" is not a map id.`);
  return join(mapsDir(workspace), `${id}.json`);
};

export function readMap(workspace: string, id: string): MapDefinition {
  const file = fileOf(workspace, id);
  if (!existsSync(file)) throw new Error(`There is no citation map "${id}".`);
  return MapDefinition.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function listMaps(workspace: string): MapDefinition[] {
  const dir = mapsDir(workspace);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && ID.test(f.slice(0, -5)))
    .flatMap((f) => {
      try {
        return [readMap(workspace, f.slice(0, -5))];
      } catch {
        return []; // a file that cannot be read is left alone
      }
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "map";

/** Saves a new map, or the changes to `id`. Seeds are named for OpenAlex and made unique; 1 to 20 are allowed. */
export function saveMap(workspace: string, input: { id?: string; title: string; seeds: string[]; cap?: number }, now: Date = new Date()): MapDefinition {
  const seeds = [...new Set(input.seeds.map((s) => openAlexRef(s.trim())).filter(Boolean))];
  if (!seeds.length) throw new Error("Give at least one seed: a DOI, an OpenAlex id, an arXiv id or a PMID.");
  if (seeds.length > 20) throw new Error("A map takes at most 20 seeds.");
  let id = input.id;
  if (!id) {
    const base = slugOf(input.title);
    id = base;
    for (let i = 2; existsSync(fileOf(workspace, id)); i++) id = `${base}-${i}`;
  }
  const old = existsSync(fileOf(workspace, id)) ? readMap(workspace, id) : null;
  const map = MapDefinition.parse({ version: 1, id, title: input.title.trim() || "Citation map", seeds, cap: clampCap(input.cap ?? old?.cap), created: old?.created ?? now.toISOString(), updated: now.toISOString() });
  writeJson(fileOf(workspace, id), map);
  return map;
}

export function deleteMap(workspace: string, id: string): void {
  rmSync(fileOf(workspace, id), { force: true });
}

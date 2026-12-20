// Citation map: /api/citation-map/*. A map is a small file (its seeds); what OpenAlex said is cached, so showing
// a map needs no network. Reading from OpenAlex is the page's one job, started by "build" (and "refresh").

import {
  addMapWorkToLibrary, buildCitationMap, deleteMap, edgesCsv, listMaps, mapSvg, nodesCsv, openAlexRef, openLibrary, readMap, saveMap, seedRefsFromLibrary, seedRefsFromSearch, togetherCsv,
  type CitationMap, type Library, type SvgOptions,
} from "@urt/core";
import type { RouteFactory } from "./index.ts";

/** "10.1000/x, W123" or one per line: what a person types or pastes into the seeds box. */
export const splitSeeds = (text: string): string[] => text.split(/[\s,;]+/).filter(Boolean);

const citationMapRoutes: RouteFactory = (s) => {
  const withLibrary = async <T>(f: (lib: Library) => T | Promise<T>): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await f(lib);
    } finally {
      lib.close();
    }
  };
  /** The map from the cache. Throws a plain message when a seed has not been read yet. */
  const show = (id: string): Promise<CitationMap> => withLibrary((lib) => buildCitationMap(s.workspace, readMap(s.workspace, id), { offline: true, lib }));
  const svgOptions = (q: URLSearchParams): SvgOptions => ({
    ...(q.get("layout") === "year" ? { layout: "year" as const } : {}),
    ...(q.get("size") === "cocitation" ? { size: "cocitation" as const } : {}),
    ...(q.get("color") === "year" ? { color: "year" as const } : {}),
    hide: (q.get("hide") ?? "").split(",").filter((k): k is "cites" | "cocitation" | "coupling" => ["cites", "cocitation", "coupling"].includes(k)),
  });

  return async ({ res, url, route, json, busy, download }) => {
    const id = url.searchParams.get("id") ?? "";
    if (route === "GET state") {
      s.send(res, 200, { maps: listMaps(s.workspace), works: await withLibrary((lib) => lib.countWorks()) });
      return true;
    }
    if (route === "GET works") {
      const text = url.searchParams.get("text") ?? "";
      s.send(res, 200, {
        works: await withLibrary((lib) =>
          lib.listWorks({ ...(text ? { text } : {}), sort: "title", limit: 300 }).map((w) => ({ id: w.id, title: w.title, authors: w.authors.slice(0, 2).join(", "), year: w.year, usable: !!openAlexRef({ id: "", doi: w.doi, arxiv: w.arxiv, pmid: w.pmid, pmcid: w.pmcid }) })),
        ),
      });
      return true;
    }
    if (route === "GET get") {
      const def = readMap(s.workspace, id);
      try {
        s.send(res, 200, { definition: def, map: await show(id) });
      } catch (e) {
        // Not read from OpenAlex yet: the page offers to build it.
        s.send(res, 200, { definition: def, map: null, reason: (e as Error).message });
      }
      return true;
    }
    if (route === "POST create") {
      const b = await json<{ id?: string; title?: string; seeds?: string; workIds?: number[]; search?: string; cap?: number }>();
      const refs = splitSeeds(b.seeds ?? "");
      const notes: string[] = [];
      if (b.workIds?.length) {
        const r = await withLibrary((lib) => seedRefsFromLibrary(lib, b.workIds!));
        refs.push(...r.refs);
        if (r.skipped.length) notes.push(`Left out, because OpenAlex needs a DOI, PMID or arXiv id they do not have: ${r.skipped.join("; ")}.`);
      }
      if (b.search?.trim()) {
        const r = await seedRefsFromSearch(b.search.trim(), Math.max(1, 20 - refs.length));
        refs.push(...r.refs.slice(0, 5));
        if (!r.refs.length) notes.push("The search found nothing.");
      }
      const bad = refs.filter((r) => !openAlexRef(r));
      if (bad.length) throw new Error(`Not a DOI, PMID, arXiv id or OpenAlex id: ${bad.slice(0, 3).join(", ")}.`);
      const m = saveMap(s.workspace, { ...(b.id ? { id: b.id } : {}), title: b.title?.trim() || "Citation map", seeds: refs, ...(b.cap ? { cap: b.cap } : {}) });
      s.send(res, 200, { id: m.id, notes });
      return true;
    }
    if (route === "POST build") {
      if (busy()) return true;
      const b = await json<{ id: string; refresh?: boolean }>();
      const def = readMap(s.workspace, b.id);
      s.startJob("citation-map", async (say) => {
        say(`Reading ${def.seeds.length} seed paper(s) from OpenAlex (at most ${def.cap} references and ${def.cap} citing papers each). Only DOIs, ids and OpenAlex ids are sent.`);
        const map = await withLibrary((lib) => buildCitationMap(s.workspace, def, { refresh: b.refresh, lib, say }));
        say(map.coverage.line);
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST delete") {
      deleteMap(s.workspace, (await json<{ id: string }>()).id);
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST add") {
      const b = await json<{ id: string; work: string }>();
      const map = await show(b.id);
      const w = map.nodes.find((n) => n.id === b.work) ?? map.notInLibrary.find((t) => t.work.id === b.work)?.work;
      if (!w) throw new Error("That work is not on this map.");
      s.send(res, 200, await withLibrary((lib) => addMapWorkToLibrary(lib, w)));
      return true;
    }
    if (route === "GET export.nodes.csv" || route === "GET export.edges.csv" || route === "GET export.together.csv") {
      const map = await show(id);
      const kind = route.slice("GET export.".length, -4);
      download(`${id}-${kind}.csv`, "text/csv; charset=utf-8", kind === "nodes" ? nodesCsv(map) : kind === "edges" ? edgesCsv(map) : togetherCsv(map));
      return true;
    }
    if (route === "GET export.svg") {
      download(`${id}.svg`, "image/svg+xml", mapSvg(await show(id), svgOptions(url.searchParams)));
      return true;
    }
    return false;
  };
};

export default citationMapRoutes;

// Bibliometrics: /api/bibliometrics/*. Reading from OpenAlex is the page's one job ("read" and "search"); showing an
// analysis and exporting it use the cache only, so they need no network.

import { BibSettings, BIB_DEFAULT_CAP, BIB_MAX_CAP, analyseInput, bibExport, deleteSearch, listSearches, openLibrary, runSearch, settingsFromQuery, type Library } from "@urt/core";
import type { RouteFactory } from "./index.ts";

const bibliometricsRoutes: RouteFactory = (s) => {
  const withLibrary = async <T>(f: (lib: Library) => T | Promise<T>): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await f(lib);
    } finally {
      lib.close();
    }
  };

  return async ({ res, url, route, json, busy, download }) => {
    if (route === "GET state") {
      s.send(res, 200, await withLibrary((lib) => ({
        searches: listSearches(s.workspace).map((x) => ({ id: x.id, title: x.title, query: x.query, found: x.ids.length, total: x.total, fetched_at: x.fetched_at })),
        collections: lib.listCollections().map((c) => ({ path: c.path, works: c.works })),
        tags: lib.listTags(),
        works: lib.countWorks(),
        cap: { default: BIB_DEFAULT_CAP, max: BIB_MAX_CAP },
      })));
      return true;
    }
    if (route === "POST analyse") {
      const b = await json<{ settings: unknown }>();
      const settings = BibSettings.parse(b.settings);
      const result = await withLibrary((lib) => analyseInput(s.workspace, settings, { lib, offline: true }));
      s.send(res, 200, result);
      return true;
    }
    if (route === "POST read") {
      if (busy()) return true;
      const b = await json<{ settings: unknown; refresh?: boolean }>();
      const settings = BibSettings.parse(b.settings);
      s.startJob("bibliometrics", async (say) => {
        say("Reading the papers from OpenAlex. Only DOIs, PMIDs, arXiv ids and OpenAlex ids are sent.");
        const result = await withLibrary((lib) => analyseInput(s.workspace, settings, { lib, say, ...(b.refresh ? { refresh: true } : {}) }));
        say(result.coverage.line);
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST search") {
      if (busy()) return true;
      const b = await json<{ query: string; title?: string; cap?: number }>();
      if (!b.query?.trim()) throw new Error("Type the words to search for.");
      s.startJob("bibliometrics", async (say) => {
        say(`Searching OpenAlex. Only your search words (“${b.query.trim()}”) are sent.`);
        const saved = await runSearch(s.workspace, { query: b.query, ...(b.title?.trim() ? { title: b.title.trim() } : {}) }, { ...(b.cap ? { cap: b.cap } : {}), say });
        say(`Saved the search as “${saved.title}”: ${saved.ids.length} of ${saved.total} papers.`);
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST delete-search") {
      deleteSearch(s.workspace, (await json<{ id: string }>()).id);
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "GET export") {
      const settings = settingsFromQuery(url.searchParams);
      const result = await withLibrary((lib) => analyseInput(s.workspace, settings, { lib, offline: true }));
      const f = bibExport(result, url.searchParams.get("what") ?? "nodes", url.searchParams.get("title") || (settings.input.kind === "search" ? settings.input.id : "library"));
      download(f.name, f.type, f.body);
      return true;
    }
    return false;
  };
};

export default bibliometricsRoutes;

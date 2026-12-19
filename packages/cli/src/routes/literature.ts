// Literature search: /api/literature/*. The last search, the last related-papers lookup and the reading list are kept
// in the workspace's literature/ folder, with the search log (search-log.jsonl). "Add to library" puts works into the
// workspace's library.

import { join } from "node:path";
import { z } from "zod";
import {
  addToBib, addToReadingList, addWorksToLibrary, citeKey, enrichWithUnpaywall, findRelated, getSourceInfo, libraryAddSummary, readReadingList, readSearchLog,
  readState, RELATED_KINDS, RelatedResult, renderSearchLog, resolveKey, Search, searchCoverage, searchLiterature, snowball, SOURCES, defaultSources, toBibtex,
  updateReadingItem, writeState, readingFile, type Work,
} from "@urt/core";
import { whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const SourceList = z.array(z.enum(SOURCES)).min(1);
const hasKey = (env: string) => !!resolveKey(env)?.trim();

const literatureRoutes: RouteFactory = (s) => {
  const { known, modelFrom } = paperHelpers(s);
  const folder = join(s.workspace, "literature");
  const lastFile = join(folder, "last-search.json");
  const relatedFile = join(folder, "last-related.json");
  const lastSearch = () => readState(lastFile, Search);
  const lastRelated = () => readState(relatedFile, RelatedResult);
  const current = () => {
    const search = lastSearch();
    return {
      search,
      coverage: search ? searchCoverage(search) : null,
      related: lastRelated(),
      reading: readReadingList(folder),
      // Semantic Scholar is only offered, and only called, with the user's own key.
      keys: { openalex: hasKey("OPENALEX_API_KEY"), semanticscholar: hasKey("SEMANTIC_SCHOLAR_API_KEY"), unpaywall: hasKey("UNPAYWALL_EMAIL") },
      openalexKey: hasKey("OPENALEX_API_KEY"),
      sources: SOURCES.map((id) => ({ id, name: getSourceInfo(id)?.name ?? id, host: getSourceInfo(id)?.host ?? "" })),
      defaults: defaultSources(),
      log: readSearchLog(folder).slice(-100).reverse(),
    };
  };
  /** Works by id from the last search, the last related-papers lookup and the reading list. */
  const known_works = () => [...(lastSearch()?.works ?? []), ...(lastRelated()?.items.map((i) => i.work) ?? []), ...readReadingList(folder).items.map((i) => i.work)];
  const pick = (ids: string[]) => {
    const all = known_works();
    const found = (ids ?? []).map((id) => all.find((w) => w.id === id)).filter((w): w is Work => !!w);
    if (!found.length) throw new Error("Tick some works first.");
    return found;
  };
  /** When each work was fetched: the time of the search or lookup that returned it. */
  const fetchedAt = (w: Work) => (lastSearch()?.works.some((x) => x.id === w.id) ? lastSearch()!.createdAt : lastRelated()?.items.some((i) => i.work.id === w.id) ? lastRelated()!.createdAt : new Date().toISOString());
  /** Puts newer versions of works (for example with an open-access link) back where they are kept. */
  const replaceWorks = (works: Work[]) => {
    const by = new Map(works.map((w) => [w.id, w]));
    const search = lastSearch();
    if (search) writeState(lastFile, { ...search, works: search.works.map((w) => by.get(w.id) ?? w) });
    const related = lastRelated();
    if (related) writeState(relatedFile, { ...related, items: related.items.map((i) => ({ ...i, work: by.get(i.work.id) ?? i.work })) });
    const list = readReadingList(folder);
    writeState(readingFile(folder), { items: list.items.map((i) => ({ ...i, work: by.get(i.work.id) ?? i.work })) });
  };

  return async ({ res, route, json, busy, download }) => {
    if (route === "GET state") {
      s.send(res, 200, current());
      return true;
    }
    if (route === "POST search") {
      if (busy()) return true;
      const b = await json<{ topic?: string; dir?: string; fromClaims?: boolean; sources?: string[]; useModel?: boolean; model?: ModelChoice }>();
      const dir = known(b.dir);
      if (b.fromClaims && !dir) throw new Error("Choose a paper.");
      if (!b.fromClaims && !b.topic?.trim()) throw new Error("Type what you want to search for.");
      const sources = SourceList.parse(b.sources ?? defaultSources());
      if (sources.includes("semanticscholar") && !hasKey("SEMANTIC_SCHOLAR_API_KEY")) throw new Error("Semantic Scholar needs your own free key: save it first, then tick it.");
      const model = b.useModel ? modelFrom(b.model!, dir, "literature themes") : undefined;
      s.startJob("literature", async (say) => {
        if (model) say(whereItRuns(model).replace("the paper's text", "the titles of the results"));
        writeState(lastFile, await searchLiterature({ topic: b.topic, project: dir, fromClaims: b.fromClaims, sources, model, folder, say }));
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST related" || route === "POST snowball") {
      if (busy()) return true;
      const { ids, kinds } = await json<{ ids: string[]; kinds?: string[] }>();
      const seeds = pick(ids);
      const snow = route === "POST snowball";
      if (snow && seeds.length < 2) throw new Error("Tick two or more papers to snowball from.");
      if (!snow && seeds.length > 1) throw new Error("Choose one paper (to start from several, use snowball).");
      const only = z.array(z.enum(RELATED_KINDS)).parse(kinds ?? [...RELATED_KINDS]);
      s.startJob("literature", async (say) => {
        const opts = { folder, say, semanticScholar: !snow && hasKey("SEMANTIC_SCHOLAR_API_KEY") };
        writeState(relatedFile, snow ? await snowball(seeds, opts) : await findRelated(seeds, { ...opts, kinds: only }));
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST unpaywall") {
      if (busy()) return true;
      const { ids } = await json<{ ids: string[] }>();
      const works = pick(ids);
      if (!hasKey("UNPAYWALL_EMAIL")) throw new Error("Unpaywall needs your email: save it first. It is sent to Unpaywall with each DOI.");
      s.startJob("literature", async (say) => {
        say(`Asking Unpaywall about ${works.filter((w) => w.doi).length} DOI(s)`);
        const r = await enrichWithUnpaywall(works);
        replaceWorks(r.works);
        if (r.note) say(r.note);
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST keep") {
      const { ids } = await json<{ ids: string[] }>();
      const added = addToReadingList(folder, pick(ids));
      s.send(res, 200, { ...current(), added });
      return true;
    }
    if (route === "POST library") {
      const { ids } = await json<{ ids: string[] }>();
      const works = pick(ids);
      // Each work keeps the time of the search that found it.
      const results = works.map((w) => addWorksToLibrary(s.workspace, [w], { fetchedAt: fetchedAt(w) }));
      const total = results.reduce((n, r) => ({ added: n.added + r.added, merged: n.merged + r.merged, unchanged: n.unchanged + r.unchanged, restored: n.restored + r.restored, alreadyThere: n.alreadyThere + r.alreadyThere, items: [...n.items, ...r.items] }), { added: 0, merged: 0, unchanged: 0, restored: 0, alreadyThere: 0, items: [] as (typeof results)[number]["items"] });
      s.send(res, 200, { ...current(), library: { ...total, summary: libraryAddSummary(total) } });
      return true;
    }
    if (route === "PUT item") {
      const b = await json<{ ids: string[]; read?: boolean; note?: string; remove?: boolean }>();
      for (const id of b.ids ?? []) updateReadingItem(folder, id, { read: b.read, note: b.note, remove: b.remove });
      s.send(res, 200, current());
      return true;
    }
    if (route === "POST bib") {
      const { ids, dir } = await json<{ ids: string[]; dir: string }>();
      if (!known(dir)) throw new Error("Choose a paper.");
      const r = addToBib(dir, pick(ids));
      s.send(res, 200, { ...current(), ...r });
      return true;
    }
    if (route === "GET search-log.md") {
      download("search-log.md", "text/markdown; charset=utf-8", `${renderSearchLog(folder)}\n`);
      return true;
    }
    if (route === "GET reading.bib") {
      const taken = new Set<string>();
      const entries = readReadingList(folder).items.map(({ work }) => {
        const key = citeKey(work, taken);
        taken.add(key);
        return toBibtex(work, key);
      });
      download("reading-list.bib", "text/plain; charset=utf-8", `${entries.join("\n\n")}\n`);
      return true;
    }
    return false;
  };
};

export default literatureRoutes;

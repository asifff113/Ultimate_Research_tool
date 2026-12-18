// Literature search: /api/literature/*. The last search and the reading list are kept in the workspace's
// literature/ folder.

import { join } from "node:path";
import { z } from "zod";
import { addToBib, addToReadingList, citeKey, readReadingList, readState, resolveKey, Search, searchLiterature, toBibtex, updateReadingItem, writeState, type Source } from "@urt/core";
import { whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const literatureRoutes: RouteFactory = (s) => {
  const { known, modelFrom } = paperHelpers(s);
  const folder = join(s.workspace, "literature");
  const lastFile = join(folder, "last-search.json");
  const current = () => ({ search: readState(lastFile, Search), reading: readReadingList(folder), openalexKey: !!resolveKey("OPENALEX_API_KEY") });
  const pick = (ids: string[]) => {
    const all = [...(readState(lastFile, Search)?.works ?? []), ...readReadingList(folder).items.map((i) => i.work)];
    const found = ids.map((id) => all.find((w) => w.id === id)).filter((w): w is NonNullable<typeof w> => !!w);
    if (!found.length) throw new Error("Tick some works first.");
    return found;
  };

  return async ({ res, route, json, busy, download }) => {
    if (route === "GET state") {
      s.send(res, 200, current());
      return true;
    }
    if (route === "POST search") {
      if (busy()) return true;
      const b = await json<{ topic?: string; dir?: string; fromClaims?: boolean; sources?: Source[]; useModel?: boolean; model?: ModelChoice }>();
      const dir = known(b.dir);
      if (b.fromClaims && !dir) throw new Error("Choose a paper.");
      if (!b.fromClaims && !b.topic?.trim()) throw new Error("Type what you want to search for.");
      const sources = z.array(z.enum(["openalex", "arxiv"])).parse(b.sources ?? ["openalex", "arxiv"]);
      const model = b.useModel ? modelFrom(b.model!, dir, "literature themes") : undefined;
      s.startJob("literature", async (say) => {
        if (model) say(whereItRuns(model).replace("the paper's text", "the titles of the results"));
        writeState(lastFile, await searchLiterature({ topic: b.topic, project: dir, fromClaims: b.fromClaims, sources, model, say }));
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

// Citation check: /api/citation-check/*. The draft check runs as the page's one job and its report is saved in the
// paper (.urt/citation-check.json); citing statements are fetched when asked, with the user's own Semantic Scholar key,
// and are not saved. Corrections go to <workspace>/library/citation-check/labels.jsonl.

import { existsSync } from "node:fs";
import {
  CITING_LABELS, CITING_RULE, DRAFT_LABELS, DRAFT_RULE, checkCitationProject, citationFlags, citingStatements, createModel, libraryPaths, ModelConfig, openLibrary, readCitationProjectReport,
  recordCitationCorrection, resolveKey, s2IdOf, type CitationCheckKind,
} from "@urt/core";
import { whereItRuns } from "../run.ts";
import { paperHelpers, type ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const citationCheckRoutes: RouteFactory = (s) => {
  const { known } = paperHelpers(s);
  const withLibrary = async <T>(work: (lib: ReturnType<typeof openLibrary>) => Promise<T> | T): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await work(lib);
    } finally {
      lib.close();
    }
  };

  return async ({ res, url, route, json, busy }) => {
    if (route === "GET state") {
      const works = existsSync(libraryPaths(s.workspace).db) ? await withLibrary((lib) => lib.listWorks({ sort: "title" }).map((w) => ({ id: w.id, title: w.title, year: w.year, citekey: w.citekey, lookup: !!s2IdOf(w) }))) : [];
      s.send(res, 200, {
        projects: s.projects().map((p) => {
          const r = p.hasDraft ? readCitationProjectReport(s.workspace, p.dir) : null;
          return { ...p, last: r ? { checked: r.checked, model: r.model, byLabel: r.coverage.byLabel } : null };
        }),
        works,
        hasKey: !!resolveKey("SEMANTIC_SCHOLAR_API_KEY")?.trim(),
        labels: { draft: DRAFT_LABELS, citing: CITING_LABELS },
        rules: { draft: DRAFT_RULE, citing: CITING_RULE },
      });
      return true;
    }
    if (route === "GET report") {
      const dir = known(url.searchParams.get("dir") ?? "");
      const report = dir ? readCitationProjectReport(s.workspace, dir) : null;
      s.send(res, 200, { report, flags: report ? citationFlags(report) : [] });
      return true;
    }
    if (route === "POST check") {
      if (busy()) return true;
      const b = await json<{ dir?: string; model?: ModelChoice; open?: boolean }>();
      const dir = known(b.dir);
      if (!dir) throw new Error("Choose a paper.");
      if (!b.model?.name) throw new Error("Choose a model.");
      // Temperature 0: the same draft and library give the same labels.
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      s.startJob("citation-check", async (say) => {
        say(whereItRuns(model).replace("the paper's text", "each sentence that cites a work and the passages of that work"));
        await withLibrary((lib) => checkCitationProject(lib, dir, { model, say, licensed: b.open ? "open" : "recorded" }));
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST citing") {
      const b = await json<{ work?: number }>();
      const report = await withLibrary((lib) => citingStatements(lib, Number(b.work)));
      s.send(res, 200, { report });
      return true;
    }
    if (route === "POST correct") {
      const b = await json<{ kind?: CitationCheckKind; id?: string; label?: string; was?: string; note?: string }>();
      s.send(res, 200, { correction: recordCitationCorrection(s.workspace, { kind: b.kind as CitationCheckKind, id: b.id ?? "", label: b.label ?? "", was: b.was, note: b.note }) });
      return true;
    }
    return false;
  };
};

export default citationCheckRoutes;

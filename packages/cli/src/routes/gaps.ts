// Gap finder: /api/gaps/*. It reads a matrix (never changes it), keeps the choices for it in the workspace, and
// computes the grid, the stated limitations and the contradictions by code. A model is used only when you ask
// it to quote limitations the matrix has no column for, or to suggest wordings that belong together.

import {
  ModelConfig, buildGrid, contradictionsCsv, createModel, findContradictions, gapsMarkdown, gridCsv, groupByTheme, listMatrices, openLibrary, quoteStated, readGapFile, readMatrix, saveGapSettings,
  statedCsv, statedOf, suggestGroups, suggestSynonyms, workInfos, writeGapFile, findColumn, GapSettings, themeOf, type Library, type StatedItem,
} from "@urt/core";
import type { ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const gapsRoutes: RouteFactory = (s) => {
  const withLibrary = async <T>(f: (lib: Library) => T | Promise<T>): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await f(lib);
    } finally {
      lib.close();
    }
  };

  /** Everything the screen and the exports show, computed from the matrix and the saved choices. */
  const compute = (lib: Library, id: string) => {
    const m = readMatrix(s.workspace, id);
    const file = readGapFile(s.workspace, id);
    const st = file.settings;
    const works = workInfos(lib, m);
    let grid = null;
    let gridError = "";
    if (st.axes.length >= 2) {
      try {
        grid = buildGrid(m, works, st.axes, st.synonyms);
      } catch (e) {
        gridError = (e as Error).message;
      }
    }
    const stated = statedOf(m, file);
    const contradictions = findContradictions(m, works, { population: st.populationColumn, outcome: st.outcomeColumn, effect: st.effectColumn, ci: st.ciColumn, synonyms: st.synonyms });
    return { m, file, works, grid, gridError, stated, groups: groupByTheme(stated.items), contradictions };
  };

  return async ({ res, url, route, json, busy, download }) => {
    const id = url.searchParams.get("id") ?? "";
    if (route === "GET state") {
      s.send(res, 200, { matrices: listMatrices(s.workspace) });
      return true;
    }
    if (route === "GET get") {
      s.send(res, 200, await withLibrary((lib) => {
        const c = compute(lib, id);
        return {
          matrix: { id: c.m.id, title: c.m.title, works: c.m.works.length, columns: c.m.columns.map((x) => ({ id: x.id, name: x.name, type: x.type })) },
          settings: c.file.settings,
          works: c.works,
          grid: c.grid,
          gridError: c.gridError,
          stated: { source: c.stated.source, columns: c.stated.columns, groups: c.groups, quoted: c.file.quoted ? { model: c.file.quoted.model, time: c.file.quoted.time, dropped: c.file.quoted.dropped } : null },
          contradictions: c.contradictions,
        };
      }));
      return true;
    }
    if (route === "POST settings") {
      const b = await json<{ id: string } & Partial<GapSettings>>();
      const m = readMatrix(s.workspace, b.id);
      const parsed = GapSettings.partial().parse({ axes: b.axes, synonyms: b.synonyms, statedColumns: b.statedColumns, populationColumn: b.populationColumn, outcomeColumn: b.outcomeColumn, effectColumn: b.effectColumn, ciColumn: b.ciColumn });
      for (const a of parsed.axes ?? []) if (a.column !== "year" && !findColumn(m, a.column)) throw new Error(`There is no column "${a.column}" in this matrix.`);
      const clean = Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined));
      s.send(res, 200, { settings: saveGapSettings(s.workspace, b.id, clean) });
      return true;
    }
    if (route === "POST quote") {
      if (busy()) return true;
      const b = await json<{ id: string; model?: ModelChoice }>();
      const m = readMatrix(s.workspace, b.id);
      if (!b.model?.name) throw new Error("Choose a model.");
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      s.startJob("gaps", async (say) => {
        say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: passages of your papers are sent to this provider)" : " (local)"}`);
        const lib = openLibrary(s.workspace);
        try {
          const r = await quoteStated(lib, m, { model, say });
          const f = readGapFile(s.workspace, b.id);
          writeGapFile(s.workspace, b.id, { ...f, quoted: { model: `${model.provider}:${model.model}`, time: new Date().toISOString(), dropped: r.dropped, items: r.items } });
          say(`Done: ${r.items.length} quoted and checked against the papers, ${r.dropped} dropped because the quote was not in the paper.`);
        } finally {
          lib.close();
        }
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "POST suggest") {
      // A model's suggestion is only shown: nothing is saved until you accept it.
      const b = await json<{ id: string; what: "synonyms" | "themes"; column?: string; model?: ModelChoice }>();
      const m = readMatrix(s.workspace, b.id);
      if (!b.model?.name) throw new Error("Choose a model.");
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      if (b.what === "synonyms") {
        const col = findColumn(m, b.column ?? "");
        if (!col) throw new Error("Choose a column.");
        const values = m.works.flatMap((w) => (m.rows[String(w)]?.[col.id]?.value ? [m.rows[String(w)]![col.id]!.value] : []));
        s.send(res, 200, { synonyms: await suggestSynonyms(model, values), model: `${model.provider}:${model.model}` });
      } else {
        const items: StatedItem[] = statedOf(m, readGapFile(s.workspace, b.id)).items;
        const groups = await suggestGroups(model, items.map((x, i) => ({ id: i, text: x.text })), "limitations and future work stated by authors");
        s.send(res, 200, { groups: groups.map((g) => ({ label: g.label, items: g.ids.map((i) => ({ ...items[i]!, theme: g.label, themeBy: "model" as const })) })), model: `${model.provider}:${model.model}`, rulesTheme: items.map((x) => themeOf(x.text)) });
      }
      return true;
    }
    if (route === "GET export.csv" || route === "GET export.md") {
      const part = url.searchParams.get("part") ?? "all";
      const csv = route === "GET export.csv";
      const out = await withLibrary((lib) => {
        const c = compute(lib, id);
        if (!csv) return gapsMarkdown(c.m, c.works, { ...(c.grid ? { grid: c.grid } : {}), stated: c.stated.items, contradictions: c.contradictions });
        if (part === "grid") {
          if (!c.grid) throw new Error("Choose the axes of the grid first.");
          return gridCsv(c.grid, c.works);
        }
        if (part === "stated") return statedCsv(c.stated.items, c.works);
        if (part === "contradictions") return contradictionsCsv(c.contradictions, c.works);
        throw new Error('part is "grid", "stated" or "contradictions": each list is exported on its own.');
      });
      download(`${id}-gaps${csv ? `-${part}` : ""}.${csv ? "csv" : "md"}`, csv ? "text/csv; charset=utf-8" : "text/markdown; charset=utf-8", out);
      return true;
    }
    return false;
  };
};

export default gapsRoutes;

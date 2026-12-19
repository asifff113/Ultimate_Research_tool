// Extraction matrix: /api/matrix/*. The matrices are files in the workspace's library folder; a run is the page's
// one job, saved row by row, so it can be stopped and started again.

import {
  ModelConfig, PRESETS, TYPE_LABELS, cellOf, cellPassage, checkCell, clearCell, createMatrix, createModel, deleteMatrix, editCell, listMatrices, matrixCsv, matrixMarkdown,
  normalizeColumns, openLibrary, presetColumn, readMatrix, runMatrix, updateMatrix, type Column, type ColumnType, type Library,
} from "@urt/core";
import type { ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

interface ColumnInput {
  id?: string;
  name: string;
  instruction?: string;
  type?: ColumnType;
  options?: string[];
  /** A preset id: the preset's name, instruction and type fill in what is missing. */
  preset?: string;
}

const columnsFrom = (input: ColumnInput[] | undefined): Column[] =>
  normalizeColumns((input ?? []).map((c) => (c.preset ? { ...presetColumn(c.preset), ...(c.id ? { id: c.id } : {}) } : c)));

/** Works for the picker: what a person needs to choose them, and whether there is text to read. */
function workRows(lib: Library, filter: { text?: string; tag?: string; collection?: string }) {
  return lib
    .listWorks({ ...(filter.text ? { text: filter.text } : {}), ...(filter.tag ? { tag: filter.tag } : {}), ...(filter.collection ? { collection: filter.collection } : {}), sort: "title", limit: 500 })
    .map((w) => ({ id: w.id, title: w.title, authors: w.authors.slice(0, 2).join(", "), year: w.year, hasText: lib.listFiles(w.id).some((f) => f.parsed), tags: lib.tagsOf(w.id) }));
}

const matrixRoutes: RouteFactory = (s) => {
  /** Opens the library for one request. */
  const withLibrary = async <T>(f: (lib: Library) => T | Promise<T>): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await f(lib);
    } finally {
      lib.close();
    }
  };
  const view = (lib: Library, id: string) => {
    const m = readMatrix(s.workspace, id);
    return { matrix: m, works: Object.fromEntries(m.works.map((w) => [w, (({ id: i, title, authors, year, doi }) => ({ id: i, title, authors: authors.slice(0, 2).join(", "), year, doi }))(lib.getWork(w) ?? { id: w, title: "(removed work)", authors: [], year: "", doi: "" })])) };
  };

  return async ({ res, url, route, json, busy, download }) => {
    const id = url.searchParams.get("id") ?? "";
    if (route === "GET state") {
      const groups = await withLibrary((lib) => ({ tags: lib.listTags(), collections: lib.listCollections().map((c) => ({ id: c.id, path: c.path, works: c.works })), works: lib.countWorks() }));
      s.send(res, 200, { matrices: listMatrices(s.workspace), presets: PRESETS, types: TYPE_LABELS, ...groups });
      return true;
    }
    if (route === "GET works") {
      s.send(res, 200, { works: await withLibrary((lib) => workRows(lib, { text: url.searchParams.get("text") ?? "", tag: url.searchParams.get("tag") ?? "", collection: url.searchParams.get("collection") ?? "" })) });
      return true;
    }
    if (route === "GET get") {
      s.send(res, 200, await withLibrary((lib) => view(lib, id)));
      return true;
    }
    if (route === "GET cell") {
      const work = Number(url.searchParams.get("work"));
      const col = url.searchParams.get("col") ?? "";
      s.send(res, 200, await withLibrary((lib) => {
        const cell = cellOf(readMatrix(s.workspace, id), work, col);
        if (!cell) throw new Error("That cell has not been extracted yet.");
        return { cell, passage: cellPassage(lib, cell, work), workTitle: lib.getWork(work)?.title ?? "" };
      }));
      return true;
    }
    if (route === "POST create") {
      const b = await json<{ title?: string; columns?: ColumnInput[]; workIds?: number[] }>();
      if (!b.workIds?.length) throw new Error("Choose at least one work from your library.");
      const m = createMatrix(s.workspace, { title: b.title ?? "", columns: columnsFrom(b.columns), works: b.workIds });
      s.send(res, 200, { id: m.id });
      return true;
    }
    if (route === "POST save") {
      const b = await json<{ id: string; title?: string; columns?: ColumnInput[]; workIds?: number[] }>();
      const m = updateMatrix(s.workspace, b.id, (x) => {
        if (b.title?.trim()) x.title = b.title.trim();
        if (b.columns) {
          // A column keeps its id (and so its cells) when the page sends it back; a column left out loses its cells.
          x.columns = columnsFrom(b.columns);
          const keep = new Set(x.columns.map((c) => c.id));
          for (const row of Object.values(x.rows)) for (const c of Object.keys(row)) if (!keep.has(c)) delete row[c];
        }
        if (b.workIds) {
          x.works = [...new Set(b.workIds)];
          for (const w of Object.keys(x.rows)) if (!x.works.includes(Number(w))) delete x.rows[w];
        }
        if (!x.columns.length || !x.works.length) throw new Error("A matrix needs at least one column and one work.");
      });
      s.send(res, 200, { id: m.id });
      return true;
    }
    if (route === "POST delete") {
      deleteMatrix(s.workspace, (await json<{ id: string }>()).id);
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST cell") {
      const b = await json<{ id: string; work: number; col: string; action: "check" | "uncheck" | "edit" | "clear"; value?: string }>();
      updateMatrix(s.workspace, b.id, (m) => {
        if (b.action === "check") checkCell(m, b.work, b.col, true);
        else if (b.action === "uncheck") checkCell(m, b.work, b.col, false);
        else if (b.action === "clear") clearCell(m, b.work, b.col);
        else if (b.action === "edit") editCell(m, b.work, b.col, { value: b.value ?? "" });
        else throw new Error("Unknown action.");
      });
      s.send(res, 200, await withLibrary((lib) => view(lib, b.id)));
      return true;
    }
    if (route === "POST run") {
      if (busy()) return true;
      const b = await json<{ id: string; redo?: boolean; model?: ModelChoice }>();
      readMatrix(s.workspace, b.id);
      if (!b.model?.name) throw new Error("Choose a model.");
      // Temperature 0: the same passages give the same answer.
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      s.startJob("matrix", async (say) => {
        say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: passages of your papers are sent to this provider)" : " (local)"}`);
        const lib = openLibrary(s.workspace);
        try {
          const r = await runMatrix(lib, b.id, { model, redo: b.redo, say });
          say(`Done: ${r.rows} row(s), ${r.calls} model call(s).`);
        } finally {
          lib.close();
        }
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "GET export.csv" || route === "GET export.md") {
      const csv = route === "GET export.csv";
      const body = await withLibrary((lib) => (csv ? matrixCsv(lib, readMatrix(s.workspace, id)) : matrixMarkdown(lib, readMatrix(s.workspace, id))));
      download(`${id}.${csv ? "csv" : "md"}`, csv ? "text/csv; charset=utf-8" : "text/markdown; charset=utf-8", body);
      return true;
    }
    return false;
  };
};

export default matrixRoutes;

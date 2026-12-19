// MCP: urt_matrix_get reads an extraction matrix (read only: it never runs a model or changes a cell).

import { z } from "zod";
import { cellOf, listMatrices, matrixCellText, openLibrary, readMatrix } from "@urt/core";
import type { McpTool } from "./index.ts";

const tools: McpTool[] = [
  {
    name: "urt_matrix_get",
    title: "Read an extraction matrix",
    description: "Lists the extraction matrices of the workspace, or returns one: for every paper and column the value, its quote, its place in the paper and its status (extracted, not found, dropped, checked by you, edited by you). Cells from tables and figures are flagged for a human check.",
    schema: z.object({ matrix: z.string().optional().describe("A matrix id. Leave out to list the matrices.") }),
    readOnly: true,
    async run(args, { workspace }) {
      const { matrix } = args as { matrix?: string };
      if (!matrix) {
        const list = listMatrices(workspace);
        return { text: list.length ? list.map((m) => `${m.id}: ${m.title} (${m.works} works, ${m.columns} columns)`).join("\n") : "There are no matrices yet.", structured: { matrices: list } };
      }
      const m = readMatrix(workspace, matrix);
      const lib = openLibrary(workspace);
      try {
        const rows = m.works.map((id) => ({
          workId: id,
          title: lib.getWork(id)?.title ?? "(removed work)",
          cells: Object.fromEntries(m.columns.map((c) => {
            const cell = cellOf(m, id, c.id);
            return [c.id, cell ? { value: matrixCellText(cell), quote: cell.quote, section: cell.section, page: cell.page, passage: cell.passage, status: cell.status, flags: cell.flags, runId: cell.runId } : null];
          })),
        }));
        const text = rows.map((r) => `${r.title}\n${m.columns.map((c) => { const x = r.cells[c.id]; return `  ${c.name}: ${x ? x.value || "(empty)" : "(not extracted)"}${x?.quote ? `\n    "${x.quote}" (${x.section}${x.page ? `, page ${x.page}` : ""}) [${x.status}${x.flags.length ? `; ${x.flags.join("; ")}` : ""}]` : ""}`; }).join("\n")}`).join("\n\n");
        return { text: `${m.title}\n\n${text}`, structured: { id: m.id, title: m.title, columns: m.columns, rows } };
      } finally {
        lib.close();
      }
    },
  },
];

export default tools;

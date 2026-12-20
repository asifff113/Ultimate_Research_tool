// MCP: urt_citation_check_draft reads the last citation check of a paper (read only: it never runs a model or
// changes a label). Run the check itself with `urt citation-check draft` or on the Citation check screen.

import { existsSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import { citationFlags, paths, readCitationProjectReport } from "@urt/core";
import type { McpTool } from "./index.ts";

const tools: McpTool[] = [
  {
    name: "urt_citation_check_draft",
    title: "Read the citation check of a paper",
    description: "Returns the last citation check of a paper in the workspace: for every sentence that cites [@key], whether the cited work, as stored in the researcher's library, supports it (supported, partly, not supported, or cannot check with the reason), with the exact quote from the work and where it is, and whether it rests on full text or only the abstract. Labels the researcher corrected are shown as theirs. Read only: it runs no model. If the paper has not been checked, it says so.",
    schema: z.object({ paper: z.string().describe("A paper's folder name in the workspace (see urt_papers)") }),
    readOnly: true,
    async run(args, { workspace }) {
      const { paper } = args as { paper: string };
      const dir = resolve(workspace, paper);
      const inside = relative(resolve(workspace), dir);
      if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error("Name a paper folder inside the workspace (see urt_papers).");
      if (!existsSync(paths(dir).config)) throw new Error(`There is no paper called "${paper}" in the workspace (see urt_papers).`);
      const r = readCitationProjectReport(workspace, dir);
      if (!r) return { text: `"${paper}" has not been checked yet. The researcher runs the check with: urt citation-check draft ${paper}`, structured: { checked: false } };
      const lines = [`${r.title}: ${r.coverage.summary}`, ""];
      for (const f of r.findings) {
        lines.push(`${f.label.toUpperCase()} [@${f.citekey}] ${f.section}, paragraph ${f.paragraph}${f.correction ? ` (changed by the researcher; the check said ${f.auto})` : ""}`, `  ${f.sentence}`);
        if (f.quote) lines.push(`  "${f.quote}" (${f.workTitle}, ${f.passageSection || "text"}${f.page ? `, page ${f.page}` : ""}${f.basis === "abstract" ? ", abstract" : ""})`);
        if (f.reason) lines.push(`  cannot check: ${f.reason}`);
      }
      lines.push("", ...r.notes);
      return { text: lines.join("\n"), structured: { checked: true, report: r, flags: citationFlags(r) } };
    },
  },
];

export default tools;

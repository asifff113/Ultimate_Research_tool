// MCP: urt_screening_status reads a screening project (read only: it never decides anything or calls a model).

import { z } from "zod";
import { listProjects, readProject, screeningStatus } from "@urt/core";
import type { McpTool } from "./index.ts";

const tools: McpTool[] = [
  {
    name: "urt_screening_status",
    title: "Read the status of a screening project",
    description: "Lists the screening projects of the workspace, or returns the status of one: records screened, included, excluded and waiting, whether the statistical stopping test has passed (with the relevant records that may still be unseen), conflicts between reviewers, agreement (Cohen's kappa) and the PRISMA counts. It never decides a record.",
    schema: z.object({ project: z.string().optional().describe("A project id. Leave out to list the projects.") }),
    readOnly: true,
    async run(args, { workspace }) {
      const { project } = args as { project?: string };
      if (!project) {
        const list = listProjects(workspace);
        return { text: list.length ? list.map((x) => `${x.id}: ${x.title} (${x.records} records, ${x.decisions} decisions, ${x.stage})`).join("\n") : "There are no screening projects yet.", structured: { projects: list } };
      }
      const s = screeningStatus(readProject(workspace, project));
      const lines = [
        `${s.title} (${s.stage}): ${s.screened} of ${s.records} screened: ${s.include} include, ${s.maybe} maybe, ${s.exclude} exclude, ${s.pending} waiting.`,
        s.stop.message,
        ...s.stop.warnings.map((w) => `Warning: ${w}`),
        ...(s.agreement ? [`Agreement: ${s.agreement.n} records, kappa ${s.agreement.kappa === null ? "not defined" : s.agreement.kappa.toFixed(2)}.`] : []),
        ...(s.conflicts ? [`${s.conflicts.filter((c) => !c.resolved).length} open conflicts.`] : []),
        `PRISMA: ${JSON.stringify(s.prisma.counts)}${s.prisma.complete ? "" : " (not final)"}`,
      ];
      return { text: lines.join("\n"), structured: s as unknown as Record<string, unknown> };
    },
  },
];

export default tools;

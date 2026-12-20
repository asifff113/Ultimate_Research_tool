// The official question text, which does not ship with the program (CC BY-NC-ND). A person downloads the tool
// and gives the program their own copy as a small JSON file:
//   { "tool": "rob2", "questions": { "1.1": "…", "d2:adhering:2.3": "…" } }
// A key is a question id, "<domain>:<id>" or "<domain>:<variant>:<id>"; the most specific key wins. The text is
// shown on the screen and sent to the model you choose when you ask for suggestions; it is never stored anywhere else.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { robDir } from "./store.ts";
import { type ToolDef } from "./model.ts";

export const QuestionFile = z.object({
  tool: z.string().optional(),
  questions: z.record(z.string(), z.string()),
});

export interface QuestionTexts {
  /** Where it was read from. */
  file: string;
  get(domainId: string, variantId: string, questionId: string): string | undefined;
  count: number;
}

export const questionFilePath = (workspace: string, toolId: string) => join(robDir(workspace), "questions", `${toolId}.json`);

/** Reads the question file for a tool: the path given, or the standard place in the workspace. Null when there is none. */
export function loadQuestions(workspace: string, tool: ToolDef, path?: string): QuestionTexts | null {
  const file = path ?? questionFilePath(workspace, tool.id);
  if (!existsSync(file)) {
    if (path) throw new Error(`The question file ${path} does not exist.`);
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`The question file ${file} is not valid JSON.`);
  }
  const parsed = QuestionFile.safeParse(raw);
  if (!parsed.success) throw new Error(`The question file ${file} should look like { "tool": "${tool.id}", "questions": { "1.1": "text" } }.`);
  if (parsed.data.tool && parsed.data.tool !== tool.id) throw new Error(`The question file ${file} is for "${parsed.data.tool}", not for ${tool.id}.`);
  const q = parsed.data.questions;
  return {
    file,
    count: Object.keys(q).length,
    get: (d, v, id) => q[`${d}:${v}:${id}`] ?? q[`${d}:${id}`] ?? q[id],
  };
}

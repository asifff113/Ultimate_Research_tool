// What the tools that open a paper and call a model have in common.

import { appendLog, createModel, ModelConfig, paperFromProject, paperFromText, type Paper } from "@urt/core";
import type { ToolServer } from "./index.ts";

export interface ModelChoice {
  provider: string;
  name: string;
  baseUrl?: string;
  command?: string;
}

/** Which paper a tool works on: one from the workspace, or text pasted into the page. */
export interface PaperChoice {
  dir?: string;
  text?: string;
  title?: string;
}

export function paperHelpers(s: ToolServer) {
  /** The folder, if it is a paper of the workspace; an unknown folder is an error. */
  const known = (dir: string | undefined) => {
    if (dir && !s.projects().some((p) => p.dir === dir)) throw new Error("Unknown paper.");
    return dir;
  };
  const openPaper = (choice: PaperChoice): Paper => (known(choice.dir) ? paperFromProject(choice.dir!) : paperFromText(choice.text ?? "", choice.title));
  /** The chosen model; calls made about a paper of the workspace are logged with it. */
  const modelFrom = (choice: ModelChoice, dir: string | undefined, action: string) => {
    if (!choice?.name) throw new Error("Choose a model.");
    const cfg = ModelConfig.parse(choice);
    return createModel(cfg, dir ? (info) => appendLog(dir, { action, ...info, kind: "review" }) : undefined);
  };
  return { known, openPaper, modelFrom };
}

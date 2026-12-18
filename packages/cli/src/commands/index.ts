// The `urt` commands of the tools. Each tool has one file here, commands/<id>.ts, that default-exports a
// `Command`. The id is the one in packages/core/src/tools.ts; this registry finds the file by that name, so
// adding a tool's command never touches main.ts. (Writing's own commands, and the shared ones such as
// `init`, `serve` and `models`, are still in main.ts.)

import { TOOLS } from "@urt/core";
import { isMissingFile } from "../registry.ts";

export type Values = Record<string, string | boolean | undefined>;

export interface CommandInput {
  /** The word the user typed: one of `names`. */
  name: string;
  /** Everything after the command word, as typed. */
  args: string[];
  /** The first word after the command (or undefined). */
  dirArg: string | undefined;
  values: Values;
}

export interface Command {
  /** The words that start it, for example ["review"]. */
  names: string[];
  /** The flags it reads, in the form `parseArgs` takes. A flag shared with another command is declared by both. */
  options: Record<string, { type: "string" | "boolean"; short?: string }>;
  /** Where its lines appear among the tool commands in `urt --help` (lower is earlier). */
  order: number;
  /** Its lines of `urt --help`, as they are printed. */
  help: string;
  run(input: CommandInput): Promise<void> | void;
}

/** The commands of every tool that has a file here, in the order of `order`. */
export async function loadCommands(): Promise<Command[]> {
  const found: Command[] = [];
  for (const t of TOOLS) {
    try {
      found.push(((await import(`./${t.id}.ts`)) as { default: Command }).default);
    } catch (e) {
      if (!isMissingFile(e, t.id)) throw e; // a tool without a command has no file
    }
  }
  return found.sort((a, b) => a.order - b.order);
}

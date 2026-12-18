// `urt respond`: split reviews into numbered points tied to the paper, then track and answer them.

import { basename, resolve } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { createSession, draftResponses, isProjectFolder, letterFolder, openSession, progress, readDocument, savePlan, sessionFile, targetStatus, updatePoint, writeLetter, type Session } from "@urt/core";
import { newProjectDir, toolModel, whereItRuns } from "../run.ts";
import { bold, cyan, dim, green, yellow } from "../ui.ts";
import type { Command } from "./index.ts";

async function respondCommand(args: string[], values: { provider?: string; model?: string; done?: string; undo?: string; draft?: boolean; only?: string; letter?: boolean; fresh?: boolean }) {
  const [target, reviewsFile] = args;
  if (!target) throw new Error("Usage: urt respond <paper> <reviews-file>   or   urt respond <folder> [--done R1.1] [--draft] [--letter]");
  let session: Session;
  if (reviewsFile) {
    const path = resolve(target);
    const reviews = readFileSync(resolve(reviewsFile), "utf8");
    if (statSync(path).isDirectory()) session = createSession(path, reviews, { fresh: values.fresh });
    else {
      const folder = newProjectDir(resolve("papers", "responses"), basename(path).replace(/\.\w+$/, ""));
      session = createSession(folder, reviews, { pasted: await readDocument(path), fresh: values.fresh });
    }
  } else session = openSession(resolve(target));
  const folder = session.folder;
  const ids = (list: string | undefined) => (list ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  for (const id of ids(values.done)) updatePoint(folder, id, { done: true });
  for (const id of ids(values.undo)) updatePoint(folder, id, { done: false });
  session = openSession(folder);
  if (values.draft) {
    if (!session.paper) throw new Error("The paper of this response cannot be opened any more.");
    const model = await toolModel(values, isProjectFolder(folder) ? folder : undefined, "response");
    console.log(`${cyan("›")} ${whereItRuns(model)}`);
    const r = await draftResponses(session.paper, session.plan, model, { only: values.only, say: (s) => console.log(`${cyan("›")} ${s}`) });
    savePlan(sessionFile(folder), session.plan);
    console.log(green(`Drafted ${r.drafted} answer(s). Read each one: you decide what is true and what you will change.`));
    for (const x of r.rejected) console.log(yellow(`  not drafted — ${x}`));
  }
  const { plan, paper } = session;
  const p = progress(plan);
  console.log(`\n${bold("Response to reviewers")}: ${plan.title} — ${p.done}/${p.total} done (${p.changes} changes, ${p.rebuttals} rebuttals, ${p.undecided} undecided)`);
  for (const point of plan.points) {
    console.log(`\n${point.done ? green("✓") : yellow("○")} ${bold(point.id)} ${dim(`${point.reviewer} · ${point.kind} · ${point.action}`)}\n   ${point.comment}`);
    const status = targetStatus(paper, point);
    for (const [i, t] of point.targets.entries()) console.log(dim(`   ↳ ${t.section} ¶${t.paragraph}: "${t.text.slice(0, 110)}"${status[i] === "changed" ? " (changed since)" : ""}`));
    if (point.change) console.log(`   ${cyan("change:")} ${point.change}`);
    if (point.response) console.log(`   ${green("answer:")} ${point.response}`);
  }
  if (values.letter) {
    const files = await writeLetter(letterFolder(folder), plan);
    console.log(`\n${green("Letter:")} ${files.join(", ")}${p.done < p.total ? yellow(" (marked as a draft: not every point is done)") : ""}`);
  }
  console.log(dim(`\nSaved in ${folder}. Edit answers in the web page (urt serve) or in ${sessionFile(folder)}`));
}

const command: Command = {
  names: ["respond"],
  options: {
    done: { type: "string" }, undo: { type: "string" }, draft: { type: "boolean" }, only: { type: "string" }, letter: { type: "boolean" },
    fresh: { type: "boolean" }, provider: { type: "string" }, model: { type: "string" },
  },
  order: 20,
  help: `  respond <paper> <reviews-file>
                    Split reviews into numbered points tied to the paper, then track and answer them
                    <paper>: a paper folder, or a paper file (its response is kept in papers/responses/)
  respond <folder>  Show the points   --done <ids>  --undo <ids>   --draft [--only <id>] (uses a model)
                    --letter   write response-letter.md and .docx`,
  run: ({ args, values }) => respondCommand(args, values as Parameters<typeof respondCommand>[1]),
};

export default command;

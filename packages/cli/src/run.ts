// Shared runner for the CLI and the web page: loads the project, wires model calls to the action log.

import {
  type Project, type Draft, type Flag, type ChatModel,
  loadProject, createModel, appendLog, paths, readState,
  Ledger, Outline, Draft as DraftSchema,
  buildLedger, buildOutline, draftSection, draftAbstract, writePaper,
  checkDraft, exportAll, validateLedger, writeState,
} from "@urt/core";

export type Step = "ledger" | "outline" | "draft" | "write" | "check" | "export";

export interface RunResult {
  draft?: Draft | null;
  flags?: Flag[];
  written?: string[];
}

export function modelFor(p: Project, action: { current: string }): ChatModel {
  return createModel(p.config.model, (info) => appendLog(p.dir, { action: action.current, ...info }));
}

export async function runStep(dir: string, step: Step, opts: { fresh?: boolean; section?: string; formats?: ("md" | "tex" | "docx" | "html")[]; say?: (s: string) => void } = {}): Promise<RunResult> {
  const say = opts.say ?? (() => {});
  const p = loadProject(dir);
  const st = paths(dir);
  const action = { current: step };
  const needModel = step === "ledger" || step === "outline" || step === "draft" || step === "write";
  const model = needModel ? modelFor(p, action) : null;
  if (model) say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: your notes and data are sent to this provider)" : " (local)"}`);

  if (step === "ledger") {
    say("Building the claim ledger from your notes and tables");
    const ledger = await buildLedger(p, model!);
    for (const pr of validateLedger(p, ledger)) say(`  ${pr.claim}: ${pr.problem}`);
    return {};
  }
  if (step === "outline") {
    let ledger = readState(st.ledger, Ledger);
    if (!ledger) {
      say("No ledger yet; building it first");
      action.current = "ledger";
      ledger = await buildLedger(p, model!);
    }
    action.current = "outline";
    say("Planning sections and paragraphs");
    await buildOutline(p, ledger, model!);
    return {};
  }
  if (step === "draft") {
    let ledger = readState(st.ledger, Ledger);
    if (!ledger) {
      action.current = "ledger";
      say("No ledger yet; building it first");
      ledger = await buildLedger(p, model!);
    }
    let outline = readState(st.outline, Outline);
    if (!outline) {
      action.current = "outline";
      say("No outline yet; planning it first");
      outline = await buildOutline(p, ledger, model!);
    }
    action.current = "draft";
    const existing = readState(st.draft, DraftSchema);
    const targets = opts.section ? outline.sections.filter((s) => s.id === opts.section) : outline.sections;
    if (opts.section && targets.length === 0) throw new Error(`No section "${opts.section}". Sections: ${outline.sections.map((s) => s.id).join(", ")}`);
    const sections = existing && opts.section ? [...existing.sections] : [];
    for (const s of targets) {
      say(`Writing ${s.heading}`);
      const d = await draftSection(p, ledger, outline, s.id, model!);
      const i = sections.findIndex((x) => x.id === d.id);
      if (i >= 0) sections[i] = d;
      else sections.push(d);
    }
    const ordered = outline.sections.map((s) => sections.find((x) => x.id === s.id)).filter((x): x is NonNullable<typeof x> => !!x);
    say("Writing the abstract");
    const abstract = await draftAbstract(p, ordered, model!);
    const draft: Draft = { title: p.config.title, abstract, sections: ordered, model: `${model!.provider}:${model!.model}`, generatedAt: new Date().toISOString() };
    writeState(st.draft, draft);
    return { draft, ...(await checkAndExport(p, draft, opts.formats, say)) };
  }
  if (step === "write") {
    const draft = await writePaper(p, model!, {
      fresh: opts.fresh,
      onStep: (s) => {
        action.current = s.startsWith("Building") ? "ledger" : s.startsWith("Planning") ? "outline" : "draft";
        say(s);
      },
    });
    return { draft, ...(await checkAndExport(p, draft, opts.formats, say)) };
  }
  const draft = readState(st.draft, DraftSchema);
  if (!draft) throw new Error('No draft yet. Run "urt write" first.');
  if (step === "check") return { draft, flags: checkDraft(p, draft) };
  return { draft, ...(await checkAndExport(p, draft, opts.formats, say)) };
}

async function checkAndExport(p: Project, draft: Draft, formats: ("md" | "tex" | "docx" | "html")[] | undefined, say: (s: string) => void) {
  const flags = checkDraft(p, draft);
  say("Checking and exporting");
  const written = await exportAll(p, draft, flags, formats);
  return { flags, written };
}

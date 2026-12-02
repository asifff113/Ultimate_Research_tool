// Shared runner for the CLI and the web page: loads the project, wires model calls to the action log.

import {
  type Project, type Draft, type Flag, type ChatModel,
  loadProject, createModel, appendLog, paths, readState,
  Ledger, Outline, Draft as DraftSchema,
  buildLedger, buildOutline, draftSection, draftAbstract, writePaper,
  checkDraft, exportAll, validateLedger, writeState, attachSuggestion,
  ModelConfig, importPaste, createRevisionProject, revisePaper, slug,
  type ImportReport, type Paper, paperFromProject, paperFromText, readDocument, PROVIDERS,
} from "@urt/core";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve, basename } from "node:path";

export type Step = "ledger" | "outline" | "draft" | "write" | "check" | "export";

export interface RunResult {
  draft?: Draft | null;
  flags?: Flag[];
  written?: string[];
  /** The project, for printing values behind the coach's suggestions. */
  project?: Project;
}

export function modelFor(p: Project, action: { current: string }): ChatModel {
  return createModel(p.config.model, (info) => appendLog(p.dir, { action: action.current, ...info }));
}

export async function runStep(dir: string, step: Step, opts: { fresh?: boolean; section?: string; attach?: boolean; formats?: ("md" | "tex" | "docx" | "html")[]; say?: (s: string) => void } = {}): Promise<RunResult> {
  const say = opts.say ?? (() => {});
  const p = loadProject(dir);
  const st = paths(dir);
  const action: { current: string } = { current: step };
  const needModel = step === "ledger" || step === "outline" || step === "draft" || step === "write";
  const model = needModel ? modelFor(p, action) : null;
  if (model) say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: your text is sent to this provider)" : " (local)"}`);

  // Revise mode: "write" and "draft" rewrite the original draft (all of it, or one section).
  if (p.config.mode === "revise" && (step === "write" || step === "draft")) {
    const originalFile = join(dir, "original.md");
    if (!existsSync(originalFile)) throw new Error("original.md is missing from this project.");
    action.current = "revise";
    const previous = readState(st.draft, DraftSchema);
    const { draft, revisions, missing } = await revisePaper(p, readFileSync(originalFile, "utf8"), model!, { section: opts.section, say, previous });
    const kept = revisions.filter((r) => r.status === "kept" && r.reason !== "too short to rewrite").length;
    if (kept) say(`${kept} paragraph(s) kept as they were, because every rewrite changed a locked number or citation`);
    if (missing.length) say(`This genre usually also has: ${missing.join(", ")}`);
    return { draft, ...(await checkAndExport(p, draft, opts.formats, say)) };
  }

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
      // A section rewritten alone must not repeat any other section; a full rewrite checks the ones already done.
      const d = await draftSection(p, ledger, outline, s.id, model!, sections.filter((x) => x.id !== s.id));
      const i = sections.findIndex((x) => x.id === d.id);
      if (i >= 0) sections[i] = d;
      else sections.push(d);
    }
    const ordered = outline.sections.map((s) => sections.find((x) => x.id === s.id)).filter((x): x is NonNullable<typeof x> => !!x);
    say("Writing the abstract");
    const abstract = await draftAbstract(p, ordered, model!, ledger.claims);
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
  if (step === "check") {
    let flags = checkDraft(p, draft);
    if (opts.attach) {
      let attached = 0;
      for (const f of flags) if (attachSuggestion(p, draft, f)) attached++;
      if (attached) {
        writeState(st.draft, draft);
        say(`Added values from your tables to ${attached} sentence(s). Read them: each needs to say what you mean.`);
        return { draft, project: p, ...(await checkAndExport(p, draft, opts.formats, say)) };
      }
      say("No suggestion could be added automatically.");
      flags = checkDraft(p, draft);
    }
    return { draft, project: p, flags };
  }
  return { draft, ...(await checkAndExport(p, draft, opts.formats, say)) };
}

async function checkAndExport(p: Project, draft: Draft, formats: ("md" | "tex" | "docx" | "html")[] | undefined, say: (s: string) => void) {
  const flags = checkDraft(p, draft);
  say("Checking and exporting");
  const written = await exportAll(p, draft, flags, formats);
  return { flags, written };
}

// ---------- shared by the research tools ----------

/** A paper named on the command line: a project folder, or a file (PDF, Markdown, text, LaTeX). */
export async function openPaperArg(target: string): Promise<{ paper: Paper; dir?: string }> {
  const path = resolve(target);
  if (existsSync(paths(path).config)) return { paper: paperFromProject(path), dir: path };
  if (!existsSync(path)) throw new Error(`${path} does not exist.`);
  return { paper: paperFromText(await readDocument(path), /\.pdf$/i.test(path) ? basename(path).replace(/\.pdf$/i, "") : undefined) };
}

/** Picks an installed Ollama model, preferring ones without a thinking mode (they draft much faster). */
export async function pickLocalModel(): Promise<string> {
  try {
    const res = await fetch("http://localhost:11434/api/tags", { signal: AbortSignal.timeout(2000) });
    const { models = [] } = (await res.json()) as { models?: { name: string; size: number }[] };
    const thinking = /qwen3|deepseek-r1|qwq|think|reason|magistral/i;
    const usable = models.filter((m) => !/embed/i.test(m.name)).sort((a, b) => a.size - b.size);
    return (usable.find((m) => !thinking.test(m.name)) ?? usable[0])?.name ?? "llama3.1:8b";
  } catch {
    return "llama3.1:8b";
  }
}

/**
 * The model a tool uses: the one asked for, else the paper's own, else a local one. Calls made for a paper
 * are logged with it, marked as reading rather than writing, so they stay out of its AI-use statement.
 */
export async function toolModel(choice: { provider?: string; model?: string; baseUrl?: string }, dir: string | undefined, action: string): Promise<ChatModel> {
  const own = dir ? loadProject(dir).config.model : undefined;
  let cfg;
  if (!choice.provider && own) cfg = ModelConfig.parse({ ...own, ...(choice.model ? { name: choice.model } : {}) });
  else {
    const provider = choice.provider ?? "ollama";
    cfg = ModelConfig.parse({ provider, name: choice.model || (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? "")), ...(choice.baseUrl ? { baseUrl: choice.baseUrl } : {}) });
  }
  return createModel(cfg, dir ? (info) => appendLog(dir, { action, ...info, kind: "review" }) : undefined);
}

export const whereItRuns = (m: ChatModel) => `Model: ${m.provider} / ${m.model}${m.remote ? " (remote: the paper's text is sent to this provider)" : " (local)"}`;

// ---------- one-shot flows: paste in, paper out ----------

export interface NewPaperOptions {
  title?: string;
  genre?: string;
  field?: string;
  venue?: string;
  model: { provider: string; name: string; baseUrl?: string };
  samples?: string;
}

/** A fresh, unique project folder inside the workspace. */
export function newProjectDir(workspace: string, title: string): string {
  mkdirSync(workspace, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").slice(2);
  const base = (slug(title).split("_").slice(0, 6).join("-") || "paper").slice(0, 50);
  let dir = join(workspace, `${base}-${stamp}`);
  for (let n = 2; existsSync(dir); n++) dir = join(workspace, `${base}-${stamp}-${n}`);
  return dir;
}

/** Write mode: paste notes/results/references, get a full paper. */
export async function quickWrite(dir: string, paste: string, opts: NewPaperOptions, say: (s: string) => void = () => {}): Promise<{ report: ImportReport; result: RunResult }> {
  const cfg = ModelConfig.parse(opts.model);
  say("Sorting your text into notes, tables and references");
  const report = await importPaste(dir, paste, { title: opts.title, genre: opts.genre, field: opts.field, venue: opts.venue, model: opts.model }, createModel(cfg, (info) => appendLog(dir, { action: "import", ...info })), say);
  for (const m of report.messages) say(m);
  if (opts.samples?.trim()) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(paths(dir).samples, "my-writing.md"), opts.samples, "utf8");
  }
  const result = await runStep(dir, "write", { say });
  return { report, result };
}

/** Revise mode: paste an existing draft, get it rewritten with numbers and citations locked. */
export async function quickRevise(dir: string, draftText: string, opts: NewPaperOptions, say: (s: string) => void = () => {}): Promise<RunResult> {
  createRevisionProject(dir, draftText, { title: opts.title, genre: opts.genre, field: opts.field, venue: opts.venue, model: opts.model }, opts.samples);
  return runStep(dir, "write", { say });
}

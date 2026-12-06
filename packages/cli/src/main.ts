#!/usr/bin/env node
// urt: you do the research, it writes the paper.

import { parseArgs } from "node:util";
import { resolve, join, basename, dirname } from "node:path";
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { z } from "zod";
import {
  initProject, loadProject, createModel, structured, summarize, RULES, type Flag, refCount, loadSkills, genreSpecialties,
  TOOLS, KnowledgePack, mergePacks, loadPack, emptyPack, savePack, trainingData, listPacks, readFeedback, learnFromTexts, readDocument,
  PROVIDERS, PROVIDER_GROUPS, cliInstalled, resolveKey, saveKey, ModelConfig, runBench, saveLocalBench, readLocalBench, leaderboard, type BenchResult,
  renderRefs, claimSpecificity, readState, paths, Ledger, type Project,
  checkReferences, applyRefChanges, type RefReport,
  reviewPaper, reviewMarkdown, saveReview,
  openDocument, summarizeDocument, askDocument, readingMarkdown,
  searchLiterature, addToReadingList, readReadingList, addToBib, Search, writeState, SOURCES, type Source,
  loadFigureSpecs, saveFigureSpecs, inferSpecs, buildFigurePlan, writeFigureFiles, chooseChart, proposeTitle, validateAll, hasErrors, describeProfile, FIGURE_PROFILES, FIGURE_RULES, FigureSpec, type FigureIssue,
  loadDiagramSpecs, upsertDiagram, prepareDiagrams, writeDiagramFiles, galleryHtml, parseDiagramSource, proposeDiagram, checkDiagramSpec, ledgerClaims, iconIds, iconKeywords, matchIcon,
  figuresHtmlPage, EMPTY_PLAN, FLOW_TEMPLATES, flowFromText, DIAGRAM_THEMES, DIAGRAM_RULES, TEXT_FORM_HELP, type DiagramSpec,
  isProjectFolder, createSession, openSession, updatePoint, mergeUp, draftResponses, savePlan, sessionFile, letterFolder, writeLetter, progress, targetStatus, type Session,
} from "@urt/core";
import { runStep, modelFor, type Step, quickWrite, quickRevise, newProjectDir, pickLocalModel, openPaperArg, toolModel, whereItRuns } from "./run.ts";
import { serve } from "./serve.ts";
import { serveMcp } from "./mcp.ts";
import { runApp, createShortcut } from "./app.ts";

const tty = process.stdout.isTTY;
const c = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = c("1"), dim = c("2"), red = c("31"), yellow = c("33"), green = c("32"), cyan = c("36");

const HELP = `${bold("urt")}: you do the research, it writes the paper.

Usage: urt <command> [project-dir] [options]

Fastest way in:
  app [folder]      The app in its own window; the server stops by itself after the window is closed
                    --shortcut   put a double-click shortcut on the desktop (--to <folder> for elsewhere)
  serve [dir]       Open the local web page (http://localhost:4477): paste everything, get a paper
                    --port <n>
  quick <file>      Paste-style: a text file with your notes, results and references -> full paper
  revise <file>     Improve an existing draft (e.g. written with a chatbot); numbers and citations stay locked
                    both take: --title --genre --field --provider --model --out <folder> --samples <your-writing.md>

Step by step:
  init [dir]        Create a paper project (urt.yaml, notes.md, results/, refs.bib, samples/)
  write [dir]       Build the claim ledger, outline, every section and the abstract; then check and export
                    --fresh    start over instead of reusing the saved ledger/outline
  ledger [dir]      Only build the claim ledger (.urt/ledger.json, which you can edit)
  outline [dir]     Only plan sections and paragraphs (.urt/outline.json)
  draft [dir]       Write sections from the saved ledger and outline
                    --section <id>   rewrite one section only
  check [dir]       Check the draft: unlinked numbers, missing citations, vague claims, filler.
                    The specificity coach finds comparisons without a number and looks them up in your tables.
                    --attach   add the values it found to those sentences
                    --rules    list every rule and what it looks for
  review <paper>    Likely reviewer objections, each tied to the sentences that invite it (a paper folder or file)
                    --no-model  built-in checks only   --provider --model   --out <file.md>
  respond <paper> <reviews-file>
                    Split reviews into numbered points tied to the paper, then track and answer them
                    <paper>: a paper folder, or a paper file (its response is kept in papers/responses/)
  respond <folder>  Show the points   --done <ids>  --undo <ids>   --draft [--only <id>] (uses a model)
                    --letter   write response-letter.md and .docx
  search <topic>    Search OpenAlex and arXiv (the search words are sent to them); results grouped by theme
  search <paper> --claims   search for the claims of a paper
                    --source openalex,arxiv   --group (a model names the themes)
                    --keep 1,3  add results of the last search to your reading list   --reading  show it
                    --add 1,3 --to <paper>    add them to that paper's refs.bib
  read <file>       Summary of a PDF (or text file) where every sentence quotes its passage
                    --ask "question"   --no-model   --provider --model   --out <file.md>
  refs [dir]        Check refs.bib: duplicates, incomplete entries, and at api.crossref.org (titles and DOIs
                    are sent there) missing DOIs and fields and retractions. Proposed changes are shown first.
                    --offline  local checks only   --apply  make the changes after asking   --yes  without asking
  export [dir]      Write out/paper.md, paper.tex, paper.docx, report.html
                    --format md,tex,docx,html
  figure [dir]      Draw figures from your result tables (code draws them; rules pick the chart, no model needed)
                    Writes out/figures/: SVG, pgfplots (.tex), source-data CSV, caption and alt text, and figures.html/.md
                    Specs are kept in figures.json (edit it to change a chart). Cite a figure in the text with [fig:id].
                    --table <name>  (re)draw one table   --chart dot|line|bar|heatmap|forest   --profile <id>   --width single|double|<mm>
                    --ai  let the project's model choose the chart type and write the title (disclosed in the AI-use statement)
                    --profiles  list the export profiles (Nature, Elsevier, IEEE, PLOS, …)   --list  validate only, draw nothing
  diagram [dir]     Draw method and pipeline diagrams (code draws them; a model may only propose the steps)
                    Writes out/figures/: SVG, 600 dpi PNG, LaTeX snippet, caption and alt text. Specs are kept in diagrams.json.
                    Cite one in the text with [fig:id]; diagrams are numbered before charts.
                    diagram add <file>             a spec (JSON or YAML), the text form, or basic Mermaid (flowchart LR, A[Label] --> B)
                    diagram propose [dir]          a model proposes the steps from the ledger's method claims; you approve the
                                                   arrows as plain text first (steps without a ledger claim are dropped)
                    diagram flow prisma|consort <counts-file> [dir]   a PRISMA 2020 or CONSORT flow chart filled from your counts (JSON or YAML);
                                                   the sums are checked first (assessed - excluded = randomised, arms add up, ...)
                    diagram flow prisma|consort --template   print a counts file to fill in (numbers that add up)
                    diagram gallery [dir]          your diagram in every theme and both directions on one page (out/diagrams-gallery.html)
                    diagram theme <id> <theme> [LR|TB]   save the theme (classic, clean, illustrated, 3d, sketch) you picked
                    diagram icons [word]           the icon vocabulary (about 170), or those matching a word
                    --id <id>  name or select one diagram   --list  check only   --yes  approve a proposal without asking
                    --claim <id>  the method claim a flow chart cites (default: the first method claim of the ledger)
                    --theme <id>  theme of a flow chart   --template  print the counts file
                    Panels, steps, token strips, stacked blocks, matrices, text and chat cards, zoom-in callouts, arrow classes
                    and rich labels (X_v, W^2, *x*, {{word|rose}}) are set in diagrams.json: see docs/DIAGRAMS.md.
                    --text-form  show the text form
  models [dir]      Test the configured model with a small request

Models:
  providers         List every supported provider and whether its key is set
  keys set <provider>   Save an API key on this computer (~/.urt/keys.json); reads the key from stdin
  bench             Benchmark a model on paper-writing tasks: --provider <p> --model <name>
  bench --list      Show the model leaderboard

  genres            List genres and fields (add your own as files in <project>/skills/)
  venues            List publisher AI-use policies; pick one with --venue (or venue: in urt.yaml)
  tools             List the tools in the app
  mcp               Run as an MCP server (stdio) so other AI assistants can write, revise, check and export
                    --workspace <folder>   --provider --model --base-url   --allow-remote

Learning (keeps improving the writing):
  learn <folder> --field <id>   Learn from real papers (PDF, Markdown, text, LaTeX) in that field
  learn --list                  What has been learned so far
  learn --import <pack.json>    Add a knowledge pack built elsewhere
  learn --export <file.jsonl>   Training data for fine-tuning a model elsewhere

Init options: --title "..." --genre <id> --field <id> --venue <id> --provider <id> --model <name>
`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      fresh: { type: "boolean" },
      attach: { type: "boolean" },
      offline: { type: "boolean" },
      apply: { type: "boolean" },
      yes: { type: "boolean" },
      "no-model": { type: "boolean" },
      done: { type: "string" },
      undo: { type: "string" },
      draft: { type: "boolean" },
      only: { type: "string" },
      letter: { type: "boolean" },
      claims: { type: "boolean" },
      source: { type: "string" },
      group: { type: "boolean" },
      keep: { type: "string" },
      add: { type: "string" },
      to: { type: "string" },
      reading: { type: "boolean" },
      table: { type: "string" },
      id: { type: "string" },
      "text-form": { type: "boolean" },
      claim: { type: "string" },
      theme: { type: "string" },
      template: { type: "boolean" },
      chart: { type: "string" },
      profile: { type: "string" },
      width: { type: "string" },
      ai: { type: "boolean" },
      profiles: { type: "boolean" },
      ask: { type: "string" },
      workspace: { type: "string" },
      "base-url": { type: "string" },
      "allow-remote": { type: "boolean" },
      shortcut: { type: "boolean" },
      rules: { type: "boolean" },
      section: { type: "string" },
      format: { type: "string" },
      port: { type: "string" },
      title: { type: "string" },
      field: { type: "string" },
      type: { type: "string" },
      genre: { type: "string" },
      venue: { type: "string" },
      out: { type: "string" },
      samples: { type: "string" },
      list: { type: "boolean" },
      import: { type: "string" },
      export: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, dirArg] = positionals;
  const dir = resolve(dirArg ?? ".");
  if (!cmd || values.help || cmd === "help") return void console.log(HELP);

  if (cmd === "init") {
    const provider = values.provider ?? "ollama";
    const model = values.model ?? (provider === "ollama" ? await pickLocalModel() : undefined);
    const files = initProject(dir, { title: values.title, field: values.field, paperType: values.genre ?? values.type, venue: values.venue, provider, model });
    if (provider === "ollama") console.log(dim(`Model: ${model} (change model.name in urt.yaml; test it with "urt models")`));
    console.log(green("Created a paper project:"));
    for (const f of files) console.log(`  ${f}`);
    console.log(`\nNext: fill in notes.md, put your result tables in results/, your references in refs.bib, then run ${bold("urt write")}.`);
    return;
  }
  if (cmd === "fields" || cmd === "genres") {
    const sk = loadSkills();
    console.log(bold("Genres (genre:)"));
    for (const t of sk.genres) {
      const sp = genreSpecialties(t);
      const pad = " ".repeat(22);
      console.log(`  ${t.id.padEnd(20)} ${t.label}\n${pad}${dim(t.sections.map((s) => s.heading).join(" · "))}${sp.length ? `\n${pad}${dim(`checks: ${sp.join("; ")}`)}` : ""}`);
    }
    console.log(bold("\nFields (field:)"));
    for (const f of sk.fields) console.log(`  ${f.id.padEnd(20)} ${f.label}`);
    return;
  }
  if (cmd === "venues") {
    for (const v of loadSkills().venues) {
      console.log(`  ${bold(v.id.padEnd(18))} ${v.label}\n${" ".repeat(21)}${dim(`statement: "${v.heading}", ${v.placement.replace("-", " ")} · checked ${v.checked}${v.policyDate ? ` · policy ${v.policyDate}` : ""}`)}\n${" ".repeat(21)}${dim(v.source)}`);
    }
    console.log(dim("\nChoose with --venue <id>, or write the venue's name in urt.yaml (venue:). Check the source page before you submit."));
    return;
  }
  if (cmd === "providers") {
    for (const [group, title] of Object.entries(PROVIDER_GROUPS)) {
      console.log(bold(`\n${title}`));
      for (const [id, pv] of Object.entries(PROVIDERS).filter(([, p]) => p.group === group)) {
        const status = pv.command !== undefined ? (pv.command === "" ? dim("set model.command") : cliInstalled(pv.command) ? green("installed") : dim("not installed")) : pv.keyEnv ? (resolveKey(pv.keyEnv) ? green("key set") : dim(`no key (${pv.keyEnv})`)) : green("no key needed");
        console.log(`  ${id.padEnd(18)} ${pv.label.padEnd(40)} ${status}`);
      }
    }
    console.log(dim("\nSubscriptions: claude-code (Claude Pro/Max), codex (ChatGPT Plus/Pro) and gemini-cli (Google account) run the vendor's official CLI, signed in with your account."));
    console.log(dim("API keys: urt keys set <provider>. OpenRouter reaches hundreds of models with one key."));
    return;
  }
  if (cmd === "tools") {
    for (const t of TOOLS) console.log(`  ${t.status === "ready" ? green("●") : t.status === "beta" ? yellow("●") : dim("○")} ${t.name.padEnd(22)} ${t.status === "planned" ? dim(t.tagline) : t.tagline}`);
    console.log(dim("\nOpen them all from the web page: urt serve"));
    return;
  }
  if (cmd === "app") {
    const workspace = dirArg ? dir : undefined;
    if (values.shortcut) return void console.log(green(`Shortcut created: ${createShortcut(values.to, workspace)}`));
    return runApp({ workspace, port: values.port ? Number(values.port) : undefined });
  }
  if (cmd === "mcp") return serveMcp({ workspace: resolve(values.workspace ?? dirArg ?? "papers"), provider: values.provider, model: values.model, baseUrl: values["base-url"], allowRemote: values["allow-remote"] });
  if (cmd === "learn") return learnCommand(positionals.slice(1), values);
  if (cmd === "keys") return keysCommand(positionals.slice(1));
  if (cmd === "bench") return bench(values.provider, values.model, values.list);
  if (cmd === "quick" || cmd === "revise") {
    if (!dirArg) throw new Error(`Usage: urt ${cmd} <file> [--title ...] [--genre ...] [--field ...]`);
    const text = readFileSync(dirArg === "-" ? 0 : resolve(dirArg), "utf8");
    const provider = values.provider ?? "ollama";
    const opts = {
      title: values.title,
      genre: values.genre,
      field: values.field,
      venue: values.venue,
      model: { provider, name: values.model ?? (provider === "ollama" ? await pickLocalModel() : (PROVIDERS[provider]?.example ?? "")) },
      samples: values.samples ? readFileSync(resolve(values.samples), "utf8") : undefined,
    };
    const firstLine = text.split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "") ?? "paper";
    const target = values.out ? resolve(values.out) : newProjectDir(resolve("papers"), values.title ?? firstLine);
    const say = (m: string) => console.log(`${cyan("›")} ${m}`);
    const t0 = Date.now();
    const result = cmd === "quick" ? (await quickWrite(target, text, opts, say)).result : await quickRevise(target, text, opts, say);
    console.log(dim(`  ${((Date.now() - t0) / 1000).toFixed(0)}s · project: ${target}`));
    if (result.flags) printFlags(result.flags);
    if (result.written?.length) console.log(green("\nWritten:") + "\n" + result.written.map((w) => `  ${w}`).join("\n"));
    console.log(dim(`\nOpen it in the web page: urt serve "${target}"`));
    return;
  }
  if (cmd === "refs") return refsCommand(dir, values);
  if (cmd === "review") return reviewCommand(dirArg, values);
  if (cmd === "respond") return respondCommand(positionals.slice(1), values);
  if (cmd === "read") return readCommand(dirArg, values);
  if (cmd === "search") return searchCommand(positionals.slice(1).join(" "), values);
  if (cmd === "serve") return serve(dir, Number(values.port ?? 4477));
  if (cmd === "models") return probe(dir);
  if (cmd === "figure" || cmd === "figures") return figureCommand(dir, values);
  if (cmd === "diagram" || cmd === "diagrams") return diagramCommand(positionals.slice(1), values);

  if (cmd === "check" && values.rules) {
    for (const [id, r] of Object.entries(RULES).sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${bold(id)}  ${r.title} ${dim(`(${r.severity})`)}${r.explain ? `\n          ${dim(r.explain)}` : ""}`);
    console.log(bold("\nFigure validator (run before a figure is drawn)"));
    for (const [id, r] of Object.entries(FIGURE_RULES)) console.log(`  ${bold(id)}  ${r.title} ${dim(`(${r.severity})`)}`);
    return;
  }
  const steps: Step[] = ["write", "ledger", "outline", "draft", "check", "export"];
  if (!steps.includes(cmd as Step)) {
    console.error(red(`Unknown command "${cmd}".`) + "\n\n" + HELP);
    process.exitCode = 1;
    return;
  }
  const formats = values.format?.split(",").map((s) => s.trim()) as ("md" | "tex" | "docx" | "html")[] | undefined;
  const t0 = Date.now();
  const result = await runStep(dir, cmd as Step, { fresh: values.fresh, section: values.section, attach: values.attach, formats, say: (s) => console.log(`${cyan("›")} ${s}`) });
  if (result.draft && (cmd === "write" || cmd === "draft")) console.log(dim(`  ${refCount(result.draft)} values linked to your tables · ${((Date.now() - t0) / 1000).toFixed(0)}s`));
  // `urt check` lists the coach's comparisons in their own block, with the values behind them.
  const coached = cmd === "check" && result.flags && result.project;
  if (result.flags) printFlags(result.flags, !!coached);
  if (coached) printCoach(result.project!, result.flags!);
  if (result.written?.length) {
    console.log(green("\nWritten:"));
    for (const f of result.written) console.log(`  ${f}`);
  }
}

function printFlags(flags: Flag[], coachShownSeparately = false) {
  const s = summarize(flags);
  console.log(`\n${bold("Check")}: ${s.errors ? red(`${s.errors} errors`) : "0 errors"}, ${s.warnings ? yellow(`${s.warnings} warnings`) : "0 warnings"}, ${s.info} notes`);
  for (const f of flags.filter((x) => x.severity !== "info" && !(coachShownSeparately && x.coach)).slice(0, 30)) {
    const tag = f.severity === "error" ? red(f.rule) : yellow(f.rule);
    console.log(`  ${tag} ${f.section} ¶${f.paragraph}: ${f.message}\n      ${dim(f.excerpt)}${f.fix ? `\n      ${dim("→ " + f.fix)}` : ""}`);
  }
  const notes = flags.filter((x) => x.severity === "info").length;
  if (notes) console.log(dim(`  …plus ${notes} style notes (${[...new Set(flags.filter((x) => x.severity === "info").map((x) => RULES[x.rule]!.title))].join(", ")}). See out/report.html.`));
}

/** The specificity coach: comparisons without a number, with the value from the tables or a question. */
function printCoach(p: Project, flags: Flag[]) {
  const values = (s: string) => renderRefs(s, p.cells).text;
  const ledger = readState(paths(p.dir).ledger, Ledger);
  const items = [
    ...flags.filter((f) => f.coach).map((f) => ({ where: `${f.section} ¶${f.paragraph}`, text: f.coach!.sentence, s: f.coach! })),
    ...(ledger ? claimSpecificity(p, ledger).map((x) => ({ where: `claim ${x.claim}`, text: x.text, s: x.suggestion })) : []),
  ];
  if (!items.length) return;
  console.log(`\n${bold("Specificity coach")}: ${items.length} comparison(s) without a number`);
  for (const item of items) {
    console.log(`  ${cyan(item.where)}  ${item.text}`);
    if (item.s.attach) console.log(`      ${green("add:")} ${item.s.attach.trim()} ${dim(`= ${values(item.s.attach).trim()}`)}`);
    console.log(`      ${dim(values(item.s.question))}`);
  }
  if (items.some((i) => i.s.attach)) console.log(dim("\nAdd the suggested values to the draft with: urt check --attach"));
}

async function figureCommand(dir: string, values: { table?: string; chart?: string; profile?: string; width?: string; ai?: boolean; profiles?: boolean; list?: boolean; out?: string }) {
  if (values.profiles) {
    for (const p of FIGURE_PROFILES) console.log(describeProfile(p).map((l, i) => (i === 0 ? bold(l) : dim(l))).join("\n"));
    return;
  }
  const p = loadProject(dir);
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const saved = loadFigureSpecs(dir);
  for (const i of saved.issues) console.log(`  ${i.severity === "error" ? red(i.rule) : yellow(i.rule)} ${i.message}`);
  let specs = saved.specs;
  let changed = false;

  // Which tables get a fresh default: all of them when nothing is saved yet, or the one named.
  const wanted = values.table ? p.tables.filter((t) => t.name === values.table) : specs.length || saved.issues.length ? [] : p.tables;
  if (values.table && !wanted.length) throw new Error(`No table "${values.table}" in results/. Tables: ${p.tables.map((t) => t.name).join(", ") || "none"}.`);
  if (!p.tables.length) throw new Error("There are no result tables: put CSV files in results/.");
  for (const t of wanted) {
    const inferred = inferSpecs(t, p.config.tables[t.name]?.caption);
    for (const n of inferred.notes) say(dim(`${t.name}: ${n}`));
    const fresh = inferred.specs.map((s, i) => FigureSpec.parse(i === 0 && values.chart ? { ...s, chart: values.chart, chartBy: "researcher" } : s));
    specs = [...specs.filter((s) => s.table !== t.name), ...fresh];
    changed = true;
  }
  if (values.profile || values.width) {
    specs = specs.map((s) => FigureSpec.parse({ ...s, ...(values.profile ? { profile: values.profile } : {}), ...(values.width ? { width: /^\d+(\.\d+)?$/.test(values.width) ? Number(values.width) : values.width } : {}) }));
    changed = true;
  }
  if (!specs.length) return void console.log(red("No figure could be made."));

  if (values.ai) {
    const model = modelFor(p, { current: "figure" });
    say(`Model: ${model.provider} / ${model.model} ${model.remote ? yellow("(remote: the table's rows are sent to this provider)") : green("(local)")}. It may choose the chart type and write the title; rules check both.`);
    const next: typeof specs = [];
    for (const s of specs) {
      let cur = s;
      if (s.chartBy === "rules") {
        const r = await chooseChart(p, cur, model);
        say(r.used ? `${s.id}: the model chose ${r.spec.chart}` : dim(`${s.id}: kept the rule-based ${s.chart}${r.why ? ` (${r.why})` : ""}`));
        cur = r.spec;
      }
      if (!cur.title) {
        const data = validateAll(p, [cur]).get(cur.id)?.data;
        if (data) {
          const t = await proposeTitle(p, cur, data, model);
          say(t.used ? `${s.id}: title: ${t.spec.title}` : dim(`${s.id}: rule-based title (${t.why ?? "no title"})`));
          cur = t.spec;
        }
      }
      next.push(cur);
    }
    specs = next;
    changed = true;
  }
  if (changed) say(`Saved ${specs.length} figure spec(s) in ${saveFigureSpecs(dir, specs)}`);

  await prepareDiagrams(p); // diagrams are numbered first, so the charts' numbers must know about them
  const plan = buildFigurePlan(p, { specs });
  const show = (i: FigureIssue) => `    ${i.severity === "error" ? red(i.rule) : i.severity === "warning" ? yellow(i.rule) : dim(i.rule)} ${i.message}${i.fix ? dim(` → ${i.fix}`) : ""}`;
  for (const item of plan.items) {
    console.log(`\n${bold(`Figure ${item.number}`)} ${item.spec.id}: ${item.spec.chart}, ${Math.round(item.widthMm * 10) / 10} × ${item.heightMm} mm (${item.profile.label})${item.spec.chartBy === "model" || item.spec.titleBy === "model" ? yellow(" [model-assisted]") : ""}`);
    console.log(dim(`  ${item.caption.title}`));
    for (const i of item.issues) console.log(show(i));
  }
  for (const s of plan.skipped) {
    console.log(`\n${red("Not drawn")} ${s.id}`);
    for (const i of s.issues) console.log(show(i));
  }
  for (const i of plan.issues.filter((x) => !x.figure)) console.log(show(i));
  const profiles = [...new Set(plan.items.map((i) => i.profile))].filter((x) => x.unconfirmed.length || x.note);
  for (const pr of profiles) console.log(dim(`\n${describeProfile(pr).slice(1).join("\n")}`));
  if (plan.skipped.length) process.exitCode = 1;
  if (values.list) return;
  const written = writeFigureFiles(p, plan, values.out ? resolve(values.out) : paths(dir).out);
  if (written.length) console.log(green("\nWritten:") + "\n" + written.map((w) => `  ${w}`).join("\n"));
}

type DiagramValues = { claim?: string; theme?: string; template?: boolean; id?: string; list?: boolean; yes?: boolean; out?: string; provider?: string; model?: string; "text-form"?: boolean };

const SUBCOMMANDS = ["draw", "gallery", "theme", "icons", "add", "propose", "list", "flow"];

async function diagramCommand(args: string[], values: DiagramValues) {
  if (values["text-form"]) return void console.log(TEXT_FORM_HELP);
  const sub = SUBCOMMANDS.includes(args[0] ?? "") ? args[0]! : "draw";
  const rest = sub === args[0] ? args.slice(1) : args;
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (sub === "icons") {
    const word = rest.join(" ").trim();
    const ids = iconIds();
    if (word) {
      const m = matchIcon(word);
      const hits = ids.filter((id) => id.includes(word.toLowerCase()) || iconKeywords(id).some((k) => k.includes(word.toLowerCase())));
      console.log(m ? `${bold(word)} is drawn as ${bold(m.id)}.` : `${bold(word)} matches no icon.`);
      for (const id of hits) console.log(`  ${id.padEnd(18)} ${dim(iconKeywords(id).join(" "))}`);
      return;
    }
    console.log(bold(`${ids.length} icons`) + dim(" (set a node's \"icon\" to one of these ids; any other word is matched by keyword)"));
    for (const id of ids) console.log(`  ${id.padEnd(18)} ${dim(iconKeywords(id).filter((k) => k !== id).join(" "))}`);
    return;
  }
  if (sub === "theme") {
    const [id, theme, ...more] = rest;
    if (!id || !theme) throw new Error("Usage: urt diagram theme <id> <theme> [LR|TB] [dir]");
    if (!(DIAGRAM_THEMES as readonly string[]).includes(theme)) throw new Error(`Theme "${theme}" is not one of ${DIAGRAM_THEMES.join(", ")}.`);
    const direction = more.find((x) => x === "LR" || x === "TB");
    const dir = resolve(more.find((x) => x !== direction) ?? ".");
    const spec = loadDiagramSpecs(dir).specs.find((x) => x.id === id);
    if (!spec) throw new Error(`No diagram "${id}" in diagrams.json.`);
    upsertDiagram(dir, { ...spec, theme: theme as DiagramSpec["theme"], ...(direction ? { direction } : {}) });
    say(`${id}: theme ${bold(theme)}${direction ? `, direction ${direction}` : ""} saved in diagrams.json.`);
    return drawDiagrams(dir, values, true);
  }
  if (sub === "flow") {
    const [kind, file, dirArg] = rest;
    if (kind !== "prisma" && kind !== "consort") throw new Error("Usage: urt diagram flow <prisma|consort> <counts-file> [dir]   (urt diagram flow prisma --template prints a counts file to fill in)");
    if (values.template || !file) {
      if (!values.template) throw new Error(`Usage: urt diagram flow ${kind} <counts-file> [dir]   (--template prints a counts file to fill in)`);
      return void console.log(FLOW_TEMPLATES[kind]);
    }
    const dir = resolve(dirArg ?? ".");
    const theme = values.theme;
    if (theme && !(DIAGRAM_THEMES as readonly string[]).includes(theme)) throw new Error(`Theme "${theme}" is not one of ${DIAGRAM_THEMES.join(", ")}.`);
    const ledger = ledgerClaims(dir);
    const claim = values.claim ?? ledger?.claims.find((c) => c.type === "method")?.id;
    const built = flowFromText(kind, readFileSync(resolve(file), "utf8"), { id: values.id, ...(theme ? { theme: theme as DiagramSpec["theme"] } : {}), ...(claim ? { claim } : {}) });
    for (const i of built.issues) console.log(`  ${i.rule === "DGM120" ? red("!") : yellow("i")} ${i.message}${i.rule === "DGM120" ? "" : ""}`);
    if (built.issues.some((i) => i.rule === "DGM120")) console.log(dim("  The chart is drawn so you can see it, but fix these counts before it goes in a paper."));
    upsertDiagram(dir, built.spec);
    say(`Saved flow chart ${bold(built.spec.id)} (${built.spec.nodes.length} boxes, ${built.spec.edges.length} arrows)${claim ? `, citing claim ${claim}` : ""}`);
    return drawDiagrams(dir, values);
  }
  if (sub === "add") {
    const [file, dirArg] = rest;
    if (!file) throw new Error(`Usage: urt diagram add <file> [dir] [--id <id>]\n\n${TEXT_FORM_HELP}`);
    const dir = resolve(dirArg ?? ".");
    const parsed = parseDiagramSource(readFileSync(resolve(file), "utf8"), values.id ? `${values.id}.txt` : basename(file));
    for (const pr of parsed.problems) console.log(`  ${yellow("!")} ${pr}`);
    if (!parsed.specs.length) throw new Error("No diagram could be read from that file.");
    for (const spec of parsed.specs) {
      upsertDiagram(dir, values.id && parsed.specs.length === 1 ? { ...spec, id: values.id } : spec);
      say(`Saved diagram ${bold(values.id && parsed.specs.length === 1 ? values.id : spec.id)} (${spec.nodes.length} steps, ${spec.edges.length} arrows)`);
    }
    return drawDiagrams(dir, values);
  }
  const dir = resolve(rest[0] ?? ".");
  if (sub === "list") {
    const { specs, issues } = loadDiagramSpecs(dir);
    const ledger = ledgerClaims(dir);
    for (const i of issues) console.log(`  ${red(i.rule)} ${i.message}`);
    if (!specs.length) console.log(dim("No diagrams yet. Start with: urt diagram propose, or urt diagram add <file>"));
    for (const sp of specs) {
      console.log(`${bold(sp.id)}  ${sp.nodes.length} steps, ${sp.edges.length} arrows, theme ${sp.theme}${sp.structureBy === "model" ? yellow(" [structure proposed by a model]") : ""}`);
      for (const i of checkDiagramSpec(sp, { dir, ledger })) console.log(`    ${i.severity === "error" ? red(i.rule) : i.severity === "warning" ? yellow(i.rule) : dim(i.rule)} ${i.message}${i.fix ? dim(` → ${i.fix}`) : ""}`);
    }
    return;
  }
  if (sub === "propose") return proposeCommand(dir, values);
  if (sub === "gallery") {
    const p = loadProject(dir);
    const { specs, issues } = loadDiagramSpecs(dir);
    for (const i of issues) console.log(`  ${red(i.rule)} ${i.message}`);
    const mine = values.id ? specs.filter((x) => x.id === values.id) : specs;
    if (!mine.length) throw new Error(values.id ? `No diagram "${values.id}" in diagrams.json.` : "No diagrams yet. Start with: urt diagram propose, or urt diagram add <file>");
    say(`Drawing ${mine.length} diagram(s) in ${DIAGRAM_THEMES.length} themes and both directions…`);
    const html = await galleryHtml(mine, { title: p.config.title, ctx: { dir, ledger: ledgerClaims(dir) } });
    const file = join(values.out ? resolve(values.out) : paths(dir).out, "diagrams-gallery.html");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, html, "utf8");
    console.log(green(`\nGallery: ${file}`));
    console.log(dim("Open it, pick a theme, and press its button: it copies the command that saves the theme in diagrams.json."));
    return;
  }
  return drawDiagrams(dir, values);
}

async function drawDiagrams(dir: string, values: DiagramValues, quiet = false) {
  const p = loadProject(dir);
  const plan = await prepareDiagrams(p);
  const show = (i: { rule: string; severity: string; message: string; fix?: string }) => `    ${i.severity === "error" ? red(i.rule) : i.severity === "warning" ? yellow(i.rule) : dim(i.rule)} ${i.message}${i.fix ? dim(` → ${i.fix}`) : ""}`;
  if (!plan.count && !plan.issues.length) return void console.log(dim("No diagrams yet. Start with: urt diagram propose, or urt diagram add <file>"));
  for (const item of plan.items) {
    const f = item.fit;
    console.log(`\n${bold(`Figure ${item.number}`)} ${item.spec.id}: ${f.direction === "LR" ? "left to right" : "top to bottom"}${f.rows > 1 ? `, ${f.rows} ${f.direction === "LR" ? "rows" : "columns"}` : ""}, ${Math.round(item.widthMm)} × ${Math.round(item.heightMm)} mm (${f.column} column), labels ${Math.round(f.labelPt * 10) / 10} pt, theme ${item.theme.label}${item.spec.structureBy === "model" ? yellow(" [structure proposed by a model]") : ""}`);
    console.log(dim(`  ${item.caption.title}`));
    for (const i of item.issues.filter((x) => !quiet || x.severity !== "info")) console.log(show(i));
  }
  for (const s of plan.skipped) {
    console.log(`\n${red("Not drawn")} ${s.id}`);
    for (const i of s.issues) console.log(show(i));
  }
  for (const i of plan.issues.filter((x) => !x.diagram)) console.log(show(i));
  if (plan.skipped.length) process.exitCode = 1;
  if (values.list) return;
  const out = values.out ? resolve(values.out) : paths(dir).out;
  const written = await writeDiagramFiles(plan.items, out);
  if (plan.items.length) {
    const page = join(out, "diagrams.html");
    writeFileSync(page, figuresHtmlPage(p, { ...EMPTY_PLAN, diagrams: plan.items }), "utf8");
    written.push(join("out", "diagrams.html"));
  }
  if (written.length) console.log(green("\nWritten:") + "\n" + written.map((w) => `  ${w}`).join("\n"));
  void DIAGRAM_RULES;
}

async function proposeCommand(dir: string, values: DiagramValues) {
  const p = loadProject(dir);
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const ledger = readState(paths(dir).ledger, Ledger);
  if (!ledger) throw new Error("There is no claim ledger yet. Run `urt ledger` first: the diagram can only show what the ledger's method claims state.");
  const model = modelFor(p, { current: "diagram" });
  say(`Model: ${model.provider} / ${model.model} ${model.remote ? yellow("(remote: the method claims are sent to this provider)") : green("(local)")}. It proposes steps and arrows; every one must cite a method claim, and you approve the arrows before anything is drawn.`);
  const id = values.id ?? "method-pipeline";
  const proposed = await proposeDiagram(ledger.claims, model, id);
  console.log(`\n${bold("Proposed diagram")} ${id}\n`);
  console.log(proposed.edgeList);
  for (const n of proposed.notes) console.log(yellow(`  ${n}`));
  if (!values.yes) {
    if (!process.stdin.isTTY) return void console.log(dim("\nNothing was saved: run it in a terminal to approve, or add --yes."));
    process.stdout.write(`\nSave this diagram and draw it? (y/N) `);
    const answer = await new Promise<string>((ok) => process.stdin.once("data", (d) => ok(String(d).trim())));
    process.stdin.pause();
    if (!/^y(?:es)?$/i.test(answer)) return void console.log(dim("Nothing was saved. Edit the arrows by hand in diagrams.json, or run it again."));
  }
  say(`Saved in ${upsertDiagram(dir, proposed.spec)}`);
  return drawDiagrams(dir, values);
}

async function refsCommand(dir: string, values: { offline?: boolean; apply?: boolean; yes?: boolean }) {
  loadProject(dir); // a clear error when this is not a paper project
  const report = await checkReferences(dir, { online: !values.offline, say: (s) => console.log(`${cyan("›")} ${s}`) });
  printRefReport(report);
  if (!report.changes.length) return;
  if (!values.apply && !values.yes) return void console.log(dim("\nNothing was changed. To make these changes: urt refs <dir> --apply"));
  if (!values.yes) {
    if (!process.stdin.isTTY) return void console.log(dim("\nNothing was changed: add --yes to apply without a question."));
    process.stdout.write(`\nApply these ${report.changes.length} change(s) to refs.bib? (y/N) `);
    const answer = await new Promise<string>((ok) => process.stdin.once("data", (d) => ok(String(d).trim())));
    process.stdin.pause();
    if (!/^y(?:es)?$/i.test(answer)) return void console.log(dim("Nothing was changed."));
  }
  const done = applyRefChanges(dir, report.changes.map((c) => c.id));
  console.log(green(`Changed refs.bib (${done.applied} change(s)). The previous file is kept at ${done.backup}`));
}

function printRefReport(r: RefReport) {
  console.log(`\n${bold("References")}: ${r.entries} entries, ${r.issues.length} finding(s)${r.online ? "" : " (local checks only)"}`);
  for (const i of r.issues) {
    const tag = i.kind === "retracted" ? red(i.kind.toUpperCase()) : i.kind === "concern" || i.kind === "mismatch" || i.kind === "duplicate" ? yellow(i.kind) : dim(i.kind);
    console.log(`  ${bold(i.key)}  ${tag}  ${i.message}${i.url ? dim(` ${i.url}`) : ""}`);
  }
  if (!r.changes.length) return;
  console.log(`\n${bold("Proposed changes to refs.bib")}`);
  for (const c of r.changes) {
    const what = c.kind === "remove-duplicate" ? `remove (cite ${c.to} instead)` : c.kind === "add" ? `${green("+")} ${c.field} = {${c.to}}` : `${c.field}: {${c.from}} → {${c.to}}`;
    console.log(`  ${bold(c.key)}  ${what}  ${dim(`from ${c.source}`)}`);
  }
}

async function readCommand(file: string | undefined, values: { ask?: string; provider?: string; model?: string; "no-model"?: boolean; out?: string }) {
  if (!file) throw new Error('Usage: urt read <file.pdf> [--ask "question"] [--no-model] [--out <file.md>]');
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const doc = await openDocument(resolve(file));
  const model = values["no-model"] ? undefined : await toolModel(values, undefined, "reading");
  if (model) say(whereItRuns(model).replace("the paper's text", "passages of the paper"));
  const answer = values.ask ? await askDocument(doc, values.ask, model, say) : null;
  const reading = answer ?? (await summarizeDocument(doc, model, say));
  console.log(`\n${bold(doc.title)} ${dim(`(${doc.passages.length} passages)`)}`);
  if (answer) console.log(`${bold("Question:")} ${answer.question}`);
  for (const p of reading.points) console.log(`\n• ${p.sentence}\n  ${dim(`"${p.quote}"\n  — ${p.section}${p.page ? `, page ${p.page}` : ""} [${p.passage}]`)}`);
  if (answer && !answer.found) for (const p of answer.passages) console.log(`\n  ${dim(`[${p.id}] ${p.section}${p.page ? `, page ${p.page}` : ""}`)}\n  ${p.text}`);
  for (const n of reading.notes) console.log(yellow(`\n${n}`));
  if (values.out) {
    writeFileSync(resolve(values.out), readingMarkdown(doc, reading, values.ask), "utf8");
    console.log(`\n${green("Saved:")} ${resolve(values.out)}`);
  }
}

async function searchCommand(input: string, values: { claims?: boolean; source?: string; group?: boolean; keep?: string; add?: string; to?: string; reading?: boolean; provider?: string; model?: string }) {
  const folder = resolve("papers", "literature");
  const lastFile = join(folder, "last-search.json");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  if (values.reading) {
    const items = readReadingList(folder).items;
    if (!items.length) return void console.log(dim("The reading list is empty. Add results with: urt search --keep 1,3"));
    for (const [i, x] of items.entries()) console.log(`  ${i + 1}. ${x.read ? dim("(read) ") : ""}${x.work.title} ${dim(`${x.work.authors[0] ?? ""} ${x.work.year} ${x.work.url}`)}${x.note ? `\n     ${x.note}` : ""}`);
    return;
  }
  if (values.keep || values.add) {
    const last = readState(lastFile, Search);
    if (!last) throw new Error("Search first.");
    const order = last.themes.flatMap((th) => th.works);
    const picked = (values.add ?? values.keep!).split(",").map((n) => {
      const work = last.works.find((w) => w.id === order[Number(n) - 1]);
      if (!work) throw new Error(`There is no result number ${n.trim()} in the last search.`);
      return work;
    });
    if (values.keep) console.log(green(`Added ${addToReadingList(folder, picked)} work(s) to your reading list.`));
    if (values.add) {
      if (!values.to) throw new Error("Which paper? urt search --add 1,3 --to <paper-folder>");
      const r = addToBib(resolve(values.to), picked);
      for (const a of r.added) console.log(`${green("+")} @${a.key}  ${a.title}`);
      for (const a of r.skipped) console.log(dim(`  already there as @${a.key}: ${a.title}`));
    }
    return;
  }
  const paper = values.claims ? resolve(input || ".") : undefined;
  if (!values.claims && !input) throw new Error('Usage: urt search "<topic>"   or   urt search <paper-folder> --claims');
  const sources = values.source?.split(",").map((x) => x.trim().toLowerCase()) as Source[] | undefined;
  if (sources?.some((x) => !SOURCES.includes(x))) throw new Error(`Sources are: ${SOURCES.join(", ")}.`);
  const model = values.group ? await toolModel(values, paper, "literature themes") : undefined;
  if (model) say(`${whereItRuns(model).replace("the paper's text", "the titles of the results")}`);
  const search = await searchLiterature({ topic: input, project: paper, fromClaims: values.claims, sources, model, say });
  writeState(lastFile, search);
  const byId = new Map(search.works.map((w) => [w.id, w]));
  console.log(`\n${bold(`${search.works.length} work(s)`)}${dim(`, grouped by ${search.groupedBy}`)}`);
  let n = 0;
  for (const theme of search.themes) {
    console.log(`\n${bold(theme.name)}`);
    for (const id of theme.works) {
      const w = byId.get(id)!;
      console.log(`  ${String(++n).padStart(3)}. ${w.retracted ? red("[retracted] ") : ""}${w.title}\n       ${dim(`${w.authors.slice(0, 3).join(", ")}${w.authors.length > 3 ? " et al." : ""} · ${w.year}${w.venue ? `  · ${w.venue}` : ""}${w.citations >= 0 ? ` · cited ${w.citations}×` : ""}${w.foundBy[0] !== "topic" ? ` · ${w.foundBy.join(", ")}` : ""}\n       ${w.url}`)}`);
    }
  }
  for (const note of search.notes) console.log(yellow(`\n${note}`));
  console.log(dim("\nKeep some: urt search --keep 1,3    Cite them: urt search --add 1,3 --to <paper-folder>"));
}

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

async function reviewCommand(target: string | undefined, values: { provider?: string; model?: string; "no-model"?: boolean; out?: string }) {
  if (!target) throw new Error("Usage: urt review <paper-folder | paper-file> [--no-model] [--provider <p> --model <name>] [--out <file.md>]");
  const say = (m: string) => console.log(`${cyan("›")} ${m}`);
  const { paper, dir } = await openPaperArg(target);
  const model = values["no-model"] ? undefined : await toolModel(values, dir, "review");
  if (model) say(whereItRuns(model));
  const review = await reviewPaper(paper, model, say);
  console.log(`\n${bold("Likely reviewer objections")}: ${review.title}`);
  for (const o of review.objections) {
    console.log(`\n${bold(o.id)} ${o.severity === "major" ? red("major") : yellow("minor")} ${dim(`${o.category}${o.source === "model" ? " · model" : ""}`)}  ${o.objection}`);
    for (const s of o.sentences) console.log(`   ${dim(`${s.section} ¶${s.paragraph}:`)} "${s.text}"`);
    console.log(`   ${green("fix:")} ${o.fix}`);
  }
  for (const n of review.notes) console.log(dim(`\n${n}`));
  const files = [...(dir ? saveReview(dir, review) : [])];
  if (values.out) {
    writeFileSync(resolve(values.out), reviewMarkdown(review), "utf8");
    files.push(resolve(values.out));
  }
  if (files.length) console.log(`\n${green("Saved:")} ${files.join(", ")}`);
}

async function learnCommand(inputs: string[], values: { field?: string; list?: boolean; out?: string; import?: string; export?: string }) {
  if (values.import) {
    const parsed = KnowledgePack.safeParse(JSON.parse(readFileSync(resolve(values.import), "utf8")));
    if (!parsed.success) throw new Error("That file is not a knowledge pack.");
    const merged = mergePacks(loadPack(parsed.data.field) ?? emptyPack(parsed.data.field), parsed.data);
    savePack(merged);
    return void console.log(green(`Imported into the ${merged.field} pack: ${merged.documents.length} papers.`));
  }
  if (values.export) {
    const lines = trainingData(values.field ? [values.field] : undefined);
    writeFileSync(resolve(values.export), lines.join("\n") + "\n", "utf8");
    return void console.log(green(`Wrote ${lines.length} training examples to ${values.export}`) + dim("\nChat-format JSONL (style examples) plus preference pairs (rewrites you rejected)."));
  }
  if (values.list || inputs.length === 0) {
    const packs = listPacks();
    if (!packs.length) console.log(dim("Nothing learned yet. Teach it with: urt learn <folder-of-papers> --field life-sciences"));
    for (const p of packs) console.log(`  ${p.field.padEnd(20)} ${String(p.documents).padStart(5)} papers  ${String(p.paragraphs).padStart(6)} example paragraphs  ${p.words.toLocaleString()} words  ${dim(p.updated.slice(0, 10))}`);
    console.log(dim(`\nFeedback saved: ${readFeedback().length} decisions. Export everything for training: urt learn --export training.jsonl`));
    return;
  }
  const field = values.field ?? "general";
  const files: string[] = [];
  for (const input of inputs.map((i) => resolve(i))) {
    if (statSync(input).isDirectory()) for (const f of readdirSync(input)) files.push(join(input, f));
    else files.push(input);
  }
  const docs = files.filter((f) => /\.(pdf|md|txt|tex)$/i.test(f));
  if (!docs.length) throw new Error("No PDF, Markdown, text or LaTeX files found.");
  const pack = loadPack(field) ?? emptyPack(field);
  let added = 0;
  let paras = 0;
  for (const [i, f] of docs.entries()) {
    process.stdout.write(`${cyan("›")} ${i + 1}/${docs.length} ${basename(f)} … `);
    try {
      const r = learnFromTexts(pack, [{ name: basename(f), text: await readDocument(f) }]);
      added += r.added;
      paras += r.paragraphs;
      console.log(r.added ? green(`${r.paragraphs} example paragraphs`) : dim(r.skipped[0] ?? "skipped"));
    } catch (e) {
      console.log(red((e as Error).message.slice(0, 120)));
    }
  }
  savePack(pack);
  console.log(`\n${bold(`${field}`)}: learned ${added} new papers, ${paras} example paragraphs. The pack now holds ${pack.documents.length} papers (${pack.totalWords.toLocaleString()} words).`);
}

async function keysCommand(args: string[]) {
  const [action, provider] = args;
  if (action !== "set" && action !== "remove") throw new Error("Usage: urt keys set <provider>   (then paste the key)   |   urt keys remove <provider>");
  if (!provider) throw new Error("Which provider? See: urt providers");
  const env = PROVIDERS[provider]?.keyEnv ?? `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
  if (action === "remove") {
    saveKey(env, null);
    return void console.log(green(`Removed ${env}.`));
  }
  process.stdout.write(`Paste your ${provider} API key and press Enter: `);
  const key = await new Promise<string>((ok) => process.stdin.once("data", (d) => ok(String(d).trim())));
  process.stdin.pause();
  if (!key) throw new Error("No key entered.");
  saveKey(env, key);
  console.log(green(`Saved ${env} to ~/.urt/keys.json (this computer only).`));
}

function printBoard(rows: BenchResult[]) {
  if (!rows.length) return void console.log(dim("No benchmark results yet. Run: urt bench --provider ollama --model <name>"));
  console.log(bold("   #  Score  Reliab.  Quality  Speed   Time  Model"));
  rows.forEach((r, i) =>
    console.log(
      `  ${String(i + 1).padStart(2)}  ${String(r.score).padStart(5)}  ${String(r.reliability).padStart(4)}/50  ${String(r.quality).padStart(4)}/30  ${String(r.speed).padStart(2)}/20  ${String(r.seconds).padStart(4)}s  ${r.provider}:${r.model}${r.local ? dim(" (local)") : ""}  ${dim(r.date)}`,
    ),
  );
}

async function bench(provider: string | undefined, name: string | undefined, list?: boolean) {
  if (list || !name) {
    printBoard(leaderboard(readLocalBench()));
    if (!name && !list) console.log(dim("\nRun one: urt bench --provider ollama --model gemma4:12b"));
    return;
  }
  // A model that hangs should not hold the benchmark for an hour: 10 minutes per task at most.
  const cfg = ModelConfig.parse({ provider: provider ?? "ollama", name, timeoutSeconds: 600 });
  const model = createModel(cfg);
  console.log(`Benchmarking ${bold(`${cfg.provider}:${cfg.name}`)} ${model.remote ? yellow("(remote)") : green("(local)")}…`);
  const r = await runBench(model, cfg, (s) => console.log(`${cyan("›")} ${s}`));
  for (const t of r.tasks) console.log(`  ${t.ok ? green("✓") : red("✗")} ${t.name.padEnd(7)} ${t.seconds.toFixed(0).padStart(4)}s  ${t.detail}${t.error ? red(` — ${t.error}`) : ""}`);
  console.log(`\n${bold(`Score ${r.score}/100`)}  (reliability ${r.reliability}/50, quality ${r.quality}/30, speed ${r.speed}/20)`);
  saveLocalBench(r);
  console.log("");
  printBoard(leaderboard(readLocalBench()));
}

async function probe(dir: string) {
  const p = loadProject(dir);
  const m = createModel(p.config.model);
  console.log(`Testing ${bold(`${m.provider} / ${m.model}`)} ${m.remote ? yellow("(remote)") : green("(local)")}…`);
  const t0 = Date.now();
  try {
    const r = await structured(m, z.object({ ok: z.boolean(), sentence: z.string() }), {
      system: "You are a test endpoint.",
      user: 'Return {"ok": true, "sentence": "<one short sentence about research>"}.',
    });
    console.log(green(`✓ Structured output works (${((Date.now() - t0) / 1000).toFixed(1)}s): `) + dim(r.sentence));
  } catch (e) {
    console.log(red(`✗ ${(e as Error).message}`));
    process.exitCode = 1;
  }
}

main().catch((e: Error) => {
  console.error(red(`Error: ${e.message}`));
  process.exitCode = 1;
});

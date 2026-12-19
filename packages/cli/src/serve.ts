// `urt serve`: the local web page. Binds to 127.0.0.1 only.
// It manages a workspace folder of papers: start a new one from a paste (write or improve-a-draft),
// open existing ones, set up models and keys, and run the benchmark.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, existsSync, writeFileSync, readdirSync, statSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir, tmpdir } from "node:os";
import YAML from "yaml";
import {
  loadProject, paths, readState, writeState, readLog, renderRefs, claimSpecificity, attachSuggestion, exportAll,
  checkReferences, applyRefChanges, readRefReport,
  Ledger, Outline, Draft, validateLedger, checkDraft, paperHtml, summarize, RULES, PAPER_CSS,
  dataCatalog, disclosureStatement, cellText, loadSkills, PROVIDERS, resolveKey, saveKey,
  ModelConfig, createModel, runBench, saveLocalBench, readLocalBench, leaderboard, missingSections, parsePaper,
  cliInstalled, PROVIDER_GROUPS, genreSpecialties, TOOLS, disclosure, gate, resolveGateVenue,
  listPacks, loadPack, savePack, emptyPack, learnFromTexts, mergePacks, readDocument, trainingData, readFeedback, appendFeedback, packPath, KnowledgePack, type BenchResult, type Revision,
} from "@urt/core";
import { runStep, quickWrite, quickRevise, newProjectDir, type Step } from "./run.ts";
import { toolRoutes } from "./routes/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, "..", "web");
const INDEX = join(WEB, "index.html");
/** The screens of the tools: web/tools/<id>.js, one file per tool (see docs/tools/README.md). */
const TOOL_SCREEN = /^[a-z][a-z0-9-]*\.js$/;
const toolScreens = () => (existsSync(join(WEB, "tools")) ? readdirSync(join(WEB, "tools")).filter((f) => TOOL_SCREEN.test(f)).sort() : []);
const REPO_LEADERBOARD = join(here, "..", "..", "..", "benchmarks", "leaderboard.json");
const SETTINGS = join(homedir(), ".urt", "settings.json");

interface Job {
  running: boolean;
  kind?: string;
  messages: string[];
  error?: string;
  finishedAt?: string;
  openWhenDone?: string;
}

const readJson = <T>(f: string, fallback: T): T => {
  try {
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : fallback;
  } catch {
    return fallback;
  }
};

/**
 * Only the app's own page, and programs on this computer, may use the server. Binding to 127.0.0.1 is not
 * enough: any website open in the browser can send requests here, and some routes run the commands and
 * models the user configured. So the Host must be this computer by name (which also stops DNS rebinding),
 * and a request that changes something must not come from another origin.
 */
export function refusal(method: string | undefined, headers: { host?: string; origin?: string }, port: number): string | null {
  const host = headers.host?.toLowerCase() ?? "";
  if (![`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(host)) return "This server only answers to localhost.";
  const reads = method === "GET" || method === "HEAD";
  if (!reads && headers.origin !== undefined && headers.origin.toLowerCase() !== `http://${host}`) return "Requests from other websites are not allowed.";
  return null;
}

export interface ServeOptions {
  /** `urt app`: stop the process after this long without a request, when nothing is running. */
  idleMinutes?: number;
  /** Called with the port in use, which differs from the one asked for when that was 0 (any free port). */
  onListening?: (port: number) => void;
}

export function serve(target: string, port: number, options: ServeOptions = {}) {
  const isProject = existsSync(join(target, "urt.yaml"));
  const workspace = isProject ? resolve("papers") : target;
  mkdirSync(workspace, { recursive: true });
  let current: string | null = isProject ? target : null;
  const extra = new Set<string>(isProject ? [target] : []);
  const job: Job = { running: false, messages: [] };

  const send = (res: ServerResponse, status: number, body: unknown, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    res.end(type === "application/json" ? JSON.stringify(body) : (body as string | Buffer));
  };
  const readRaw = (req: IncomingMessage) =>
    new Promise<Buffer>((ok, fail) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (d: Buffer) => {
        size += d.length;
        if (size > 60_000_000) fail(new Error("file too large (60 MB max)"));
        else chunks.push(d);
      });
      req.on("end", () => ok(Buffer.concat(chunks)));
      req.on("error", fail);
    });
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((ok, fail) => {
      let s = "";
      req.on("data", (d) => {
        s += d;
        if (s.length > 20_000_000) fail(new Error("too large"));
      });
      req.on("end", () => ok(s));
      req.on("error", fail);
    });

  const listProjects = () => {
    const dirs = new Set<string>([...extra]);
    for (const name of readdirSync(workspace)) {
      const d = join(workspace, name);
      if (existsSync(join(d, "urt.yaml"))) dirs.add(d);
    }
    return [...dirs]
      .map((d) => {
        try {
          const cfg = YAML.parse(readFileSync(join(d, "urt.yaml"), "utf8")) ?? {};
          const draftFile = paths(d).draft;
          return {
            dir: d,
            name: basename(d),
            title: cfg.title ?? basename(d),
            genre: cfg.genre ?? cfg.paperType ?? "research-article",
            mode: cfg.mode ?? "write",
            hasDraft: existsSync(draftFile),
            updated: statSync(existsSync(draftFile) ? draftFile : join(d, "urt.yaml")).mtime.toISOString(),
          };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => b.updated.localeCompare(a.updated));
  };

  const boards = () => {
    const ours = readJson<BenchResult[]>(REPO_LEADERBOARD, []);
    return { ours: leaderboard(ours), mine: leaderboard(readLocalBench()) };
  };

  const home = () => {
    const sk = loadSkills();
    const settings = readJson<{ model?: { provider: string; name: string; baseUrl?: string } }>(SETTINGS, {});
    return {
      home: true,
      tools: TOOLS,
      learning: { packs: listPacks(), feedback: readFeedback().length },
      workspace,
      current,
      projects: listProjects(),
      genres: sk.genres.map((g) => ({ id: g.id, label: g.label, description: g.description, sections: g.sections.map((s) => s.heading), focus: g.claimFocus, special: genreSpecialties(g), style: g.style })),
      fields: sk.fields.map((f) => ({ id: f.id, label: f.label })),
      venues: sk.venues.map((v) => ({ id: v.id, label: v.label, source: v.source, checked: v.checked, policyDate: v.policyDate, notes: v.notes })),
      providerGroups: PROVIDER_GROUPS,
      providers: Object.entries(PROVIDERS).map(([id, p]) => ({
        id,
        label: p.label,
        local: !!p.local,
        example: p.example,
        keyEnv: p.keyEnv,
        hasKey: p.keyEnv ? !!resolveKey(p.keyEnv) : true,
        keyFromEnv: !!(p.keyEnv && process.env[p.keyEnv]),
        needsUrl: !p.baseUrl && p.command === undefined,
        defaultUrl: p.baseUrl ?? "",
        subscription: p.command !== undefined,
        group: p.group,
        help: p.help,
        needsCommand: p.command === "",
        installed: p.command ? cliInstalled(p.command) : undefined,
        install: p.install,
      })),
      model: settings.model ?? null,
      boards: boards(),
      job,
    };
  };

  const projectState = (dir: string) => {
    const p = loadProject(dir);
    const st = paths(dir);
    const ledger = readState(st.ledger, Ledger);
    const outline = readState(st.outline, Outline);
    const draft = readState(st.draft, Draft);
    // Coach texts hold {{references}}; the page shows the values they stand for.
    const shown = <T extends { question: string; attach?: string }>(s: T) => ({ ...s, questionText: renderRefs(s.question, p.cells).text, attachText: s.attach ? renderRefs(s.attach, p.cells).text : "" });
    const flags = (draft ? checkDraft(p, draft) : []).map((f) => (f.coach ? { ...f, coach: shown(f.coach) } : f));
    const claimQuestions = ledger ? claimSpecificity(p, ledger).map((x) => ({ ...x, suggestion: shown(x.suggestion) })) : [];
    const revisions = readJson<Revision[]>(join(st.state, "revisions.json"), []);
    const original = existsSync(join(dir, "original.md")) ? readFileSync(join(dir, "original.md"), "utf8") : "";
    return {
      dir,
      config: p.config,
      genre: { id: p.genre.id, label: p.genre.label },
      field: { id: p.field.id, label: p.field.label },
      skillErrors: p.skillErrors,
      notes: p.notes,
      tables: p.tables.map((t) => ({ ...t, cells: [...p.cells.values()].filter((c) => c.table === t.name).map((c) => ({ ref: c.ref, row: c.row, col: c.col, text: cellText(c) })) })),
      bib: p.bib.map((b) => ({ key: b.key, title: b.title, authors: b.authors, year: b.year, venue: b.venue })),
      samples: p.samples.map((s) => s.file),
      ledger,
      ledgerProblems: ledger ? validateLedger(p, ledger) : [],
      outline,
      draft,
      paperHtml: draft ? paperHtml(p, draft) : "",
      flags,
      claimQuestions,
      refReport: readRefReport(dir),
      flagSummary: summarize(flags),
      rules: RULES,
      revisions,
      original,
      missing: p.config.mode === "revise" && original ? missingSections(p.genre, parsePaper(original).sections.map((s) => s.heading)) : [],
      disclosure: draft ? disclosure(p, draft) : null,
      venue: p.venue ? { id: p.venue.id, label: p.venue.label, source: p.venue.source, checked: p.venue.checked, policyDate: p.venue.policyDate, notes: p.venue.notes } : null,
      log: readLog(dir).slice(-50),
      outputs: ["paper.docx", "paper.tex", "refs.bib", "paper.md", "report.html"].filter((f) => existsSync(join(st.out, f))),
      catalogPreview: dataCatalog(p).slice(0, 4000),
      job,
    };
  };

  const startJob = (kind: string, work: (say: (s: string) => void) => Promise<unknown>, openWhenDone?: string) => {
    Object.assign(job, { running: true, kind, messages: [], error: undefined, finishedAt: undefined, openWhenDone });
    work((s) => job.messages.push(s))
      .catch((e: Error) => (job.error = e.message))
      .finally(() => Object.assign(job, { running: false, finishedAt: new Date().toISOString() }));
  };

  const updateConfig = (dir: string, patch: Record<string, unknown>) => {
    const file = paths(dir).config;
    const cfg = YAML.parse(readFileSync(file, "utf8")) ?? {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === "model" && v && typeof v === "object") cfg.model = { ...(cfg.model ?? {}), ...v };
      else cfg[k] = v;
    }
    if (patch.genre) delete cfg.paperType;
    writeFileSync(file, YAML.stringify(cfg), "utf8");
  };

  const tools = toolRoutes({ workspace, job, startJob, send, readBody, readRaw, projects: () => listProjects() });

  let lastRequest = Date.now();
  let bound = port;
  const server = createServer(async (req, res) => {
    try {
      const refused = refusal(req.method, req.headers, bound);
      if (refused) return send(res, 403, { error: refused });
      lastRequest = Date.now();
      const url = new URL(req.url ?? "/", "http://localhost");
      const json = async <T>() => JSON.parse((await readBody(req)) || "{}") as T;

      if (req.method === "GET" && url.pathname === "/") {
        const page = readFileSync(INDEX, "utf8")
          .replace("/*PAPER_CSS*/", PAPER_CSS.replace(/\bbody\{/g, ".paper{"))
          .replace("<!--TOOL_SCRIPTS-->", toolScreens().map((f) => `<script src="/tools/${f}"></script>`).join("\n"));
        return send(res, 200, page, "text/html; charset=utf-8");
      }
      // A tool's screen. The name is checked against the list of files, so nothing else can be read.
      if (req.method === "GET" && url.pathname.startsWith("/tools/")) {
        const name = url.pathname.slice("/tools/".length);
        if (!toolScreens().includes(name)) return send(res, 404, { error: "not found" });
        return send(res, 200, readFileSync(join(WEB, "tools", name)), "text/javascript; charset=utf-8");
      }
      if (req.method === "GET" && url.pathname === "/api/home") return send(res, 200, home());
      if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, current ? { ...projectState(current), home: false } : home());
      if (req.method === "GET" && url.pathname === "/api/job") return send(res, 200, job);
      if (req.method === "GET" && url.pathname === "/api/ping") return send(res, 200, { app: "ultimate-research-tool" });

      if (req.method === "POST" && url.pathname === "/api/open") {
        const { dir } = await json<{ dir: string | null }>();
        if (dir && !listProjects().some((p) => p.dir === dir)) return send(res, 404, { error: "unknown paper" });
        current = dir;
        return send(res, 200, { ok: true });
      }

      // New paper from a paste: mode "write" (notes, results, references) or "revise" (an existing draft).
      if (req.method === "POST" && url.pathname === "/api/create") {
        if (job.running) return send(res, 409, { error: "Something is already running." });
        const b = await json<{ mode: "write" | "revise"; text: string; title?: string; genre?: string; field?: string; venue?: string; samples?: string; model: { provider: string; name: string; baseUrl?: string; command?: string } }>();
        if (!b.text?.trim()) return send(res, 400, { error: "Paste something first." });
        if (!b.model?.name) return send(res, 400, { error: "Choose a model." });
        mkdirSync(dirname(SETTINGS), { recursive: true });
        writeFileSync(SETTINGS, JSON.stringify({ ...readJson(SETTINGS, {}), model: b.model }, null, 2));
        const firstLine = b.text.split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "").slice(0, 80) ?? "paper";
        const dir = newProjectDir(workspace, b.title || firstLine);
        const opts = { title: b.title, genre: b.genre, field: b.field, venue: b.venue, model: b.model, samples: b.samples };
        startJob(b.mode, (say) => (b.mode === "revise" ? quickRevise(dir, b.text, opts, say) : quickWrite(dir, b.text, opts, say)), dir);
        current = dir;
        return send(res, 202, { ok: true, dir });
      }

      if (req.method === "POST" && url.pathname === "/api/keys") {
        const { env, key } = await json<{ env: string; key: string | null }>();
        if (!/^[A-Z][A-Z0-9_]*$/.test(env ?? "")) return send(res, 400, { error: "bad key name" });
        saveKey(env, key?.trim() || null);
        return send(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/bench") {
        if (job.running) return send(res, 409, { error: "Something is already running." });
        const b = await json<{ provider: string; name: string; baseUrl?: string }>();
        const cfg = ModelConfig.parse({ ...b, timeoutSeconds: 600 });
        startJob("bench", async (say) => {
          const r = await runBench(createModel(cfg), cfg, say);
          saveLocalBench(r);
          say(`Score ${r.score}/100 for ${cfg.provider}:${cfg.name}`);
        });
        return send(res, 202, { ok: true });
      }

      // ---------- learning (shared by every tool) ----------
      if (req.method === "POST" && url.pathname === "/api/learn/upload") {
        const field = url.searchParams.get("field") || "general";
        const name = basename(url.searchParams.get("name") || "paper.txt");
        if (!/\.(pdf|md|txt|tex)$/i.test(name)) return send(res, 400, { error: "Use PDF, Markdown, text or LaTeX files." });
        const tmp = mkdtempSync(join(tmpdir(), "urt-learn-"));
        try {
          const file = join(tmp, name);
          writeFileSync(file, await readRaw(req));
          const text = await readDocument(file);
          const pack = loadPack(field) ?? emptyPack(field);
          const report = learnFromTexts(pack, [{ name, text }]);
          savePack(pack);
          return send(res, 200, { ok: true, ...report, documents: pack.documents.length });
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      }
      if (req.method === "POST" && url.pathname === "/api/learn/import") {
        const parsed = KnowledgePack.safeParse(JSON.parse((await readRaw(req)).toString("utf8")));
        if (!parsed.success) return send(res, 400, { error: "That file is not a knowledge pack." });
        const merged = mergePacks(loadPack(parsed.data.field) ?? emptyPack(parsed.data.field), parsed.data);
        savePack(merged);
        return send(res, 200, { ok: true, field: merged.field, documents: merged.documents.length });
      }
      if (req.method === "GET" && url.pathname === "/api/learn/training.jsonl") {
        res.writeHead(200, { "content-type": "application/jsonl; charset=utf-8", "content-disposition": 'attachment; filename="urt-training.jsonl"' });
        return res.end(trainingData().join("\n") + "\n");
      }
      if (req.method === "GET" && url.pathname.startsWith("/api/learn/pack/")) {
        const field = basename(url.pathname).replace(/\.json$/, "");
        if (!existsSync(packPath(field))) return send(res, 404, { error: "no pack for that field" });
        res.writeHead(200, { "content-type": "application/json", "content-disposition": `attachment; filename="urt-pack-${field}.json"` });
        return res.end(readFileSync(packPath(field)));
      }

      if (await tools(req, res, url)) return;

      // Everything below works on the open paper.
      if (!current) return send(res, 409, { error: "No paper is open." });
      const dir = current;

      if (req.method === "POST" && url.pathname === "/api/run") {
        if (job.running) return send(res, 409, { error: "Something is already running." });
        const b = await json<{ step: Step; fresh?: boolean; section?: string }>();
        startJob(b.step, (say) => runStep(dir, b.step, { fresh: b.fresh, section: b.section, say }));
        return send(res, 202, { ok: true });
      }
      // Before you submit: the gate's items for the open paper, against the venue in urt.yaml or the one named.
      if (req.method === "GET" && url.pathname === "/api/gate") {
        try {
          const p = loadProject(dir);
          return send(res, 200, gate(p, resolveGateVenue(p, url.searchParams.get("venue") || undefined)));
        } catch (e) {
          return send(res, 409, { error: (e as Error).message });
        }
      }
      // Keep my original / use the rewrite, for one revised paragraph. Rejections are saved as feedback.
      if (req.method === "POST" && url.pathname === "/api/revisions/toggle") {
        const { index } = await json<{ index: number }>();
        const revFile = join(paths(dir).state, "revisions.json");
        const revisions = readJson<Revision[]>(revFile, []);
        const draft = readState(paths(dir).draft, Draft);
        const r = revisions[index];
        if (!r || !draft) return send(res, 404, { error: "no such paragraph" });
        const keepOriginal = r.status === "rewritten";
        const [from, to] = keepOriginal ? [r.after, r.before] : [r.before, r.after];
        if (r.section === "Title") draft.title = to;
        else if (r.section === "Abstract") draft.abstract = draft.abstract.replace(from, to);
        else {
          const sec = draft.sections.find((x) => x.heading === r.section);
          if (!sec) return send(res, 404, { error: "section not found" });
          sec.text = sec.text.replace(from, to);
        }
        r.status = keepOriginal ? "kept" : "rewritten";
        r.reason = keepOriginal ? "kept by you" : undefined;
        writeState(paths(dir).draft, draft);
        writeState(revFile, revisions);
        const p = loadProject(dir);
        if (keepOriginal) appendFeedback({ kind: "rewrite-rejected", field: p.field.id, genre: p.genre.id, section: r.section, before: r.before, after: r.after, model: draft.model });
        return send(res, 200, { ok: true, status: r.status });
      }
      // Specificity coach: add a suggested value to a sentence of the draft, or to a claim.
      if (req.method === "POST" && url.pathname === "/api/coach/attach") {
        if (job.running) return send(res, 409, { error: "Something is already running." });
        const b = await json<{ claim?: string; sectionId?: string; sentence?: string }>();
        const p = loadProject(dir);
        if (b.claim) {
          const ledger = readState(paths(dir).ledger, Ledger);
          const found = ledger && claimSpecificity(p, ledger).find((x) => x.claim === b.claim);
          if (!ledger || !found?.suggestion.attach) return send(res, 404, { error: "That suggestion no longer applies." });
          const claim = ledger.claims.find((c) => c.id === b.claim)!;
          claim.cells = [...new Set([...claim.cells, ...found.suggestion.refs])];
          writeState(paths(dir).ledger, ledger);
          return send(res, 200, { ok: true });
        }
        const draft = readState(paths(dir).draft, Draft);
        const flag = draft && checkDraft(p, draft).find((f) => f.coach?.sectionId === b.sectionId && f.coach?.sentence === b.sentence);
        if (!draft || !flag || !attachSuggestion(p, draft, flag)) return send(res, 404, { error: "That suggestion no longer applies." });
        writeState(paths(dir).draft, draft);
        await exportAll(p, draft, checkDraft(p, draft));
        return send(res, 200, { ok: true });
      }
      // Reference check: looking up is the user's choice, and nothing in refs.bib changes until confirmed.
      if (req.method === "POST" && url.pathname === "/api/refs/check") {
        if (job.running) return send(res, 409, { error: "Something is already running." });
        const { online } = await json<{ online?: boolean }>();
        startJob("references", (say) => checkReferences(dir, { online: online === true, say }));
        return send(res, 202, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/refs/apply") {
        if (job.running) return send(res, 409, { error: "Something is already running." });
        const { ids } = await json<{ ids: string[] }>();
        if (!Array.isArray(ids) || !ids.length) return send(res, 400, { error: "Choose at least one change." });
        return send(res, 200, { ok: true, ...applyRefChanges(dir, ids) });
      }
      if (req.method === "PUT" && url.pathname === "/api/settings") {
        const b = await json<{ genre?: string; field?: string; venue?: string; title?: string; disclosure?: boolean; model?: { provider: string; name: string; baseUrl?: string } }>();
        updateConfig(dir, Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)));
        return send(res, 200, { ok: true });
      }
      if (req.method === "PUT" && url.pathname === "/api/ledger") {
        const parsed = Ledger.safeParse(await json());
        if (!parsed.success) return send(res, 400, { error: parsed.error.message });
        writeState(paths(dir).ledger, parsed.data);
        return send(res, 200, { ok: true, problems: validateLedger(loadProject(dir), parsed.data) });
      }
      if (req.method === "PUT" && url.pathname === "/api/notes") {
        writeFileSync(paths(dir).notes, await readBody(req), "utf8");
        return send(res, 200, { ok: true });
      }
      if (req.method === "PUT" && url.pathname === "/api/draft") {
        const parsed = Draft.safeParse(await json());
        if (!parsed.success) return send(res, 400, { error: parsed.error.message });
        writeState(paths(dir).draft, parsed.data);
        return send(res, 200, { ok: true });
      }
      if (req.method === "GET" && url.pathname.startsWith("/out/")) {
        const name = basename(url.pathname);
        const file = join(paths(dir).out, name);
        if (!existsSync(file)) return send(res, 404, { error: "not found" });
        const types: Record<string, string> = { md: "text/markdown; charset=utf-8", tex: "text/plain; charset=utf-8", bib: "text/plain; charset=utf-8", html: "text/html; charset=utf-8", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
        const ext = name.split(".").pop() ?? "";
        res.writeHead(200, { "content-type": types[ext] ?? "application/octet-stream", ...(ext === "docx" ? { "content-disposition": `attachment; filename="${name}"` } : {}) });
        return res.end(readFileSync(file));
      }
      send(res, 404, { error: "not found" });
    } catch (e) {
      send(res, 500, { error: (e as Error).message });
    }
  });
  server.listen(port, "127.0.0.1", () => {
    bound = (server.address() as AddressInfo).port;
    console.log(`Ultimate Research Tool is running at http://localhost:${bound}\nPapers folder: ${workspace}${current ? `\nOpen paper: ${current}` : ""}\nPress Ctrl+C to stop.`);
    options.onListening?.(bound);
  });
  if (options.idleMinutes) {
    const idle = options.idleMinutes * 60_000;
    // An open page pings every half minute, so silence means the window is closed.
    setInterval(() => {
      if (job.running || Date.now() - lastRequest < idle) return;
      console.log("The app window has been closed for a while: stopping.");
      process.exit(0);
    }, Math.min(30_000, idle / 2));
  }
  /** The job in progress, so that a program holding the server can ask before stopping it. */
  return Object.assign(server, { busy: () => (job.running ? (job.kind ?? "job") : null) });
}

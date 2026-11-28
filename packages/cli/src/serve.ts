// `urt serve`: a local web page for the same engine. Binds to 127.0.0.1 only.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadProject, paths, readState, writeState, readLog,
  Ledger, Outline, Draft, validateLedger, checkDraft, paperHtml, summarize, RULES, PAPER_CSS,
  dataCatalog, disclosureStatement, cellText,
} from "@urt/core";
import { runStep, type Step } from "./run.ts";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = join(here, "..", "web", "index.html");

interface Job {
  running: boolean;
  step?: Step;
  messages: string[];
  error?: string;
  finishedAt?: string;
}

export function serve(dir: string, port: number) {
  const job: Job = { running: false, messages: [] };

  const send = (res: ServerResponse, status: number, body: unknown, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
    res.end(type === "application/json" ? JSON.stringify(body) : (body as string | Buffer));
  };
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((ok, fail) => {
      let s = "";
      req.on("data", (d) => {
        s += d;
        if (s.length > 5_000_000) fail(new Error("body too large"));
      });
      req.on("end", () => ok(s));
      req.on("error", fail);
    });

  const state = () => {
    const p = loadProject(dir);
    const st = paths(dir);
    const ledger = readState(st.ledger, Ledger);
    const outline = readState(st.outline, Outline);
    const draft = readState(st.draft, Draft);
    const flags = draft ? checkDraft(p, draft) : [];
    return {
      dir,
      config: p.config,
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
      flagSummary: summarize(flags),
      rules: RULES,
      disclosure: draft ? disclosureStatement(p, draft) : "",
      log: readLog(dir).slice(-50),
      outputs: ["paper.md", "paper.tex", "paper.docx", "report.html", "refs.bib"].filter((f) => existsSync(join(st.out, f))),
      catalogPreview: dataCatalog(p).slice(0, 4000),
      job,
    };
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/") return send(res, 200, readFileSync(INDEX, "utf8").replace("/*PAPER_CSS*/", PAPER_CSS.replace(/\bbody\{/g, ".paper{")), "text/html; charset=utf-8");
      if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, state());
      if (req.method === "GET" && url.pathname === "/api/job") return send(res, 200, job);
      if (req.method === "POST" && url.pathname === "/api/run") {
        if (job.running) return send(res, 409, { error: "A step is already running." });
        const body = JSON.parse((await readBody(req)) || "{}") as { step: Step; fresh?: boolean; section?: string };
        Object.assign(job, { running: true, step: body.step, messages: [], error: undefined, finishedAt: undefined });
        runStep(dir, body.step, { fresh: body.fresh, section: body.section, say: (s) => job.messages.push(s) })
          .catch((e: Error) => (job.error = e.message))
          .finally(() => Object.assign(job, { running: false, finishedAt: new Date().toISOString() }));
        return send(res, 202, { ok: true });
      }
      if (req.method === "PUT" && url.pathname === "/api/ledger") {
        const parsed = Ledger.safeParse(JSON.parse(await readBody(req)));
        if (!parsed.success) return send(res, 400, { error: parsed.error.message });
        writeState(paths(dir).ledger, parsed.data);
        return send(res, 200, { ok: true, problems: validateLedger(loadProject(dir), parsed.data) });
      }
      if (req.method === "PUT" && url.pathname === "/api/notes") {
        writeFileSync(paths(dir).notes, await readBody(req), "utf8");
        return send(res, 200, { ok: true });
      }
      if (req.method === "PUT" && url.pathname === "/api/draft") {
        const parsed = Draft.safeParse(JSON.parse(await readBody(req)));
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
    console.log(`Ultimate Research Tool is running at http://localhost:${port}\nProject: ${dir}\nPress Ctrl+C to stop.`);
  });
}

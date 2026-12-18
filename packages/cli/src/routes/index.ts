// Server routes of the tools, under /api/<tool>/. Each tool has one file here, routes/<id>.ts, that
// default-exports `(s: ToolServer) => RouteHandler`. The id is the one in packages/core/src/tools.ts, and
// nothing else needs to know about the file: this registry finds it by that name.

import type { IncomingMessage, ServerResponse } from "node:http";
import { TOOLS } from "@urt/core";
import { isMissingFile } from "../registry.ts";

export interface ToolServer {
  workspace: string;
  job: { running: boolean };
  startJob(kind: string, work: (say: (s: string) => void) => Promise<unknown>): void;
  send(res: ServerResponse, status: number, body: unknown, type?: string): void;
  readBody(req: IncomingMessage): Promise<string>;
  readRaw(req: IncomingMessage): Promise<Buffer>;
  /** The papers of the workspace. */
  projects(): { dir: string; title: string; hasDraft: boolean }[];
}

/** One request to a tool. `route` is "<METHOD> <path after /api/<tool>/>", for example "GET state". */
export interface RouteRequest {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  route: string;
  /** The JSON body of the request. */
  json<T>(): Promise<T>;
  /** True (after answering 409) when another job is running: a route that starts work returns at once then. */
  busy(): boolean;
  /** Sends a file for download. */
  download(name: string, type: string, body: string | Buffer): void;
}

/** Answers the request and returns true, or returns false when the tool has no such route (the server then says 404). */
export type RouteHandler = (r: RouteRequest) => Promise<boolean>;
export type RouteFactory = (s: ToolServer) => RouteHandler;

async function load(id: string): Promise<RouteFactory | null> {
  try {
    return ((await import(`./${id}.ts`)) as { default: RouteFactory }).default;
  } catch (e) {
    if (isMissingFile(e, id)) return null; // a tool without routes: Writing, or one not built yet
    throw e;
  }
}

export function toolRoutes(s: ToolServer) {
  const handlers = (async () => {
    const found = new Map<string, RouteHandler>();
    for (const t of TOOLS) {
      const factory = await load(t.id);
      if (factory) found.set(t.id, factory(s));
    }
    return found;
  })();
  handlers.catch(() => {}); // a file that fails to load is reported on each request, not by stopping the server

  /** Returns true when the request was for a tool. */
  return async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const [, api, tool, ...rest] = url.pathname.split("/");
    if (api !== "api") return false;
    const handler = (await handlers).get(tool ?? "");
    if (!handler) return false;
    const done = await handler({
      req,
      res,
      url,
      route: `${req.method} ${rest.join("/")}`,
      json: async <T>() => JSON.parse((await s.readBody(req)) || "{}") as T,
      busy: () => {
        if (!s.job.running) return false;
        s.send(res, 409, { error: "Something is already running." });
        return true;
      },
      download: (name, type, body) => {
        res.writeHead(200, { "content-type": type, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" });
        res.end(body);
      },
    });
    if (!done) s.send(res, 404, { error: "not found" });
    return true;
  };
}

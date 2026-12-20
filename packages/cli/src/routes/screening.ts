// Screening: /api/screening/*. A project is a file in the workspace's library folder. Deciding is one quick request;
// the model reviewer runs as the page's one job and adds its votes to the file when it is done.

import {
  ModelConfig, STAGE_LABELS, calibrateModel, conflictsCsv, createModel, createProject, decide, drawStopCheck, historyCsv, listProjects, modelExclusionSample, nextRecords, openLibrary, readProject,
  recordsFromCsv, recordsFromLibrary, recordsFromRis, resolveConflict, runModelReviewer, screeningStatus, setModelReviewer, standingsCsv, startFullText, updateProject, type ScreeningProject,
} from "@urt/core";
import type { ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

interface NewBody {
  title?: string;
  source: { kind: "library" | "csv" | "ris"; tag?: string; collection?: string; text?: string; name?: string };
  include?: string[];
  exclude?: string[];
  reviewers?: string[];
  blind?: boolean;
  stage?: "title-abstract" | "full-text";
  target?: number;
  confidence?: number;
}

const screeningRoutes: RouteFactory = (s) => {
  const reviewerOf = (p: ScreeningProject, wanted: string | null | undefined) => (wanted && p.reviewers.includes(wanted) ? wanted : p.reviewers[0]!);
  /** The next record for a reviewer, with what that reviewer decided before. */
  const nextFor = (p: ScreeningProject, reviewer: string) => {
    const n = nextRecords(p, reviewer, 1)[0];
    if (!n) return null;
    const mine = p.decisions.filter((d) => d.recordId === n.record.id && d.stage === p.stage && d.reviewer === reviewer).at(-1);
    const vote = p.model.enabled ? p.model.votes.filter((v) => v.recordId === n.record.id && v.stage === p.stage).at(-1) : undefined;
    return { record: n.record, order: n.order, via: n.via, score: Math.round(n.score * 100) / 100, mine: mine?.decision ?? null, vote: vote ? { vote: vote.vote, quote: vote.quote, reason: vote.reason } : null };
  };
  const view = (p: ScreeningProject, reviewer: string) => ({
    project: { id: p.id, title: p.title, stage: p.stage, stageLabel: STAGE_LABELS[p.stage], criteria: p.criteria, reviewers: p.reviewers, blind: p.blind, target: p.target, confidence: p.confidence, source: p.source, model: { enabled: p.model.enabled, name: p.model.name, provider: p.model.provider } },
    reviewer,
    status: screeningStatus(p, { viewer: reviewer }),
    next: nextFor(p, reviewer),
  });

  return async ({ res, url, route, json, busy, download }) => {
    const id = url.searchParams.get("id") ?? "";
    if (route === "GET state") {
      const lib = openLibrary(s.workspace);
      try {
        s.send(res, 200, { projects: listProjects(s.workspace), tags: lib.listTags(), collections: lib.listCollections().map((c) => ({ path: c.path, works: c.works })) });
      } finally {
        lib.close();
      }
      return true;
    }
    if (route === "GET get") {
      const p = readProject(s.workspace, id);
      s.send(res, 200, view(p, reviewerOf(p, url.searchParams.get("reviewer"))));
      return true;
    }
    if (route === "POST new") {
      const b = await json<NewBody>();
      const loaded = b.source.kind === "csv" ? recordsFromCsv(b.source.text ?? "") : b.source.kind === "ris" ? recordsFromRis(b.source.text ?? "") : (() => {
        const lib = openLibrary(s.workspace);
        try {
          if (!b.source.tag && !b.source.collection) throw new Error("Choose a tag or a collection of your library.");
          return recordsFromLibrary(lib, { ...(b.source.tag ? { tag: b.source.tag } : {}), ...(b.source.collection ? { collection: b.source.collection } : {}) });
        } finally {
          lib.close();
        }
      })();
      const p = createProject(s.workspace, {
        title: b.title?.trim() || "Screening",
        criteria: [...(b.include ?? []).map((text) => ({ kind: "include" as const, text })), ...(b.exclude ?? []).map((text) => ({ kind: "exclude" as const, text }))],
        ...(b.reviewers?.length ? { reviewers: b.reviewers } : {}),
        ...(b.blind === undefined ? {} : { blind: b.blind }),
        ...(b.stage ? { stage: b.stage } : {}),
        ...(b.target ? { target: b.target } : {}),
        ...(b.confidence ? { confidence: b.confidence } : {}),
        records: loaded.records,
        source: { kind: b.source.kind, detail: b.source.kind === "library" ? (b.source.tag ?? b.source.collection ?? "") : (b.source.name ?? "") },
      });
      s.send(res, 200, { id: p.id, skipped: loaded.skipped });
      return true;
    }
    if (route === "POST decide") {
      const b = await json<{ id: string; record: number; reviewer: string; decision: "include" | "exclude" | "maybe"; criterion?: string }>();
      const { project } = updateProject(s.workspace, b.id, (q) => {
        const shown = nextRecords(q, b.reviewer, 1)[0];
        decide(q, { recordId: b.record, reviewer: b.reviewer, decision: b.decision, ...(b.criterion ? { criterionId: b.criterion } : {}), via: shown?.record.id === b.record ? shown.via : "manual" });
      });
      s.send(res, 200, view(project, b.reviewer));
      return true;
    }
    if (route === "POST check") {
      const b = await json<{ id: string; reviewer: string; size?: number }>();
      const { project } = updateProject(s.workspace, b.id, (q) => void drawStopCheck(q, b.size ? { size: b.size } : {}));
      s.send(res, 200, view(project, b.reviewer));
      return true;
    }
    if (route === "POST resolve") {
      const b = await json<{ id: string; reviewer: string; record: number; decision: "include" | "exclude" | "maybe"; criterion?: string; note?: string }>();
      const { project } = updateProject(s.workspace, b.id, (q) => void resolveConflict(q, { recordId: b.record, decision: b.decision, ...(b.criterion ? { criterionId: b.criterion } : {}), by: b.reviewer, note: b.note ?? "" }));
      s.send(res, 200, view(project, b.reviewer));
      return true;
    }
    if (route === "POST advance") {
      const b = await json<{ id: string; reviewer: string }>();
      const { project } = updateProject(s.workspace, b.id, (q) => startFullText(q));
      s.send(res, 200, view(project, b.reviewer));
      return true;
    }
    if (route === "POST model") {
      const b = await json<{ id: string; action: "calibrate" | "run" | "on" | "off"; model?: ModelChoice }>();
      readProject(s.workspace, b.id);
      if (b.action === "on" || b.action === "off") {
        const { project } = updateProject(s.workspace, b.id, (q) => setModelReviewer(q, b.action === "on"));
        s.send(res, 200, view(project, project.reviewers[0]!));
        return true;
      }
      if (busy()) return true;
      if (!b.model?.name) throw new Error("Choose a model.");
      // Temperature 0: the same record gives the same vote.
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      s.startJob("screening", async (say) => {
        say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: the titles and abstracts of your records are sent to this provider)" : " (local)"}`);
        const q = readProject(s.workspace, b.id);
        const before = q.model.votes.length;
        if (b.action === "calibrate") await calibrateModel(q, { model, workspace: s.workspace, say });
        else await runModelReviewer(q, { model, workspace: s.workspace, say });
        // Merge into the file as it is now, so decisions made while the model ran are kept.
        updateProject(s.workspace, b.id, (cur) => {
          cur.model.votes.push(...q.model.votes.slice(before));
          cur.model.provider = q.model.provider;
          cur.model.name = q.model.name;
          if (b.action === "calibrate") cur.model.calibration = q.model.calibration;
        });
        say("Done.");
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "GET model-sample") {
      const p = readProject(s.workspace, id);
      s.send(res, 200, { records: modelExclusionSample(p, 20).map((r) => ({ id: r.id, title: r.title, abstract: r.abstract })) });
      return true;
    }
    if (route === "GET export") {
      const p = readProject(s.workspace, id);
      const format = url.searchParams.get("format") ?? "history";
      if (format === "history") download(`${p.id}-history.csv`, "text/csv", historyCsv(p));
      else if (format === "standings") download(`${p.id}-standings.csv`, "text/csv", standingsCsv(p));
      else if (format === "conflicts") download(`${p.id}-conflicts.csv`, "text/csv", conflictsCsv(p));
      else if (format === "prisma") download(`${p.id}-prisma.json`, "application/json", `${JSON.stringify(screeningStatus(p).prisma.counts, null, 2)}\n`);
      else throw new Error("Formats: history, standings, conflicts, prisma.");
      return true;
    }
    return false;
  };
};

export default screeningRoutes;

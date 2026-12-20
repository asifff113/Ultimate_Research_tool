// Evidence answer: /api/evidence/*. A run is a file in the workspace's library/evidence/ folder. Asking is the page's
// one job (search, then one reading per paper); the summary is recomputed from the papers by the published rule on every read.

import {
  EVIDENCE_SOURCES, ModelConfig, SOURCES, addEvidenceToLibrary, askEvidence, createModel, deleteEvidence, getSourceInfo, libraryAddSummary, listEvidence, proposeQueries,
  readEvidence, ruleText, summarizeRun, DESIGN_LABELS, type Source,
} from "@urt/core";
import type { ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const sourcesOf = (x: unknown): Source[] => (Array.isArray(x) ? x.filter((s): s is Source => (SOURCES as readonly string[]).includes(s)) : []);

const evidenceRoutes: RouteFactory = (s) => async ({ res, url, route, json, busy }) => {
  const id = url.searchParams.get("id") ?? "";
  if (route === "GET state") {
    s.send(res, 200, {
      runs: listEvidence(s.workspace),
      sources: SOURCES.map((x) => ({ id: x, name: getSourceInfo(x)?.name ?? x })),
      defaults: EVIDENCE_SOURCES,
      rule: ruleText(),
      designs: DESIGN_LABELS,
    });
    return true;
  }
  if (route === "GET get") {
    const run = readEvidence(s.workspace, id);
    s.send(res, 200, { run, summary: summarizeRun(run), rule: ruleText() });
    return true;
  }
  if (route === "POST queries") {
    // Without a model nothing leaves the computer; with one, the question goes to that model.
    const b = await json<{ question?: string; model?: ModelChoice }>();
    if (!b.question?.trim()) throw new Error("Type the question first.");
    const model = b.model?.name ? createModel(ModelConfig.parse({ ...b.model, temperature: 0 })) : undefined;
    s.send(res, 200, { queries: await proposeQueries(b.question, model) });
    return true;
  }
  if (route === "POST ask") {
    if (busy()) return true;
    const b = await json<{ question?: string; queries?: string[]; sources?: string[]; crossref?: boolean; maxPapers?: number; model?: ModelChoice }>();
    if (!b.question?.trim()) throw new Error("Type the question first.");
    if (!b.model?.name) throw new Error("Choose a model.");
    // Temperature 0: the same text gives the same verdict.
    const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
    const sources = sourcesOf(b.sources);
    s.startJob("evidence", async (say) => {
      say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: the titles and abstracts of the papers found are sent to this provider)" : " (local)"}`);
      const run = await askEvidence(s.workspace, { question: b.question!, ...(b.queries?.some((q) => q.trim()) ? { queries: b.queries } : {}), ...(sources.length ? { sources } : {}), model, crossref: !!b.crossref, ...(b.maxPapers ? { maxPapers: Math.max(1, Math.min(100, Math.floor(b.maxPapers))) } : {}), say });
      say(`Done: ${summarizeRun(run).sentence}`);
    });
    s.send(res, 202, { ok: true });
    return true;
  }
  if (route === "POST add-to-library") {
    const b = await json<{ id: string; ids?: string[] }>();
    s.send(res, 200, { message: libraryAddSummary(addEvidenceToLibrary(s.workspace, b.id, b.ids)) });
    return true;
  }
  if (route === "POST delete") {
    deleteEvidence(s.workspace, (await json<{ id: string }>()).id);
    s.send(res, 200, { ok: true });
    return true;
  }
  return false;
};

export default evidenceRoutes;

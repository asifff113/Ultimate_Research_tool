// Risk of bias: /api/risk-of-bias/*. Assessments are files in the workspace's library folder (one per reviewer,
// study and outcome). A pre-fill is the page's one job; it stores suggestions, never answers.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  ANSWER_LABELS, ModelConfig, QuestionFile, assessmentView, chartRows, compareAssessments, confirmAnswer, createAssessment, createModel, deleteAssessment, listAssessments, listTools,
  loadQuestions, loadTool, methodsSentence, openLibrary, partnersOf, prefillAssessment, questionFilePath, readAssessment, robAppVersion, robCsv, setAnswerNote, setOverride, setVariant, summarizeAssessment,
  summaryBarSvg, trafficLightSvg, unconfirmAnswer, clearSuggestion, updateAssessment, robWorkLabel, type AnswerValue, type Library,
} from "@urt/core";
import type { ModelChoice } from "./helpers.ts";
import type { RouteFactory } from "./index.ts";

const riskRoutes: RouteFactory = (s) => {
  const withLibrary = async <T>(f: (lib: Library) => T | Promise<T>): Promise<T> => {
    const lib = openLibrary(s.workspace);
    try {
      return await f(lib);
    } finally {
      lib.close();
    }
  };
  const idsOf = (url: URL) => (url.searchParams.get("ids") ?? url.searchParams.get("id") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const view = (lib: Library, id: string) => {
    const a = readAssessment(s.workspace, id);
    const tool = loadTool(a.tool);
    const w = lib.getWork(a.workId);
    return {
      ...assessmentView(tool, a, loadQuestions(s.workspace, tool)),
      work: { id: a.workId, title: w?.title ?? "(removed work)", authors: (w?.authors ?? []).slice(0, 2).join(", "), year: w?.year ?? "", doi: w?.doi ?? "" },
      // Blind mode: another reviewer's answers are never sent here. Only that they exist, and whether they are finished.
      partners: partnersOf(s.workspace, a).map((p) => ({ id: p.id, reviewer: p.reviewer, finished: p.finished })),
    };
  };

  return async ({ res, url, route, json, busy, download }) => {
    const id = url.searchParams.get("id") ?? "";
    if (route === "GET state") {
      const tools = listTools().map((t) => ({
        id: t.id, name: t.name, fullName: t.fullName, version: t.version, designs: t.designs, source: t.source, paper: t.paper, licence: t.licence, notes: t.notes ?? [], levels: t.levels,
        domains: t.domains.map((d) => ({ id: d.id, name: d.name, variants: d.variants.map((v) => ({ id: v.id, label: v.label, manual: !!v.manual })) })),
        questionFile: questionFilePath(s.workspace, t.id),
        hasQuestions: !!loadQuestions(s.workspace, t),
      }));
      const groups = await withLibrary((lib) => ({ tags: lib.listTags(), collections: lib.listCollections().map((c) => ({ id: c.id, path: c.path, works: c.works })), works: lib.countWorks() }));
      const list = await withLibrary((lib) => listAssessments(s.workspace).map((a) => ({ ...summarizeAssessment(a), label: robWorkLabel(lib, a) })));
      s.send(res, 200, { assessments: list, tools, answerLabels: ANSWER_LABELS, ...groups });
      return true;
    }
    if (route === "GET works") {
      const text = url.searchParams.get("text") ?? "";
      const tag = url.searchParams.get("tag") ?? "";
      const collection = url.searchParams.get("collection") ?? "";
      s.send(res, 200, {
        works: await withLibrary((lib) =>
          lib.listWorks({ ...(text ? { text } : {}), ...(tag ? { tag } : {}), ...(collection ? { collection } : {}), sort: "title", limit: 500 }).map((w) => ({ id: w.id, title: w.title, authors: w.authors.slice(0, 2).join(", "), year: w.year, hasText: lib.listFiles(w.id).some((f) => f.parsed) })),
        ),
      });
      return true;
    }
    if (route === "GET get") {
      s.send(res, 200, await withLibrary((lib) => view(lib, id)));
      return true;
    }
    if (route === "POST create") {
      const b = await json<{ workIds?: number[]; tool?: string; outcome?: string; reviewer?: string }>();
      if (!b.workIds?.length) throw new Error("Choose at least one work from your library.");
      const made = b.workIds.map((workId) => createAssessment(s.workspace, { workId, tool: b.tool ?? "rob2", outcome: b.outcome ?? "", reviewer: b.reviewer ?? "" }).id);
      s.send(res, 200, { ids: made });
      return true;
    }
    if (route === "POST delete") {
      deleteAssessment(s.workspace, (await json<{ id: string }>()).id);
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST answer") {
      const b = await json<{ id: string; key: string; action: "confirm" | "unconfirm" | "note" | "clear"; value?: AnswerValue; quote?: string; note?: string }>();
      const a0 = readAssessment(s.workspace, b.id);
      const tool = loadTool(a0.tool);
      updateAssessment(s.workspace, b.id, (a) => {
        if (b.action === "confirm") confirmAnswer(tool, a, b.key, { ...(b.value ? { value: b.value } : {}), ...(b.quote !== undefined ? { quote: b.quote } : {}) });
        else if (b.action === "unconfirm") unconfirmAnswer(tool, a, b.key);
        else if (b.action === "clear") clearSuggestion(tool, a, b.key);
        else if (b.action === "note") setAnswerNote(tool, a, b.key, b.note ?? "");
        else throw new Error("Unknown action.");
      });
      s.send(res, 200, await withLibrary((lib) => view(lib, b.id)));
      return true;
    }
    if (route === "POST variant") {
      const b = await json<{ id: string; domain: string; variant: string }>();
      const tool = loadTool(readAssessment(s.workspace, b.id).tool);
      updateAssessment(s.workspace, b.id, (a) => setVariant(tool, a, b.domain, b.variant));
      s.send(res, 200, await withLibrary((lib) => view(lib, b.id)));
      return true;
    }
    if (route === "POST override") {
      const b = await json<{ id: string; target: string; level: string | null; reason?: string }>();
      const tool = loadTool(readAssessment(s.workspace, b.id).tool);
      updateAssessment(s.workspace, b.id, (a) => setOverride(tool, a, b.target, b.level, b.reason ?? ""));
      s.send(res, 200, await withLibrary((lib) => view(lib, b.id)));
      return true;
    }
    if (route === "POST notes") {
      const b = await json<{ id: string; note?: string; domain?: string; domainNote?: string }>();
      updateAssessment(s.workspace, b.id, (a) => {
        if (b.note !== undefined) a.note = b.note;
        if (b.domain) a.domainNotes[b.domain] = b.domainNote ?? "";
      });
      s.send(res, 200, { ok: true });
      return true;
    }
    if (route === "POST finish") {
      const b = await json<{ id: string; finished: boolean }>();
      updateAssessment(s.workspace, b.id, (a) => { a.finished = !!b.finished; });
      s.send(res, 200, await withLibrary((lib) => view(lib, b.id)));
      return true;
    }
    if (route === "POST questions") {
      // The person pastes the question file they made from the official tool. Checked, then kept in the workspace.
      const b = await json<{ tool: string; text: string }>();
      const tool = loadTool(b.tool);
      const parsed = QuestionFile.safeParse(JSON.parse(b.text || "{}"));
      if (!parsed.success || !Object.keys(parsed.data.questions).length) throw new Error(`The file should look like { "tool": "${tool.id}", "questions": { "1.1": "text" } }.`);
      if (parsed.data.tool && parsed.data.tool !== tool.id) throw new Error(`That file is for "${parsed.data.tool}", not ${tool.id}.`);
      const file = questionFilePath(s.workspace, tool.id);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ tool: tool.id, questions: parsed.data.questions }, null, 2)}\n`, "utf8");
      s.send(res, 200, { ok: true, count: Object.keys(parsed.data.questions).length });
      return true;
    }
    if (route === "POST prefill") {
      if (busy()) return true;
      const b = await json<{ id: string; redo?: boolean; model?: ModelChoice }>();
      const a = readAssessment(s.workspace, b.id);
      const texts = loadQuestions(s.workspace, loadTool(a.tool));
      if (!texts) throw new Error("Suggestions need the official question text, which is not part of this program. Add your question file first.");
      if (!b.model?.name) throw new Error("Choose a model.");
      // Temperature 0: the same passages give the same answer.
      const model = createModel(ModelConfig.parse({ ...b.model, temperature: 0 }));
      s.startJob("risk-of-bias", async (say) => {
        say(`Model: ${model.provider} / ${model.model}${model.remote ? " (remote: passages of the study and the question text are sent to this provider)" : " (local)"}`);
        const lib = openLibrary(s.workspace);
        try {
          const r = await prefillAssessment(lib, b.id, { model, questions: texts, redo: b.redo, say });
          say(`Done: ${r.suggested} suggestion(s), ${r.dropped} dropped, ${r.calls} model call(s). Nothing counts until you confirm it.`);
        } finally {
          lib.close();
        }
      });
      s.send(res, 202, { ok: true });
      return true;
    }
    if (route === "GET compare") {
      // Blind mode: refused until both reviewers have marked their assessment finished.
      const a = readAssessment(s.workspace, id);
      const other = readAssessment(s.workspace, url.searchParams.get("with") ?? "");
      if (other.workId !== a.workId || other.tool !== a.tool) throw new Error("Those two assessments are not of the same study and tool.");
      const tool = loadTool(a.tool);
      const names = Object.fromEntries(tool.domains.map((d) => [d.id, d.name]));
      s.send(res, 200, { comparison: compareAssessments(tool, a, other), names, answerLabels: ANSWER_LABELS });
      return true;
    }
    if (route === "GET chart.svg") {
      const ids = idsOf(url);
      const body = await withLibrary((lib) => {
        const { tool, rows } = chartRows(lib, ids.map((x) => readAssessment(s.workspace, x)));
        return url.searchParams.get("kind") === "bars" ? summaryBarSvg(tool, rows) : trafficLightSvg(tool, rows);
      });
      download(`risk-of-bias-${url.searchParams.get("kind") === "bars" ? "summary" : "traffic-lights"}.svg`, "image/svg+xml; charset=utf-8", body);
      return true;
    }
    if (route === "GET export.csv") {
      const ids = idsOf(url);
      const body = await withLibrary((lib) => robCsv(lib, ids.map((x) => readAssessment(s.workspace, x))));
      download("risk-of-bias.csv", "text/csv; charset=utf-8", body);
      return true;
    }
    if (route === "GET methods") {
      s.send(res, 200, { text: methodsSentence(idsOf(url).map((x) => readAssessment(s.workspace, x)), robAppVersion()) });
      return true;
    }
    return false;
  };
};

export default riskRoutes;

import { copyFileSync, cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { PrismaCounts } from "../diagram-flow.ts";
import { toMarkdown } from "../export.ts";
import { openLibrary, toWork } from "../library/index.ts";
import { csvCell } from "../library/export.ts";
import { citeKey, toBibtex } from "../literature.ts";
import { appendLog, loadProject, paths, writeState } from "../project.ts";
import { loadTool } from "../risk-of-bias/index.ts";
import { readReviewJson, writeReviewJson, type ReviewResult } from "./state.ts";
import { done, ReviewAnalyses, ReviewSearch, type ReviewContext } from "./stages.ts";
import { writePaper } from "../writer.ts";

export async function draftReview(c: ReviewContext): Promise<ReviewResult> {
  const model = c.options.model;
  if (!model) return { status: "waiting", detail: "Choose a model to write the paper." };
  const name = "review-paper-" + basename(c.out);
  const paper = join(c.out, "paper");
  mkdirSync(paper);
  const p = paths(paper);
  const protocol = c.protocol;
  const temperature = c.options.temperature ?? null;
  writeReviewJson(p.config, {
    title: protocol.title, genre: "systematic-review", design: "review",
    model: { provider: model.provider, name: model.model, ...(temperature === null ? {} : { temperature }) },
  });
  const prisma = readReviewJson(c.file("prisma", "prisma.json"), z.object({ counts: PrismaCounts, spec: z.unknown() }));
  writeReviewJson(p.diagrams, [prisma.spec]);
  mkdirSync(join(p.out, "figures"), { recursive: true });
  copyFileSync(c.file("prisma", "prisma-flow.svg"), join(p.out, "figures", "prisma-flow.svg"));
  mkdirSync(p.results);
  copyFileSync(c.file("extraction", "extraction.csv"), join(p.results, "extraction.csv"));
  copyFileSync(c.file("risk-of-bias", "risk-of-bias.csv"), join(p.results, "risk_of_bias.csv"));

  const included = readReviewJson(c.file("full-text", "included.json"), z.array(z.number()));
  const lib = openLibrary(c.workspace);
  try {
    const records = included.map((id) => {
      const work = lib.getWork(id);
      if (!work) throw new Error("Restore included work " + id + " in Library to create its reference.");
      return toWork(work);
    });
    const taken = new Set<string>();
    const entries = records.map((record) => {
      const key = citeKey(record, taken);
      taken.add(key);
      return toBibtex(record, key);
    });
    writeFileSync(p.bib, entries.join("\n\n") + "\n", "utf8");
  } finally { lib.close(); }

  const searches = readReviewJson(c.file("search", "search.json"), ReviewSearch).runs;
  const analysisFile = c.file("statistics", "analyses.json");
  const analyses = readReviewJson(analysisFile, ReviewAnalyses);
  const analysis = join(dirname(analysisFile), "analysis");
  cpSync(join(analysis, "results"), p.results, { recursive: true });
  cpSync(join(analysis, "out", "figures"), join(p.out, "figures"), { recursive: true });
  const tool = loadTool(protocol.riskOfBias.tool);
  const question = "The review examined " + protocol.pico.intervention + " versus " + protocol.pico.comparator +
    " for " + protocol.pico.outcome + " in " + protocol.pico.population + ".";
  const methods = [
    "The eligibility criteria were " + protocol.criteria.map((x) => x.kind + " studies matching “" + x.text + "”").join(", ") + ".",
    "Searches were specified for " + protocol.dates.start + " through " + protocol.dates.end + ". " +
      searches.map((r) => r.source + " used the query “" + r.query + "” and returned " + r.count + " records.").join(" "),
    "Records were deduplicated in the library. " + protocol.reviewers.length +
      " reviewer(s) screened titles and abstracts and then assessed the retrieved full texts. Disagreements required a recorded resolution.",
    "The extraction matrix recorded " + protocol.columns.map((column) => column.name).join(", ") +
      " with supporting passages where available. Values flagged as coming from tables or figures were checked before synthesis.",
    "Risk of bias for " + protocol.riskOfBias.outcome + " was assessed with " + tool.name + " (" + tool.version +
      "). Reviewers confirmed the answers or recorded a judgement with a reason.",
  ];
  const counts = prisma.counts;
  const selection = counts.databases + " records were identified. After " + counts.duplicates + " duplicates were removed, " +
    counts.screened + " records were screened and " + counts.excludedScreening + " were excluded. " +
    counts.sought + " reports were sought, " + counts.notRetrieved + " could not be retrieved, and " + counts.assessed +
    " full texts were assessed. " + counts.includedStudies + " studies were included. " +
    counts.excludedFullText.map((r) => r.n + " full text(s) were excluded for “" + r.reason + "”.").join(" ");
  const chartLinks = ["![PRISMA 2020 flow diagram](figures/prisma-flow.svg)"];
  const results: string[] = [];
  analyses.forEach(({ outcome, method, studies, summary, forest }, i) => {
    const { meta, normalInterval } = protocol.analyses[i]!;
    chartLinks.push("![Forest plot for " + outcome.replace(/[\[\]]/g, "") + "](" + forest + ")");
    methods.push("For " + outcome + ", the planned effect measure was " + meta.measure + " and the synthesis used " +
      method + " with " + meta.ci + " intervals at confidence level " + meta.level + ".");
    if (normalInterval) methods.push("Standard errors were derived from the reported confidence intervals, using a normal approximation with confidence level " + normalInterval.level + ".");
    results.push(outcome + " was synthesized from " + studies + " studies. " + summary.join(" "));
  });
  writeFileSync(p.notes, ["## Objective", question, "## Methods", ...methods, "## Results", selection, ...results].join("\n\n") + "\n", "utf8");

  const draft = await writePaper(loadProject(paper), {
    ...model,
    async complete(req) {
      const reply = await model.complete(req);
      appendLog(paper, { action: "review draft", provider: model.provider, model: model.model, remote: model.remote, inputChars: req.system.length + req.user.length, outputChars: reply.length });
      return reply;
    },
  }, { fresh: true, onStep: c.options.say });
  const project = loadProject(paper);
  // Keep the counts, methods and included-study citations available even if the writing model omits them.
  draft.sections.push(
    { id: "review-objective", heading: "Review objective", text: question },
    { id: "search-and-screening", heading: "Search and screening", text: methods.slice(0, 3).join("\n\n") },
    { id: "extraction-and-synthesis", heading: "Extraction, bias assessment and synthesis", text: methods.slice(3).join("\n\n") },
    { id: "study-selection", heading: "Study selection", text: selection.trim() },
    { id: "included-studies", heading: "Included studies", text: project.bib.map((ref) => "[@" + ref.key + "]").join(" ") },
    { id: "pooled-results", heading: "Pooled results", text: results.join("\n\n") },
  );
  writeState(p.draft, draft);
  writeReviewJson(join(p.out, "review-protocol.json"), protocol);
  const artifacts = [
    "[Review protocol](review-protocol.json)", "[Extraction with evidence](../results/extraction.csv)",
    "[Risk-of-bias results](../results/risk_of_bias.csv)",
  ];
  writeFileSync(join(p.out, "draft.md"), toMarkdown(project, draft) + "\n\n## Review figures and tables\n\n" +
    [...chartLinks, ...artifacts].join("\n\n") + "\n", "utf8");
  renameSync(paper, join(c.workspace, name));
  return done("Paper draft, result tables and figures saved.", { paper: name, counts: { references: project.bib.length, syntheses: analyses.length } });
}

// Item names are abbreviated. A location means that this draft contains the indicated material.
// Items that need additional reporting or verification stay missing.
const checklist = [
  ["1", "Identify the report as a systematic review", /^# .*(?:systematic review|meta-analysis)/im],
  ["2", "Report the review in a structured abstract"],
  ["3", "Explain the rationale in light of existing knowledge"],
  ["4", "State the review objective or question"],
  ["5", "State eligibility rules and synthesis groups"],
  ["6", "List information sources and last search dates"],
  ["7", "Give reproducible search strategies"],
  ["8", "Explain how records and reports were screened"],
  ["9", "Explain how study data were collected"],
  ["10a", "Define outcomes and results sought for each"],
  ["10b", "Define other variables and assumptions about missing information"],
  ["11", "Explain study risk-of-bias assessment"],
  ["12", "Specify effect measures for each outcome"],
  ["13a", "Explain eligibility for each synthesis"],
  ["13b", "Explain data preparation and conversions"],
  ["13c", "Explain tabulation and presentation methods"],
  ["13d", "Explain synthesis methods and heterogeneity assessment"],
  ["13e", "Explain investigations of heterogeneity"],
  ["13f", "Explain sensitivity analyses"],
  ["14", "Explain assessment of missing-results bias"],
  ["15", "Explain assessment of evidence certainty"],
  ["16a", "Report study selection and the flow diagram", /^!\[PRISMA 2020 flow diagram\]/m],
  ["16b", "Cite apparently eligible studies that were excluded and give reasons"],
  ["17", "Cite included studies and present their characteristics"],
  ["18", "Present study risk-of-bias assessments", /^\[Risk-of-bias results\]/m],
  ["19", "Present individual study results with precision"],
  ["20a", "Describe studies and their risk of bias for each synthesis"],
  ["20b", "Report quantitative syntheses with precision and heterogeneity"],
  ["20c", "Report investigations of heterogeneity"],
  ["20d", "Report sensitivity analyses"],
  ["21", "Present missing-results bias assessments"],
  ["22", "Present evidence certainty"],
  ["23a", "Interpret results in the context of other evidence"],
  ["23b", "Discuss limitations of the evidence"],
  ["23c", "Discuss limitations of the review methods"],
  ["23d", "Discuss implications for practice, policy and research"],
  ["24a", "Report registration details or absence of registration"],
  ["24b", "Locate the protocol or report its absence"],
  ["24c", "Describe changes from the registration or protocol"],
  ["25", "Describe support and the role of funders"],
  ["26", "Declare competing interests"],
  ["27", "Describe availability of data, materials and code"],
] as const;

const evidence: Record<string, { heading: string; pattern: RegExp }> = {
  "4": { heading: "Review objective", pattern: /examined .+ versus .+ for .+ in / },
  "7": { heading: "Search and screening", pattern: /used the query/ },
  "8": { heading: "Search and screening", pattern: /screened titles and abstracts and then assessed/ },
  "11": { heading: "Extraction, bias assessment and synthesis", pattern: /was assessed with .+ confirmed the answers/ },
  "12": { heading: "Extraction, bias assessment and synthesis", pattern: /planned effect measure was/ },
  "19": { heading: "Review figures and tables", pattern: /!\[Forest plot for / },
  "20b": { heading: "Pooled results", pattern: /\bCI\b[\s\S]*heterogeneity/i },
  "24b": { heading: "Review figures and tables", pattern: /^\[Review protocol\]/m },
};

export function reviewChecklist(c: ReviewContext) {
  const draft = readFileSync(join(c.workspace, c.event("draft").paper!, "out", "draft.md"), "utf8");
  const sections = new Map(draft.split(/^## /m).slice(1).map((block) => {
    const end = block.indexOf("\n");
    return [block.slice(0, end), block.slice(end + 1)];
  }));
  const rows = checklist.map(([id, item, pattern]) => {
    const cue = evidence[id];
    let location = "missing";
    if (cue?.pattern.test(sections.get(cue.heading) ?? "")) location = cue.heading;
    if (pattern?.test(draft)) location = id === "1" ? "Title" : "Review figures and tables";
    return [id, item, location];
  });
  const csv = [["item", "reporting item", "draft location"], ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
  writeFileSync(join(c.out, "prisma-checklist.csv"), csv, "utf8");
  const missing = rows.filter((r) => r[2] === "missing").length;
  return done("Checklist saved with " + missing + " items marked missing.", { counts: { located: rows.length - missing, missing } });
}

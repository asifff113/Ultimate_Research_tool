// Flow-chart presets: a PRISMA 2020 flow of a systematic review and a CONSORT participant flow of a randomised
// trial, filled from a counts file, with the arithmetic checked before anything is drawn.
//
// The researcher supplies the numbers; the preset supplies the boxes, the phase bands, the side boxes for exclusions
// and the arrows. A number that does not add up is reported (DGM120) with the sum it should have been; the diagram is
// still built so the discrepancy can be seen. The box labels follow the wording of the published templates (PRISMA 2020
// for new reviews, both versions; CONSORT 2025 Figure 1); a note (DGM121) asks for a check against the published
// figure before submission, because the templates are revised from time to time.

import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { type DiagramIssue, DiagramSpec, type DiagramSpecInput, diagramIssue } from "./diagram.ts";

const N = z.number().int().min(0);
const Reason = z.strictObject({ reason: z.string().trim().min(1).max(60), n: N });
const Source = z.strictObject({ source: z.string().trim().min(1).max(60), n: N });

/**
 * PRISMA 2020, new reviews. The databases-and-registers path is always drawn; the other-methods path (PRISMA's second
 * version) is drawn only when it has sources. Its fields are optional so that counts written for the first version still parse.
 */
export const PrismaCounts = z.strictObject({
  databases: N,
  registers: N.optional(),
  duplicates: N.optional(),
  automation: N.optional(),
  otherRemoved: N.optional(),
  screened: N,
  excludedScreening: N,
  sought: N.optional(),
  notRetrieved: N.optional(),
  assessed: N,
  excludedFullText: z.array(Reason).default([]),
  includedStudies: N,
  includedReports: N.optional(),
  /** Other methods: websites, organisations, citation searching and so on, one line each. */
  otherSources: z.array(Source).optional(),
  /** Other methods: reports sought for retrieval. Left out: the records from the sources are sought in full. */
  otherSought: N.optional(),
  /** Other methods: reports not retrieved. */
  otherNotRetrieved: N.optional(),
  /** Other methods: reports assessed for eligibility. Left out: reports sought minus reports not retrieved. */
  otherAssessed: N.optional(),
  /** Other methods: reports excluded, with reasons. */
  otherExcluded: z.array(Reason).optional(),
});
export type PrismaCounts = z.infer<typeof PrismaCounts>;

const Arm = z.strictObject({
  name: z.string().trim().min(1).max(40),
  allocated: N,
  received: N.optional(),
  notReceived: N.optional(),
  lost: N.optional(),
  discontinued: N.optional(),
  analysed: N,
  excludedAnalysis: N.optional(),
});

/** CONSORT participant flow of a parallel-group randomised trial. */
export const ConsortCounts = z.strictObject({
  assessed: N,
  /** The total excluded before randomisation; left out: the sum of the reasons. */
  excluded: N.optional(),
  excludedReasons: z.array(Reason).default([]),
  randomised: N,
  arms: z.array(Arm).min(2).max(4),
});
export type ConsortCounts = z.infer<typeof ConsortCounts>;

export type FlowKind = "prisma" | "consort";
export const FLOW_KINDS: FlowKind[] = ["prisma", "consort"];

const fmt = (v: number) => v.toLocaleString("en-US");
const sum = (xs: (number | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

export interface Built {
  spec: DiagramSpec;
  issues: DiagramIssue[];
}

/** The other-methods path with its missing counts filled in from the ones given. */
function otherPath(c: PrismaCounts) {
  const identified = sum((c.otherSources ?? []).map((s) => s.n));
  const sought = c.otherSought ?? identified;
  return { identified, sought, assessed: c.otherAssessed ?? sought - (c.otherNotRetrieved ?? 0), excluded: sum((c.otherExcluded ?? []).map((r) => r.n)) };
}

/** The counts that do not add up, in plain language. Pure. */
export function checkPrisma(c: PrismaCounts, id = "prisma-flow"): DiagramIssue[] {
  const out: DiagramIssue[] = [];
  const bad = (msg: string, fix: string) => out.push(diagramIssue("DGM120", msg, fix, id));
  const identified = c.databases + (c.registers ?? 0);
  const removed = sum([c.duplicates, c.automation, c.otherRemoved]);
  if (identified - removed !== c.screened) bad(`Records identified (${fmt(identified)}) minus records removed before screening (${fmt(removed)}) is ${fmt(identified - removed)}, but records screened is ${fmt(c.screened)}.`, "Check the counts of identified and removed records.");
  const afterScreening = c.screened - c.excludedScreening;
  if (c.sought !== undefined) {
    if (afterScreening !== c.sought) bad(`Records screened (${fmt(c.screened)}) minus records excluded (${fmt(c.excludedScreening)}) is ${fmt(afterScreening)}, but reports sought for retrieval is ${fmt(c.sought)}.`, "Check the counts of screened and excluded records.");
    if (c.sought - (c.notRetrieved ?? 0) !== c.assessed) bad(`Reports sought (${fmt(c.sought)}) minus reports not retrieved (${fmt(c.notRetrieved ?? 0)}) is ${fmt(c.sought - (c.notRetrieved ?? 0))}, but reports assessed for eligibility is ${fmt(c.assessed)}.`, "Check the counts of reports sought and not retrieved.");
  } else if (afterScreening - (c.notRetrieved ?? 0) !== c.assessed) bad(`Records screened (${fmt(c.screened)}) minus records excluded (${fmt(c.excludedScreening)}) minus reports not retrieved (${fmt(c.notRetrieved ?? 0)}) is ${fmt(afterScreening - (c.notRetrieved ?? 0))}, but reports assessed for eligibility is ${fmt(c.assessed)}.`, "Check the counts of screened, excluded and assessed records.");
  const other = (c.otherSources ?? []).length ? otherPath(c) : undefined;
  if (!other && (c.otherSought !== undefined || c.otherNotRetrieved !== undefined || c.otherAssessed !== undefined || (c.otherExcluded ?? []).length)) bad("Counts for other methods are given, but no source (websites, organisations, citation searching) is.", "Add the sources identified by other methods, or remove these counts.");
  if (other && c.otherSought !== undefined && other.identified !== c.otherSought) bad(`Records identified from other methods add up to ${fmt(other.identified)}, but reports sought for retrieval is ${fmt(c.otherSought)}.`, "Check the counts of the other sources and of reports sought from them.");
  if (other && c.otherAssessed !== undefined && other.sought - (c.otherNotRetrieved ?? 0) !== c.otherAssessed) bad(`Reports sought from other methods (${fmt(other.sought)}) minus reports not retrieved (${fmt(c.otherNotRetrieved ?? 0)}) is ${fmt(other.sought - (c.otherNotRetrieved ?? 0))}, but reports assessed for eligibility is ${fmt(c.otherAssessed)}.`, "Check the counts of reports sought and not retrieved from other methods.");
  // with the other methods, the reports of both paths feed the one inclusion box
  if (c.excludedFullText.length || other) {
    const ex = sum(c.excludedFullText.map((r) => r.n)) + (other?.excluded ?? 0);
    const assessed = c.assessed + (other?.assessed ?? 0);
    const included = c.includedReports ?? c.includedStudies;
    if (assessed - ex !== included) bad(`Reports assessed (${fmt(assessed)}) minus reports excluded (${fmt(ex)}) is ${fmt(assessed - ex)}, but ${c.includedReports !== undefined ? "reports of included studies" : "studies included"} is ${fmt(included)}.`, "Check the full-text exclusions, or add every reason.");
  }
  if (c.includedReports !== undefined && c.includedStudies > c.includedReports) bad(`${fmt(c.includedStudies)} studies cannot have only ${fmt(c.includedReports)} reports.`, "Each included study has at least one report.");
  return out;
}

export function checkConsort(c: ConsortCounts, id = "consort-flow"): DiagramIssue[] {
  const out: DiagramIssue[] = [];
  const bad = (msg: string, fix: string) => out.push(diagramIssue("DGM120", msg, fix, id));
  const reasons = sum(c.excludedReasons.map((r) => r.n));
  const excluded = c.excluded ?? reasons;
  if (c.excluded !== undefined && c.excludedReasons.length && reasons !== c.excluded) bad(`The reasons for exclusion add up to ${fmt(reasons)}, but ${fmt(c.excluded)} were excluded.`, "Check the reasons, or add the missing one (for example 'other reasons').");
  if (c.assessed - excluded !== c.randomised) bad(`Assessed for eligibility (${fmt(c.assessed)}) minus excluded (${fmt(excluded)}) is ${fmt(c.assessed - excluded)}, but randomised is ${fmt(c.randomised)}.`, "Check the counts of assessed, excluded and randomised participants.");
  const allocated = sum(c.arms.map((a) => a.allocated));
  if (allocated !== c.randomised) bad(`The arms were allocated ${c.arms.map((a) => fmt(a.allocated)).join(" + ")} = ${fmt(allocated)} participants, but randomised is ${fmt(c.randomised)}.`, "The arms' allocated numbers must add up to the number randomised.");
  for (const a of c.arms) {
    if (a.received !== undefined && a.notReceived !== undefined && a.received + a.notReceived !== a.allocated) bad(`Arm "${a.name}": received (${fmt(a.received)}) plus did not receive (${fmt(a.notReceived)}) is ${fmt(a.received + a.notReceived)}, but ${fmt(a.allocated)} were allocated.`, "Check the counts of the arm's allocation.");
    // Stopping the intervention does not remove a participant from follow-up or analysis, so only the lost and the excluded are subtracted.
    if ((a.lost !== undefined || a.excludedAnalysis !== undefined) && a.allocated - (a.lost ?? 0) - (a.excludedAnalysis ?? 0) !== a.analysed) bad(`Arm "${a.name}": allocated (${fmt(a.allocated)}) minus lost to follow-up (${fmt(a.lost ?? 0)}) minus excluded from analysis (${fmt(a.excludedAnalysis ?? 0)}) is ${fmt(a.allocated - (a.lost ?? 0) - (a.excludedAnalysis ?? 0))}, but analysed is ${fmt(a.analysed)}.`, "Check the counts of lost, excluded and analysed participants.");
  }
  return out;
}

/** Labels to compare with the published figure; the templates are revised from time to time. */
const LABEL_NOTES: Record<FlowKind, string> = {
  prisma: "The box labels follow the wording of the PRISMA 2020 flow diagram templates for new reviews, both versions (databases and registers only, and with other sources); compare them with the published figure before submission. * Report counts for each database or register if practicable; ** state how many records were excluded by a human vs automation tools, if used.",
  consort: "Check the box labels against the published Figure 1 of the CONSORT 2025 statement before submission: the labels follow its wording, but the template is revised from time to time.",
};

const reasonLines = (rs: { reason: string; n: number }[]) => rs.map((r) => `${r.reason} (*n* = ${fmt(r.n)})`).join("\n");

export function prismaSpec(counts: PrismaCounts, o: { id?: string; title?: string; theme?: DiagramSpec["theme"] } = {}): Built {
  const c = PrismaCounts.parse(counts);
  const id = o.id ?? "prisma-flow";
  const m = ["m1"];
  const identified = c.databases + (c.registers ?? 0);
  const other = (c.otherSources ?? []).length ? otherPath(c) : undefined;
  const removedLines = [c.duplicates !== undefined ? `Duplicate records removed (*n* = ${fmt(c.duplicates)})` : "", c.automation !== undefined ? `Records marked as ineligible by automation tools (*n* = ${fmt(c.automation)})` : "", c.otherRemoved !== undefined ? `Records removed for other reasons (*n* = ${fmt(c.otherRemoved)})` : ""].filter(Boolean);
  const nodes: DiagramSpecInput["nodes"] = [
    { id: "identified", label: "Records identified from*:", shape: "box", body: [`Databases (*n* = ${fmt(c.databases)})`, c.registers !== undefined ? `Registers (*n* = ${fmt(c.registers)})` : ""].filter(Boolean).join("\n"), stage: "identification", claimIds: m },
    ...(removedLines.length ? [{ id: "removed", label: "Records removed before screening:", shape: "box" as const, body: removedLines.join("\n"), stage: "identification", claimIds: m }] : []),
    { id: "screened", label: "Records screened", shape: "box", n: c.screened, stage: "screening", claimIds: m },
    { id: "excluded", label: "Records excluded**", shape: "box", n: c.excludedScreening, stage: "screening", claimIds: m },
    ...(c.sought !== undefined ? [{ id: "sought", label: "Reports sought for retrieval", shape: "box" as const, n: c.sought, stage: "screening", claimIds: m }] : []),
    ...(c.notRetrieved !== undefined ? [{ id: "notretrieved", label: "Reports not retrieved", shape: "box" as const, n: c.notRetrieved, stage: "screening", claimIds: m }] : []),
    { id: "assessed", label: "Reports assessed for eligibility", shape: "box", n: c.assessed, stage: "screening", claimIds: m },
    ...(c.excludedFullText.length ? [{ id: "excludedft", label: "Reports excluded:", shape: "box" as const, body: reasonLines(c.excludedFullText), stage: "screening", claimIds: m }] : []),
    // the other-methods path (PRISMA's second version): retrieval starts straight after identification
    ...(other ? [{ id: "otheridentified", label: "Records identified from:", shape: "box" as const, body: (c.otherSources ?? []).map((s) => `${s.source} (*n* = ${fmt(s.n)})`).join("\n"), stage: "identification", claimIds: m }] : []),
    ...(other && c.otherSought !== undefined ? [{ id: "othersought", label: "Reports sought for retrieval", shape: "box" as const, n: c.otherSought, stage: "screening", claimIds: m }] : []),
    ...(other && c.otherNotRetrieved !== undefined ? [{ id: "othernotretrieved", label: "Reports not retrieved", shape: "box" as const, n: c.otherNotRetrieved, stage: "screening", claimIds: m }] : []),
    ...(other ? [{ id: "otherassessed", label: "Reports assessed for eligibility", shape: "box" as const, n: other.assessed, stage: "screening", claimIds: m }] : []),
    ...(other && (c.otherExcluded ?? []).length ? [{ id: "otherexcluded", label: "Reports excluded:", shape: "box" as const, body: reasonLines(c.otherExcluded ?? []), stage: "screening", claimIds: m }] : []),
    { id: "included", label: "Studies included in review", shape: "box", body: c.includedReports !== undefined ? `Reports of included studies (*n* = ${fmt(c.includedReports)})` : undefined, n: c.includedStudies, stage: "included", claimIds: m },
  ];
  const has = (x: string) => nodes.some((n) => n.id === x);
  const edges: DiagramSpecInput["edges"] = [{ from: "identified", to: "screened", style: "solid", claimIds: m }];
  const align: string[][] = [];
  if (has("removed")) {
    edges.push({ from: "identified", to: "removed", style: "solid", claimIds: m });
    align.push(["identified", "removed"]);
  }
  edges.push({ from: "screened", to: "excluded", style: "solid", claimIds: m });
  align.push(["screened", "excluded"]);
  let last = "screened";
  if (has("sought")) {
    edges.push({ from: "screened", to: "sought", style: "solid", claimIds: m });
    last = "sought";
    if (has("notretrieved")) {
      edges.push({ from: "sought", to: "notretrieved", style: "solid", claimIds: m });
      align.push(["sought", "notretrieved"]);
    }
  } else if (has("notretrieved")) {
    edges.push({ from: "screened", to: "notretrieved", style: "solid", claimIds: m });
    align.push(["screened", "notretrieved"]);
  }
  edges.push({ from: last, to: "assessed", style: "solid", claimIds: m });
  if (has("excludedft")) {
    edges.push({ from: "assessed", to: "excludedft", style: "solid", claimIds: m });
    align.push(["assessed", "excludedft"]);
  }
  edges.push({ from: "assessed", to: "included", style: "solid", claimIds: m });
  if (other) {
    let from = "otheridentified";
    if (has("othersought")) {
      edges.push({ from, to: "othersought", style: "solid", claimIds: m });
      from = "othersought";
      if (has("othernotretrieved")) {
        edges.push({ from: "othersought", to: "othernotretrieved", style: "solid", claimIds: m });
        align.push(["othersought", "othernotretrieved"]);
      }
    } else if (has("othernotretrieved")) {
      edges.push({ from, to: "othernotretrieved", style: "solid", claimIds: m });
      align.push([from, "othernotretrieved"]);
    }
    edges.push({ from, to: "otherassessed", style: "solid", claimIds: m });
    if (has("otherexcluded")) {
      edges.push({ from: "otherassessed", to: "otherexcluded", style: "solid", claimIds: m });
      align.push(["otherassessed", "otherexcluded"]);
    }
    edges.push({ from: "otherassessed", to: "included", style: "solid", claimIds: m });
  }
  const spec = DiagramSpec.parse({
    id,
    title: o.title ?? `PRISMA 2020 flow diagram: ${fmt(identified + (other?.identified ?? 0))} records identified, ${fmt(c.includedStudies)} studies included.`,
    note: LABEL_NOTES.prisma,
    theme: o.theme ?? "classic",
    direction: "TB",
    wrap: "none",
    stages: [
      { id: "identification", title: "Identification", band: true },
      { id: "screening", title: "Screening", band: true },
      { id: "included", title: "Included", band: true },
    ],
    nodes,
    edges,
    align,
  });
  return { spec, issues: [...checkPrisma(c, id), diagramIssue("DGM121", LABEL_NOTES.prisma, "Compare the labels with the published figure.", id)] };
}

export function consortSpec(counts: ConsortCounts, o: { id?: string; title?: string; theme?: DiagramSpec["theme"] } = {}): Built {
  const c = ConsortCounts.parse(counts);
  const id = o.id ?? "consort-flow";
  const m = ["m1"];
  const excluded = c.excluded ?? sum(c.excludedReasons.map((r) => r.n));
  const nodes: DiagramSpecInput["nodes"] = [
    { id: "assessed", label: "Assessed for eligibility", shape: "box", n: c.assessed, stage: "enrolment", claimIds: m },
    { id: "excluded", label: "Excluded", shape: "box", n: excluded, body: c.excludedReasons.length ? reasonLines(c.excludedReasons) : undefined, stage: "enrolment", claimIds: m },
    { id: "randomised", label: "Randomised", shape: "box", n: c.randomised, stage: "enrolment", claimIds: m },
  ];
  const edges: DiagramSpecInput["edges"] = [
    { from: "assessed", to: "excluded", style: "solid", claimIds: m },
    { from: "assessed", to: "randomised", style: "solid", claimIds: m },
  ];
  const align: string[][] = [["assessed", "excluded"]];
  c.arms.forEach((a, i) => {
    const k = `a${i + 1}`;
    const alloc = [a.received !== undefined ? `Received allocated intervention (*n* = ${fmt(a.received)})` : "", a.notReceived !== undefined ? `Did not receive allocated intervention (*n* = ${fmt(a.notReceived)})` : ""].filter(Boolean).join("\n");
    nodes.push({ id: `${k}_alloc`, label: `Allocated to ${a.name}`, shape: "box", n: a.allocated, body: alloc || undefined, stage: "allocation", claimIds: m });
    // the template's follow-up box has no heading: discontinuation first, then loss to follow-up. The template's
    // "(give reasons)" prompts are left out: they ask the author for text, and do not belong in a finished figure.
    const lost = a.lost !== undefined ? `Lost to follow-up for primary outcome (*n* = ${fmt(a.lost)})` : "";
    nodes.push({ id: `${k}_follow`, label: a.discontinued !== undefined ? "Discontinued intervention" : "Follow-up", shape: "box", n: a.discontinued, body: lost || (a.discontinued === undefined ? "Followed up" : undefined), stage: "followup", claimIds: m });
    nodes.push({ id: `${k}_analysed`, label: "Analysed for primary outcome", shape: "box", n: a.analysed, body: a.excludedAnalysis !== undefined ? `Excluded from analysis (*n* = ${fmt(a.excludedAnalysis)})` : undefined, stage: "analysis", claimIds: m });
    edges.push({ from: "randomised", to: `${k}_alloc`, style: "solid", claimIds: m }, { from: `${k}_alloc`, to: `${k}_follow`, style: "solid", claimIds: m }, { from: `${k}_follow`, to: `${k}_analysed`, style: "solid", claimIds: m });
  });
  const spec = DiagramSpec.parse({
    id,
    title: o.title ?? `CONSORT participant flow: ${fmt(c.assessed)} assessed, ${fmt(c.randomised)} randomised to ${c.arms.map((a) => a.name).join(" or ")}.`,
    note: LABEL_NOTES.consort,
    theme: o.theme ?? "classic",
    direction: "TB",
    wrap: "none",
    stages: [
      { id: "enrolment", title: "Enrolment", band: true },
      { id: "allocation", title: "Allocation", band: true },
      { id: "followup", title: "Follow-up", band: true },
      { id: "analysis", title: "Analysis", band: true },
    ],
    nodes,
    edges,
    align,
  });
  return { spec, issues: [...checkConsort(c, id), diagramIssue("DGM121", LABEL_NOTES.consort, "Compare the labels with the published figure.", id)] };
}

/** Reads a counts file (JSON or YAML) and builds the preset. */
export function flowFromText(kind: FlowKind, text: string, o: { id?: string; title?: string; theme?: DiagramSpec["theme"]; claim?: string } = {}): Built {
  const raw: unknown = parseYaml(text);
  const parsed = (kind === "prisma" ? PrismaCounts : ConsortCounts).safeParse(raw);
  if (!parsed.success) throw new Error(`The ${kind === "prisma" ? "PRISMA" : "CONSORT"} counts file is not valid: ${z.prettifyError(parsed.error).replace(/\n/g, " ")}`);
  const built = kind === "prisma" ? prismaSpec(parsed.data as PrismaCounts, o) : consortSpec(parsed.data as ConsortCounts, o);
  // the boxes cite the method claim that states the review or trial design; the preset cites "m1" until told which
  if (!o.claim) return built;
  const claimIds = [o.claim];
  const sp = built.spec;
  return { ...built, spec: DiagramSpec.parse({ ...sp, nodes: sp.nodes.map((n) => ({ ...n, claimIds })), edges: sp.edges.map((e) => ({ ...e, claimIds })) }) };
}

/** An example counts file for each preset, with numbers that add up. */
export const FLOW_TEMPLATES: Record<FlowKind, string> = {
  prisma: `# PRISMA 2020 counts: replace every number with your own, then run: urt diagram flow prisma counts.yaml
databases: 1200
registers: 40
duplicates: 210
automation: 0
otherRemoved: 0
screened: 1030
excludedScreening: 860
sought: 170
notRetrieved: 12
assessed: 158
excludedFullText:
  - { reason: Wrong population, n: 61 }
  - { reason: Wrong outcome, n: 44 }
  - { reason: No full text in English, n: 9 }
includedStudies: 40
includedReports: 44
`,
  consort: `# CONSORT counts: replace every number with your own, then run: urt diagram flow consort counts.yaml
assessed: 420
excludedReasons:
  - { reason: Not meeting inclusion criteria, n: 130 }
  - { reason: Declined to participate, n: 60 }
  - { reason: Other reasons, n: 20 }
randomised: 210
arms:
  - { name: intervention, allocated: 105, received: 100, notReceived: 5, lost: 8, discontinued: 4, analysed: 97 }
  - { name: control, allocated: 105, received: 103, notReceived: 2, lost: 6, discontinued: 2, analysed: 99 }
`,
};

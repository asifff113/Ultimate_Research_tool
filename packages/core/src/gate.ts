// The pre-submission gate: one list of what blocks a submission and what a reviewer or editor would notice.
// Pure code, no model. It reads the draft and never changes it. Venue limits come from the venue's own
// author guidelines (see packs.ts: every limit carries its page and the day it was read).

import { existsSync } from "node:fs";
import { checkDraft, type Flag } from "./check.ts";
import { loadDiagramSpecs } from "./diagram.ts";
import { loadFigureSpecs } from "./figures.ts";
import { Draft } from "./writer.ts";
import { type StatementKind, type VenuePolicy, type WordLimit, findVenue, loadSkills } from "./packs.ts";
import { paths, readState, type Project } from "./project.ts";
import { localRefCheck, readRefReport } from "./refcheck.ts";
import { CITE_RE, citationKeys, renderRefs } from "./refs.ts";

export type GateSeverity = "block" | "warn" | "pass";
export type GateGroup = "Length" | "Required parts" | "Anonymity" | "Draft checks" | "References" | "Figures and tables" | "AI-use declaration" | "Venue";

export interface GateItem {
  /** Stable name of the check, for tests and links. */
  id: string;
  severity: GateSeverity;
  group: GateGroup;
  /** The rule behind it: a venue rule in words, or the check's own id (URT001, …). */
  rule: string;
  /** Where it applies: "Abstract ¶2", "Whole paper", "refs.bib". */
  where: string;
  message: string;
  fix?: string;
  /** Set where the screen can jump to the place in the draft. */
  section?: string;
  paragraph?: number;
}

export interface GateReport {
  venue: { id: string; label: string; guidelines?: string; guidelinesChecked?: string } | null;
  verdict: "ready" | "blocked";
  counts: { block: number; warn: number; pass: number };
  items: GateItem[];
}

interface Part {
  id: string;
  heading: string;
  text: string;
}

const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const paragraphsOf = (text: string) => text.split(/\n\s*\n/);
const where = (heading: string, paragraph?: number) => (paragraph ? `${heading} ¶${paragraph}` : heading);

/** Words as a venue's counter sees them: values filled in, citations and markdown marks left out. */
export function countWords(p: Pick<Project, "cells">, text: string): number {
  const plain = renderRefs(text, p.cells).text.replace(CITE_RE, " ").replace(/\[fig:[^\]]+\]/g, " ");
  return plain.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const NOT_MAIN_TEXT = /^(?:abstract|summary|acknowledge?ments?|references|bibliography|appendi(?:x|ces)|supplementary\b.*|declarations?)$/i;

// ---------- statements and sections ----------

const STATEMENTS: Record<Exclude<StatementKind, "ai-use">, { label: string; heading: RegExp; text: RegExp; fix: string }> = {
  "data-availability": {
    label: "data availability statement",
    heading: /\bdata\s+(?:and\s+(?:code|materials?)\s+)?availability\b|\bavailability\s+of\s+(?:data|materials?)\b|\bdata\s+sharing\b/i,
    text: /\bdata\s+availability\b|\b(?:data|datasets?)\b[^.]{0,80}\b(?:are|is|will be|have been|can be)\b[^.]{0,40}\b(?:available|deposited|shared|archived|obtained)\b/i,
    fix: 'Add a section "Data availability" that says where the data can be found, or why it cannot be shared.',
  },
  "code-availability": {
    label: "code availability statement",
    heading: /\bcode\s+(?:and\s+data\s+)?availability\b|\bsoftware\s+availability\b|\bavailability\s+of\s+(?:code|software)\b/i,
    text: /\bcode\s+availability\b|\b(?:code|software|scripts?)\b[^.]{0,60}\b(?:is|are|will be|has been|have been|can be)\b[^.]{0,30}\b(?:available|released|deposited|archived|shared)\b/i,
    fix: 'Add a section "Code availability" that says where the code can be found, or why it cannot be shared.',
  },
  "conflicts-of-interest": {
    label: "conflict-of-interest statement",
    heading: /\bconflicts?\s+of\s+interests?\b|\bcompeting\s+interests?\b|\bdeclarations?\s+of\s+interests?\b/i,
    text: /\b(?:conflicts?\s+of\s+interests?|competing\s+interests?)\b/i,
    fix: 'Add a section "Conflicts of interest", even if the statement is "The authors declare no conflicts of interest."',
  },
  funding: {
    label: "funding statement",
    heading: /\bfunding\b|\bfinancial\s+support\b/i,
    text: /\b(?:funded|supported|financed)\s+by\b|\b(?:received|had)\s+no\s+(?:specific\s+)?funding\b|\bfunding\s+statement\b/i,
    fix: 'Add a section "Funding" that names the funders, or says the work received no specific funding.',
  },
  "ethics-approval": {
    label: "ethics statement",
    heading: /\bethic(?:s|al)\b|\binstitutional\s+review\b|\binformed\s+consent\b/i,
    text: /\b(?:ethics\s+(?:committee|approval|board|statement)|institutional\s+review\s+board|IRB|ethical\s+(?:approval|review)|informed\s+consent)\b/i,
    fix: 'Add an ethics statement: the approving body and number, or that no approval was needed and why.',
  },
  "author-contributions": {
    label: "author contributions statement",
    heading: /\bauthor\s+contributions?\b|\bcontributions?\s+of\s+(?:the\s+)?authors\b|\bCRediT\b/i,
    text: /\bauthor\s+contributions?\b|\bCRediT\b/i,
    fix: 'Add a section "Author contributions" that says who did what.',
  },
};

const AI_HEADING = /\b(?:ai|generative\s+ai|llm)\b.*\b(?:use|usage|declaration|disclosure|statement|assist\w*)\b|\b(?:use|usage|declaration|disclosure)\b.*\b(?:ai|generative\s+ai|llm)\b/i;

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// ---------- the double-blind scan ----------

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const AFFILIATION = /\b(?:University|Institute|Laboratory|Department|School|Faculty|College)\s+of\s+[A-Z][\w-]+(?:\s+[A-Z][\w-]+){0,3}\b|\b[A-Z][\w-]+(?:\s+[A-Z][\w-]+)?\s+(?:University|Institute of Technology)\b/g;
const SELF_REFERENCE = /\b(?:our|my)\s+(?:own\s+)?(?:previous|prior|earlier|past|recent|preliminary)\s+(?:work|papers?|studies|study|research|results|findings|experiments?|publications?)\b|\b(?:we|I)\s+(?:previously|earlier|recently)\s+(?:showed|shown|reported|found|demonstrated|proposed|introduced|developed|published|presented)\b|\bin\s+(?:our|my)\s+(?:earlier|previous|prior)\b/i;
const FIRST_PERSON_PRIOR = /\b(?:our|my)\b[^.]{0,40}\[@[^\]]+\]|\bwe\b[^.]{0,60}\[@[^\]]+\]/i;
const CODE_HOST = /\bhttps?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|bitbucket\.org|huggingface\.co|osf\.io|zenodo\.org|sites\.google\.com)\/[^\s)\]]+/gi;
const GRANT = /\b(?:grant|award|contract|project)\s+(?:no\.?|number|#)\s*[A-Z0-9][\w/-]{2,}/gi;

/** A person's names as they would appear in text: the whole name (strong) and the family name (weak). */
function nameForms(author: string): { full: string; family: string } | null {
  const full = author.replace(/\s+/g, " ").trim();
  const family = full.includes(",") ? full.split(",")[0]!.trim() : (full.split(" ").at(-1) ?? "");
  return full.length >= 4 && family.length >= 3 ? { full, family } : null;
}

function leakItems(p: Project, draft: Draft, parts: Part[]): GateItem[] {
  const items: GateItem[] = [];
  const add = (item: Omit<GateItem, "group" | "rule"> & { rule?: string }) =>
    items.push({ group: "Anonymity", rule: "Double-anonymised review: nothing in the manuscript may identify the authors", ...item });
  const everything = [{ id: "title", heading: "Title", text: draft.title }, ...parts];
  const names = p.config.authors.map(nameForms).filter((x): x is { full: string; family: string } => !!x);
  const authorFamilies = new Set(names.map((n) => n.family.toLowerCase()));
  const byKey = new Map(p.bib.map((b) => [b.key, b]));
  const ownKey = (k: string) => (byKey.get(k)?.authors ?? []).some((a) => authorFamilies.has((nameForms(a)?.family ?? "").toLowerCase()));

  const found = { names: 0, email: 0, affiliation: 0, self: 0, url: 0, grant: 0 };
  for (const part of everything) {
    paragraphsOf(part.text).forEach((para, i) => {
      const at = { section: part.heading, paragraph: i + 1, where: where(part.heading, i + 1) };
      for (const n of names) {
        const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`(?<![\\p{L}\\d])${esc(n.full)}(?![\\p{L}\\d])`, "iu").test(para)) {
          found.names++;
          add({ id: "blind.author-name", severity: "block", ...at, message: `The author name "${n.full}" appears in the text.`, fix: "Remove it, or refer to your own work in the third person (\"Smith et al. showed …\" becomes a citation to the work, not to you)." });
        } else if (new RegExp(`(?<![\\p{L}\\d])${esc(n.family)}(?![\\p{L}\\d])`, "u").test(para)) {
          found.names++;
          add({ id: "blind.author-family-name", severity: "warn", ...at, message: `The surname "${n.family}" of an author listed in urt.yaml appears in the text.`, fix: "If it names you, remove it. If it is another person with the same name, ignore this." });
        }
      }
      for (const m of para.matchAll(EMAIL)) {
        found.email++;
        add({ id: "blind.email", severity: "block", ...at, message: `An email address appears in the text: ${m[0]}`, fix: "Remove it." });
      }
      for (const m of para.matchAll(AFFILIATION)) {
        found.affiliation++;
        add({ id: "blind.affiliation", severity: "warn", ...at, message: `"${m[0]}" looks like an affiliation.`, fix: 'Say "a university in …" or remove it, unless it only names a place that is part of the study design and does not identify you.' });
      }
      for (const s of para.split(/(?<=[.!?])\s+/)) {
        const ownCitation = citationKeys(s).some(ownKey);
        if (SELF_REFERENCE.test(s) || (ownCitation && FIRST_PERSON_PRIOR.test(s))) {
          found.self++;
          add({ id: "blind.self-reference", severity: "warn", ...at, message: `Refers to the authors' own earlier work in the first person: "${clip(s, 100)}"`, fix: 'Write it in the third person: "Smith et al. [3] showed …".' });
        }
      }
      for (const m of para.matchAll(CODE_HOST)) {
        found.url++;
        add({ id: "blind.link", severity: "warn", ...at, message: `A link to a public repository or personal site: ${clip(m[0], 80)}`, fix: "Use an anonymised repository link, or add the code as supplementary material." });
      }
      for (const m of para.matchAll(GRANT)) {
        found.grant++;
        add({ id: "blind.grant", severity: "warn", ...at, message: `A grant or award number: "${m[0]}"`, fix: "Leave funding details out until the camera-ready version." });
      }
    });
  }
  for (const part of parts) {
    if (/^acknowledge?ments?$/i.test(part.heading.trim()) && part.text.trim())
      add({ id: "blind.acknowledgements", severity: "warn", section: part.heading, where: part.heading, message: "An acknowledgements section is in the manuscript; it usually names people and funders.", fix: "Remove it for the anonymous submission and add it back in the camera-ready version." });
  }
  if (!items.length) add({ id: "blind.clean", severity: "pass", where: "Whole paper", message: "No author names, emails, affiliations, first-person self-references, repository links or acknowledgements were found. The scan cannot see what is only in your PDF or supplementary files." });
  return items;
}

// ---------- the gate ----------

/** The venue to check against: the one named, or the one in urt.yaml. A venue file in the project's skills/ folder counts. */
export function resolveGateVenue(p: Project, id?: string): VenuePolicy | undefined {
  if (!id) return p.venue;
  const skills = loadSkills(existsSync(paths(p.dir).skills) ? [paths(p.dir).skills] : []);
  const venue = findVenue(skills, id);
  if (!venue) throw new Error(`No venue called "${id}". "urt venues" lists them; a venue file of your own goes in ${paths(p.dir).skills}/venues/.`);
  return venue;
}

export function gate(p: Project, venue: VenuePolicy | undefined = p.venue, draftArg?: Draft): GateReport {
  const draft = draftArg ?? readState(paths(p.dir).draft, Draft);
  if (!draft) throw new Error("This paper has no draft yet. Write it first.");
  const parts: Part[] = [{ id: "abstract", heading: "Abstract", text: draft.abstract }, ...draft.sections];
  const items: GateItem[] = [];
  const add = (item: GateItem) => items.push(item);

  // The venue
  if (!venue) {
    add({ id: "venue.none", severity: "warn", group: "Venue", rule: "No venue selected", where: "urt.yaml", message: "No venue is set, so word limits, required sections and anonymity were not checked.", fix: 'Set venue: in urt.yaml, or run "urt gate --venue <id>" ("urt venues" lists them).' });
  } else if (!(venue.guidelines && venue.guidelinesChecked)) {
    add({ id: "venue.no-limits", severity: "pass", group: "Venue", rule: venue.label, where: "Whole paper", message: `${venue.label} sets its limits per journal, so none are recorded here. Check the journal's own instructions for authors.` });
  } else {
    add({ id: "venue.limits-source", severity: "pass", group: "Venue", rule: venue.label, where: "Whole paper", message: `Limits for ${venue.label} come from ${venue.guidelines}, read on ${venue.guidelinesChecked}. Check the page again before you submit.` });
  }

  // Length
  const body = parts.filter((x) => x.id !== "abstract" && !NOT_MAIN_TEXT.test(x.heading.trim()));
  const mainWords = body.reduce((n, x) => n + countWords(p, x.text), 0);
  const abstractWords = countWords(p, draft.abstract);
  const limitItem = (id: string, what: string, words: number, limit: WordLimit | undefined, place: string) => {
    if (!limit) return;
    const over = words > limit.words;
    add({
      id, group: "Length", where: place, section: place === "Abstract" ? "Abstract" : undefined,
      severity: over ? (limit.strict ? "block" : "warn") : "pass",
      rule: `${what}: ${limit.strict ? "at most" : "ideally at most"} ${limit.words} words`,
      message: over ? `${words} words, ${words - limit.words} over the ${limit.words}-word limit.` : `${words} of ${limit.words} words.`,
      fix: over ? "Cut it, or move detail to supplementary material." : undefined,
    });
  };
  if (venue?.wordLimit) {
    const total = venue.wordLimit.counts === "main-text-with-abstract" ? mainWords + abstractWords : mainWords;
    limitItem("length.words", venue.wordLimit.counts === "main-text-with-abstract" ? "Abstract and main text" : "Main text", total, venue.wordLimit, "Whole paper");
  }
  limitItem("length.abstract", "Abstract", abstractWords, venue?.abstractWordLimit, "Abstract");
  if (venue?.pageLimit) add({ id: "length.pages", severity: "pass", group: "Length", rule: `${venue.pageLimit} pages`, where: "Whole paper", message: `${venue.label} limits length in pages (${venue.pageLimit}). The gate cannot count pages from the draft: check the compiled PDF. The main text has ${mainWords} words.` });

  // Required sections and statements
  const headings = parts.map((x) => ({ part: x, norm: normalize(x.heading) }));
  for (const need of venue?.requiredSections ?? []) {
    const hit = headings.find((h) => h.norm === normalize(need) || h.norm.includes(normalize(need)));
    // The export puts the AI-use statement under the venue's heading (Acknowledgments for some), so that section will exist.
    const exportAdds = !hit && p.config.disclosure && venue && normalize(venue.heading).includes(normalize(need));
    // The reference list is written from refs.bib at export, so it is never a section of the draft.
    const listExport = !hit && /^(?:references?|bibliography)$/i.test(need.trim());
    add(hit
      ? { id: "section.present", severity: "pass", group: "Required parts", rule: `Section "${need}" is required`, where: hit.part.heading, section: hit.part.heading, message: `The section "${hit.part.heading}" is there.` }
      : listExport
      ? { id: "section.present", severity: "pass", group: "Required parts", rule: `Section "${need}" is required`, where: "refs.bib", message: "The export writes the reference list from refs.bib." }
      : exportAdds
      ? { id: "section.present", severity: "pass", group: "Required parts", rule: `Section "${need}" is required`, where: venue.heading, message: `The export adds the section "${venue.heading}" with the AI-use statement.` }
      : { id: "section.missing", severity: "block", group: "Required parts", rule: `Section "${need}" is required`, where: "Whole paper", message: `The paper has no section "${need}".`, fix: `Add a section headed "${need}".` });
  }
  for (const kind of venue?.requiredStatements ?? []) {
    if (kind === "ai-use") continue; // checked below, with the export in mind
    const spec = STATEMENTS[kind];
    const byHeading = headings.find((h) => h.part.text.trim() && spec.heading.test(h.part.heading));
    const byText = byHeading ? undefined : parts.find((x) => x.text.trim() && x.id !== "abstract" && spec.text.test(x.text));
    const hit = byHeading?.part ?? byText;
    add(hit
      ? { id: `statement.${kind}`, severity: "pass", group: "Required parts", rule: `A ${spec.label} is required`, where: hit.heading, section: hit.heading, message: `A ${spec.label} is in "${hit.heading}".` }
      : { id: `statement.${kind}`, severity: "block", group: "Required parts", rule: `A ${spec.label} is required`, where: "Whole paper", message: `No ${spec.label} was found (no section for it, and no paragraph that states it).`, fix: spec.fix });
  }

  // Anonymity
  if (venue?.review === "double-blind") items.push(...leakItems(p, draft, parts));

  // The checks that run on every draft: errors block, warnings warn, notes are counted only.
  const flags = checkDraft(p, draft);
  const figureRule = (f: Flag) => /^URT40\d$/.test(f.rule);
  for (const f of flags.filter((x) => x.severity !== "info" && x.rule !== "URT004")) {
    add({
      id: `check.${f.rule}`,
      severity: f.severity === "error" ? "block" : "warn",
      group: figureRule(f) ? "Figures and tables" : "Draft checks",
      rule: f.rule,
      where: where(f.section, f.paragraph || undefined),
      section: f.section,
      paragraph: f.paragraph || undefined,
      message: `${f.message} ${f.excerpt ? `“${f.excerpt}”` : ""}`.trim(),
      fix: f.fix,
    });
  }
  const notes = flags.filter((x) => x.severity === "info").length;
  if (!flags.some((x) => x.severity !== "info" && x.rule !== "URT004" && !figureRule(x))) add({ id: "check.clean", severity: "pass", group: "Draft checks", rule: "urt check", where: "Whole paper", message: `No errors or warnings from urt check${notes ? ` (${notes} style note${notes === 1 ? "" : "s"}; run urt check to read them)` : ""}.` });

  // Figures and tables
  const figures = loadFigureSpecs(p.dir).specs.length + loadDiagramSpecs(p.dir).specs.length;
  const allText = parts.map((x) => x.text).join("\n\n");
  const used = new Set<string>();
  const tableOf = new Map([...p.cells].map(([ref, c]) => [ref, c.table]));
  for (const u of renderRefs(allText, p.cells).uses) for (const r of u.refs) used.add(tableOf.get(r) ?? "");
  const tables = p.tables.filter((t) => used.has(t.name)).length;
  for (const [id, what, n, max] of [["figures.count", "figures", figures, venue?.figureLimit], ["tables.count", "tables", tables, venue?.tableLimit]] as const) {
    if (max === undefined) continue;
    add(n > max
      ? { id, severity: "block", group: "Figures and tables", rule: `At most ${max} ${what}`, where: "Whole paper", message: `${n} ${what}, ${n - max} over the limit of ${max}.`, fix: `Move ${n - max} to supplementary material.` }
      : { id, severity: "pass", group: "Figures and tables", rule: `At most ${max} ${what}`, where: "Whole paper", message: `${n} of ${max} ${what}.` });
  }
  if (!items.some((i) => i.group === "Figures and tables" && i.severity !== "pass") && !items.some((i) => i.id === "figures.count" || i.id === "tables.count"))
    add({ id: "figures.clean", severity: "pass", group: "Figures and tables", rule: "URT401–URT405", where: "Whole paper", message: "Every figure and diagram is cited, and the figure and diagram checkers found nothing to stop." });

  // References
  const cited = new Map<string, { section: string; paragraph: number }>();
  for (const part of parts) paragraphsOf(part.text).forEach((para, i) => { for (const k of citationKeys(para)) if (!cited.has(k)) cited.set(k, { section: part.heading, paragraph: i + 1 }); });
  const refStart = items.length;
  for (const [key, at] of cited) {
    if (!p.bibKeys.has(key)) add({ id: "refs.unresolved", severity: "block", group: "References", rule: "URT004", where: where(at.section, at.paragraph), section: at.section, paragraph: at.paragraph, message: `The citation "[@${key}]" is not in refs.bib.`, fix: "Add the entry to refs.bib or fix the key." });
  }
  const citedEntries = p.bib.filter((b) => cited.has(b.key));
  for (const issue of localRefCheck(citedEntries).issues) {
    const at = cited.get(issue.key);
    add({ id: `refs.${issue.kind}`, severity: "warn", group: "References", rule: "Reference check (offline)", where: "refs.bib", section: at?.section, paragraph: at?.paragraph, message: `${issue.key}: ${issue.message}`, fix: "Fix the entry in refs.bib, or run urt refs to look it up online." });
  }
  const noDoi = citedEntries.filter((b) => !b.doi).map((b) => b.key);
  if (noDoi.length) add({ id: "refs.no-doi", severity: "warn", group: "References", rule: "Reference check (offline)", where: "refs.bib", message: `${noDoi.length} cited reference${noDoi.length === 1 ? " has" : "s have"} no DOI: ${noDoi.slice(0, 8).join(", ")}${noDoi.length > 8 ? ", …" : ""}.`, fix: "Add the DOI where the work has one; urt refs can look it up online." });
  if (!readRefReport(p.dir)?.online) add({ id: "refs.not-checked-online", severity: "warn", group: "References", rule: "Reference check (online)", where: "refs.bib", message: "The references have not been checked online, so retractions and wrong details are not ruled out.", fix: "Run urt refs (it asks Crossref, and only when you run it)." });
  if (!items.slice(refStart).some((i) => i.severity !== "pass") && cited.size) add({ id: "refs.clean", severity: "pass", group: "References", rule: "Reference check", where: "refs.bib", message: `All ${cited.size} cited references are in refs.bib and have a DOI.` });
  if (!cited.size) add({ id: "refs.none", severity: "pass", group: "References", rule: "Reference check", where: "refs.bib", message: "The draft cites no references." });

  // AI-use declaration
  if (venue && venue.aiDeclaration !== "not-required") {
    const section = parts.find((x) => x.text.trim() && AI_HEADING.test(x.heading));
    if (p.config.disclosure || section) add({ id: "ai.declaration", severity: "pass", group: "AI-use declaration", rule: `${venue.label} requires a declaration of AI use`, where: section?.heading ?? venue.heading, section: section?.heading, message: section ? `The paper has its own section "${section.heading}".` : `The export adds "${venue.heading}" (${venue.placement.replace("-", " ")}) in the venue's wording.` });
    else add({ id: "ai.declaration", severity: "block", group: "AI-use declaration", rule: `${venue.label} requires a declaration of AI use`, where: "urt.yaml", message: "Exports leave out the AI-use statement (disclosure: false) and the paper has no section for it.", fix: `Set disclosure: true in urt.yaml, or add a section "${venue.heading}".` });
  } else if (venue) {
    add({ id: "ai.declaration", severity: "pass", group: "AI-use declaration", rule: `${venue.label}: no general declaration required`, where: "Whole paper", message: `${venue.label} asks for a declaration only for some uses (see "urt venues"). The export still adds a statement unless disclosure: false is set.` });
  }

  const counts = { block: 0, warn: 0, pass: 0 };
  for (const i of items) counts[i.severity]++;
  const order = { block: 0, warn: 1, pass: 2 } as const;
  items.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    venue: venue ? { id: venue.id, label: venue.label, guidelines: venue.guidelines, guidelinesChecked: venue.guidelinesChecked } : null,
    verdict: counts.block ? "blocked" : "ready",
    counts,
    items,
  };
}

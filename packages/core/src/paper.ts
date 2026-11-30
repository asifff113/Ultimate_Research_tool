// A finished paper as the review and response tools read it: from a project in the workspace (its draft,
// with values filled in) or from pasted or uploaded text. Every sentence gets an id, so findings and
// answers can point at exact words.

import { loadProject, paths, readState, type Project } from "./project.ts";
import { Draft } from "./writer.ts";
import { parsePaper } from "./revise.ts";
import { renderRefs, CITE_RE } from "./refs.ts";
import { sectionKind, type SectionKind } from "./learn.ts";
import { slug } from "./tables.ts";

export interface Sentence {
  /** "S1", "S2" … in reading order. */
  id: string;
  sectionId: string;
  section: string;
  kind: SectionKind;
  paragraph: number;
  text: string;
  /** For project drafts: the sentence as stored, with {{references}}. */
  raw: string;
}

export interface PaperSection {
  id: string;
  heading: string;
  kind: SectionKind;
  text: string;
}

export interface Paper {
  title: string;
  sections: PaperSection[];
  sentences: Sentence[];
  /** Present when the paper comes from a workspace project. */
  project?: Project;
}

export const splitSentences = (para: string) =>
  para
    .replace(/\s*\n\s*/g, " ")
    .split(/(?<!\b(?:e\.g|i\.e|vs|al|cf|Fig|Eq|approx|Dr|Prof)\.)(?<=[.!?])\s+(?=[A-Z0-9[{("“])/)
    .map((s) => s.trim())
    .filter(Boolean);

function assemble(title: string, parts: { id: string; heading: string; text: string }[], project?: Project): Paper {
  const sentences: Sentence[] = [];
  const sections = parts
    .filter((p) => p.text.trim())
    .map((p) => {
      const kind = p.id === "abstract" ? ("abstract" as const) : sectionKind(p.heading);
      p.text.split(/\n\s*\n/).forEach((para, i) => {
        for (const raw of splitSentences(para)) {
          const text = project ? renderRefs(raw, project.cells).text : raw;
          sentences.push({ id: `S${sentences.length + 1}`, sectionId: p.id, section: p.heading, kind, paragraph: i + 1, text, raw });
        }
      });
      return { id: p.id, heading: p.heading, kind, text: project ? renderRefs(p.text, project.cells).text : p.text };
    });
  return { title, sections, sentences, project };
}

export function paperFromProject(dir: string): Paper {
  const p = loadProject(dir);
  const draft = readState(paths(dir).draft, Draft);
  if (!draft) throw new Error("This paper has no draft yet. Write it first.");
  return assemble(draft.title, [{ id: "abstract", heading: "Abstract", text: draft.abstract }, ...draft.sections], p);
}

export function paperFromText(text: string, title?: string): Paper {
  const parsed = parsePaper(text);
  const parts = [
    { id: "abstract", heading: "Abstract", text: parsed.abstract.join("\n\n") },
    ...parsed.sections.map((s) => ({ id: slug(s.heading) || "section", heading: s.heading, text: s.paragraphs.join("\n\n") })),
  ];
  const paper = assemble(title?.trim() || parsed.title || "Untitled paper", parts);
  if (!paper.sentences.length) throw new Error("No readable text found in this paper.");
  return paper;
}

/** The sentence list given to a model, grouped in pieces small enough for a local model's context. */
export function numberedChunks(paper: Paper, maxChars = 14_000): { text: string; ids: Set<string> }[] {
  const chunks: { text: string; ids: Set<string> }[] = [];
  let text = "";
  let ids = new Set<string>();
  let heading = "";
  for (const s of paper.sentences) {
    const line = `${s.section !== heading ? `\n## ${s.section}\n` : ""}[${s.id}] ${s.text.replace(CITE_RE, "[cite]")}\n`;
    if (text && text.length + line.length > maxChars) {
      chunks.push({ text, ids });
      text = `\n## ${s.section}\n[${s.id}] ${s.text.replace(CITE_RE, "[cite]")}\n`;
      ids = new Set([s.id]);
    } else {
      text += line;
      ids.add(s.id);
    }
    heading = s.section;
  }
  if (text) chunks.push({ text, ids });
  return chunks;
}

/** Sentence ids mean nothing to a reader: "[S18], [S19] and [S20]" becomes "Introduction ¶3". */
export function namePlaces(paper: Paper, text: string): string {
  const byId = new Map(paper.sentences.map((s) => [s.id, `${s.section} ¶${s.paragraph}`]));
  return text.replace(/\[?\bS\d+\b\]?(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)\[?\bS\d+\b\]?)*/g, (list) => {
    const places = [...new Set((list.match(/S\d+/g) ?? []).map((id) => byId.get(id)).filter((x): x is string => !!x))];
    return places.length ? places.join(" and ") : list;
  });
}

/** Comments often name the part of the paper they are about without quoting it. */
const SECTION_HINTS: [RegExp, SectionKind][] = [
  [/\b(?:method\w*|sampl\w+|recruit\w*|procedure|measures?|instrument)\b/i, "methods"],
  [/\bresults?\b/i, "results"],
  [/\b(?:discussion|interpretation|implications?|limitations?)\b/i, "discussion"],
  [/\babstract\b/i, "abstract"],
  [/\b(?:introduction|literature|related work)\b/i, "introduction"],
  [/\bconclusions?\b/i, "conclusion"],
];
const WEAK = new Set("about paper manuscript authors author study please should would could their there these those which where while because however section discussion results methods method introduction conclusion abstract report reported reports described describe explain claim claims".split(" "));
const stems = (s: string) =>
  new Set([
    ...(s.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !WEAK.has(w)).map((w) => w.slice(0, 6)),
    // Numbers point at a sentence more sharply than words do.
    ...(s.replace(CITE_RE, " ").match(/(?<![\w.])\d+(?:\.\d+)?(?![\w]|\.\d)/g) ?? []).filter((n) => n.length > 1),
  ]);

/** The sentences closest in wording to a statement (a claim, or a reviewer's comment). */
export function closestSentences(paper: Paper, statement: string, n = 2, minShared = 2): Sentence[] {
  const want = stems(statement);
  const all = paper.sentences.map((s) => ({ s, stems: stems(s.text) }));
  // A word in every other sentence says little about which one is meant.
  const uses = new Map([...want].map((w) => [w, all.filter((x) => x.stems.has(w)).length]));
  const rarity = new Map([...want].map((w) => [w, Math.log(1 + all.length / (1 + uses.get(w)!))]));
  const hinted = new Set(SECTION_HINTS.filter(([re]) => re.test(statement)).map(([, kind]) => kind));
  return all
    .map((x) => {
      const shared = [...x.stems].filter((w) => want.has(w));
      const hint = hinted.has(x.s.kind);
      const score = (shared.reduce((sum, w) => sum + rarity.get(w)!, 0) * (hint ? 1.6 : 1)) / Math.sqrt(x.stems.size + 4);
      // One word is enough when hardly any other sentence has it ("latency", "Swahili").
      const telling = minShared <= 2 && shared.some((w) => w.length >= 5 && uses.get(w)! <= 2);
      return { s: x.s, score, enough: shared.length >= minShared || (hint && shared.length >= 1) || telling };
    })
    .filter((x) => x.enough)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.s);
}

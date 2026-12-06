// Ways to write a diagram by hand: JSON or YAML (the spec itself), a small text form, or basic Mermaid.
// Everything ends up as a DiagramSpec; icons are matched by keyword from the labels when the writer gives none.

import YAML from "yaml";
import { z } from "zod";
import { BADGES, COLOR_ROLES, DIAGRAM_SHAPES, DIAGRAM_THEMES, DiagramSpec, type DiagramSpecInput } from "./diagram.ts";
import { matchIcon } from "./diagram-icons.ts";

export interface ParsedDiagrams {
  specs: DiagramSpec[];
  /** Plain-language problems: lines that could not be read, specs that did not validate. */
  problems: string[];
}

/** Text form, for the help text and the docs. */
export const TEXT_FORM_HELP = `Text form (one item per line; # starts a comment):
  title: Hybrid retrieval pipeline            what the figure shows (the caption's first sentence)
  theme: illustrated                          classic, clean, illustrated, 3d or sketch
  direction: LR                               auto (default), LR or TB
  stage prep: Data preparation [blue]         a labelled panel; colour optional
  corpus: Paper corpus | PDF to plain text | shape=pages icon=corpus stage=prep claim=m1
  chunk: Chunk and embed | 512-token chunks | stage=prep badges=frozen claim=m2
  corpus -> chunk : split into pieces         a solid arrow, label after the colon
  chunk -.-> index : optional                 a dashed arrow
  index ~> chunk : re-index                   a feedback arrow (returns to an earlier step)
Options after the second bar: shape, icon, stage, badges (comma list), color, image, claim (comma list).
Add claim=m1 to an arrow line too, as the last word: corpus -> chunk : split [claim=m2]`;

const slug = (s: string, fallback: string) => {
  const t = s
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!t) return fallback;
  return /^[A-Za-z]/.test(t) ? t : `n${t}`;
};

const idFromName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\.[a-z]+$/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "diagram";

/** Fills in `icon` from each label when the writer gave none (a keyword match against the bundled vocabulary). */
export function autoIcons(spec: DiagramSpecInput): DiagramSpecInput {
  return {
    ...spec,
    nodes: spec.nodes.map((n) => {
      if (n.icon || n.shape === "thumbnail" || n.shape === "box" || n.shape === "circle") return n;
      const m = matchIcon(`${n.label} ${n.sub ?? ""}`) ?? matchIcon(n.label);
      return m ? { ...n, icon: m.id } : n;
    }),
  };
}

function finish(raw: DiagramSpecInput, problems: string[], label: string): DiagramSpec | undefined {
  const parsed = DiagramSpec.safeParse(autoIcons(raw));
  if (parsed.success) return parsed.data;
  problems.push(`${label}: ${z.prettifyError(parsed.error).replace(/\n/g, " ")}`);
  return undefined;
}

// ---------- the small text form ----------

const ARROWS: [string, "solid" | "dashed" | "feedback"][] = [
  ["-.->", "dashed"],
  ["~>", "feedback"],
  ["->", "solid"],
];

function pairs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([a-zA-Z]+)=("[^"]*"|[^\s]+)/g)) out[m[1]!.toLowerCase()] = m[2]!.replace(/^"|"$/g, "");
  return out;
}
const list = (s: string | undefined) => (s ? s.split(",").map((x) => x.trim()).filter(Boolean) : []);

export function parseDiagramText(text: string, id: string): ParsedDiagrams {
  const problems: string[] = [];
  const raw: DiagramSpecInput = { id, nodes: [], edges: [], stages: [] };
  const lines = text.replace(/\r/g, "").split("\n");
  lines.forEach((full, i) => {
    const at = `line ${i + 1}`;
    const line = full.replace(/(^|\s)#.*$/, "").trim();
    if (!line) return;
    // arrows first: "a -> b : label [claim=m1]"
    const arrow = ARROWS.find(([a]) => new RegExp(`^[A-Za-z][\\w-]*\\s*${a.replace(/[.>~-]/g, "\\$&")}\\s*[A-Za-z]`).test(line));
    if (arrow) {
      const [sym, style] = arrow;
      const [head, ...rest] = line.split(":");
      const [from, to] = head!.split(sym).map((x) => x.trim());
      let label = rest.join(":").trim();
      const claim = /\[claim=([^\]]*)\]\s*$/.exec(label) ?? /\[claim=([^\]]*)\]\s*$/.exec(head!);
      label = label.replace(/\[claim=[^\]]*\]\s*$/, "").trim();
      const cleanTo = to?.replace(/\[claim=[^\]]*\]\s*$/, "").trim();
      if (!from || !cleanTo) return void problems.push(`${at}: could not read the arrow "${line}"`);
      raw.edges!.push({ from, to: cleanTo, ...(label ? { label } : {}), style, claimIds: list(claim?.[1]) });
      return;
    }
    const stage = /^stage\s+([A-Za-z][\w-]*)\s*:\s*(.+?)\s*(?:\[(\w+)\])?\s*$/.exec(line);
    if (stage) {
      const color = stage[3];
      if (color && !(COLOR_ROLES as readonly string[]).includes(color)) problems.push(`${at}: "${color}" is not a colour (${COLOR_ROLES.join(", ")})`);
      raw.stages!.push({ id: stage[1]!, title: stage[2]!, ...(color && (COLOR_ROLES as readonly string[]).includes(color) ? { color: color as (typeof COLOR_ROLES)[number] } : {}) });
      return;
    }
    const colon = line.indexOf(":");
    if (colon < 0) return void problems.push(`${at}: could not read "${line}" (expected "id: Label", "a -> b" or "stage id: Title")`);
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    const lower = key.toLowerCase();
    if (lower === "title" || lower === "note" || lower === "width" || lower === "theme" || lower === "direction" || lower === "wrap" || lower === "profile") {
      if (lower === "theme" && !(DIAGRAM_THEMES as readonly string[]).includes(value)) return void problems.push(`${at}: theme must be one of ${DIAGRAM_THEMES.join(", ")}`);
      if (lower === "direction" && !["auto", "LR", "TB"].includes(value)) return void problems.push(`${at}: direction must be auto, LR or TB`);
      const v: unknown = lower === "wrap" && /^\d+$/.test(value) ? Number(value) : lower === "width" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;
      (raw as Record<string, unknown>)[lower] = v;
      return;
    }
    // a node: "id: Label | sub | options"
    if (!/^[A-Za-z][\w-]*$/.test(key)) return void problems.push(`${at}: "${key}" is not a valid id (letters, digits, - and _; start with a letter)`);
    const [label, sub, opts] = value.split("|").map((x) => x.trim());
    const o = pairs([sub?.includes("=") && !opts ? sub : "", opts ?? ""].join(" "));
    const subText = sub && !(sub.includes("=") && !opts) ? sub : undefined;
    if (o.shape && !(DIAGRAM_SHAPES as readonly string[]).includes(o.shape)) problems.push(`${at}: shape "${o.shape}" is not one of ${DIAGRAM_SHAPES.join(", ")}`);
    const badges = list(o.badges ?? o.badge).filter((b) => (BADGES as readonly string[]).includes(b));
    raw.nodes!.push({
      id: key,
      label: label ?? key,
      ...(subText ? { sub: subText } : {}),
      ...(o.icon ? { icon: o.icon } : {}),
      ...(o.shape && (DIAGRAM_SHAPES as readonly string[]).includes(o.shape) ? { shape: o.shape as (typeof DIAGRAM_SHAPES)[number] } : {}),
      ...(o.stage ? { stage: o.stage } : {}),
      ...(o.color && (COLOR_ROLES as readonly string[]).includes(o.color) ? { color: o.color as (typeof COLOR_ROLES)[number] } : {}),
      ...(o.image ? { image: o.image } : {}),
      badges: badges as (typeof BADGES)[number][],
      claimIds: list(o.claim ?? o.claims),
    });
  });
  const spec = finish(raw, problems, `Diagram ${id}`);
  return { specs: spec ? [spec] : [], problems };
}

// ---------- basic Mermaid ----------

type NodeForm = { shape: (typeof DIAGRAM_SHAPES)[number]; open: string; close: string };
// Longest openers first so "([" is not read as "(".
const FORMS: NodeForm[] = [
  { shape: "circle", open: "((", close: "))" },
  { shape: "database", open: "[(", close: ")]" },
  { shape: "card", open: "([", close: "])" },
  { shape: "pages", open: "[[", close: "]]" },
  { shape: "circle", open: "{", close: "}" },
  { shape: "bubble", open: ">", close: "]" },
  { shape: "card", open: "(", close: ")" },
  { shape: "card", open: "[", close: "]" },
];

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/s, "$1").replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();

/** Reads `A[Label]`, `A(Label)`, `A[(Label)]`, `A((Label))`, `A{Label}`, `A>Label]`, `A[[Label]]`, or a bare id. */
function mermaidNode(token: string): { id: string; label?: string; shape?: (typeof DIAGRAM_SHAPES)[number] } | undefined {
  const t = token.trim();
  const m = /^([A-Za-z0-9_.-]+)\s*(.*)$/s.exec(t);
  if (!m) return undefined;
  const id = slug(m[1]!, "n");
  const rest = m[2]!.trim();
  if (!rest) return { id };
  for (const f of FORMS) if (rest.startsWith(f.open) && rest.endsWith(f.close) && rest.length >= f.open.length + f.close.length) return { id, label: unquote(rest.slice(f.open.length, rest.length - f.close.length)), shape: f.shape };
  return { id };
}

// Edge operators: -->, ---, -.->, ==>, with optional |label| or inline text (-- text -->, -. text .->, == text ==>).
const EDGE_RE = /\s*(?:(--|==|-\.)\s+([^->=.|][^|]*?)\s+(-->|==>|\.->|---)|(<?-->|<?==>|<?-\.->|---|===|-\.-))(?:\s*\|([^|]*)\|)?\s*/;

function splitStatement(line: string): { nodes: string[]; ops: { style: "solid" | "dashed"; label?: string }[] } | undefined {
  const nodes: string[] = [];
  const ops: { style: "solid" | "dashed"; label?: string }[] = [];
  let rest = line;
  let guard = 0;
  while (rest.length && guard++ < 200) {
    // find the next edge operator not inside brackets
    let depth = 0;
    let found: RegExpExecArray | undefined;
    let pos = -1;
    for (let i = 0; i < rest.length; i++) {
      const c = rest[i]!;
      if ("[({".includes(c)) depth++;
      else if ("])}".includes(c)) depth = Math.max(0, depth - 1);
      else if (depth === 0 && (c === "-" || c === "=" || c === "<")) {
        const m = EDGE_RE.exec(rest.slice(i));
        if (m && m.index === 0) {
          found = m;
          pos = i;
          break;
        }
      }
    }
    if (!found) {
      nodes.push(rest.trim());
      break;
    }
    nodes.push(rest.slice(0, pos).trim());
    const op = found[1] ?? found[4] ?? "";
    const closing = found[3] ?? "";
    const dashed = op.includes(".") || closing.includes(".") || /-\.-/.test(found[0]);
    ops.push({ style: dashed ? "dashed" : "solid", label: (found[2] ?? found[5])?.trim() || undefined });
    rest = rest.slice(pos + found[0].length);
  }
  return nodes.length >= 2 && ops.length === nodes.length - 1 ? { nodes, ops } : undefined;
}

export function parseMermaid(text: string, id: string): ParsedDiagrams {
  const problems: string[] = [];
  const raw: DiagramSpecInput = { id, nodes: [], edges: [], stages: [] };
  const known = new Map<string, DiagramSpecInput["nodes"][number]>();
  const stageStack: string[] = [];
  const stageIds = new Set<string>();
  const lines = text.replace(/\r/g, "").split(/\n|;/);
  const ensure = (token: string, at: string) => {
    const n = mermaidNode(token);
    if (!n) {
      problems.push(`${at}: could not read the node "${token}"`);
      return undefined;
    }
    let node = known.get(n.id);
    if (!node) {
      node = { id: n.id, label: n.label ?? n.id, shape: n.shape ?? "card", badges: [], claimIds: [] };
      known.set(n.id, node);
      raw.nodes.push(node);
    } else if (n.label) {
      node.label = n.label;
      if (n.shape) node.shape = n.shape;
    }
    const st = stageStack[stageStack.length - 1];
    if (st && !node.stage) node.stage = st;
    return node.id;
  };
  let header = false;
  lines.forEach((full, i) => {
    const at = `line ${i + 1}`;
    const line = full.replace(/%%.*$/, "").trim();
    if (!line) return;
    const head = /^(?:flowchart|graph)\s*(LR|RL|TB|TD|BT)?\s*$/i.exec(line);
    if (head && !header) {
      header = true;
      const d = (head[1] ?? "").toUpperCase();
      if (d === "LR" || d === "RL") raw.direction = "LR";
      else if (d) raw.direction = "TB";
      return;
    }
    if (/^(style|classDef|class|linkStyle|click|direction)\b/i.test(line)) return; // styling is the theme's job
    const sub = /^subgraph\s+(.+)$/i.exec(line);
    if (sub) {
      const m = /^([A-Za-z0-9_-]+)\s*\[(.*)\]\s*$/.exec(sub[1]!.trim());
      const sid = slug(m ? m[1]! : sub[1]!.trim(), `stage${stageIds.size + 1}`);
      const title = unquote(m ? m[2]! : sub[1]!.trim());
      if (!stageIds.has(sid)) {
        stageIds.add(sid);
        raw.stages!.push({ id: sid, title });
      }
      stageStack.push(sid);
      return;
    }
    if (/^end$/i.test(line)) {
      stageStack.pop();
      return;
    }
    // "A & B --> C & D": expand the groups
    const st = splitStatement(line);
    if (st) {
      const groups = st.nodes.map((g) => g.split("&").map((x) => x.trim()).filter(Boolean));
      const ids = groups.map((g) => g.map((tok) => ensure(tok, at)));
      st.ops.forEach((op, k) => {
        for (const a of ids[k]!) for (const b of ids[k + 1]!) if (a && b) raw.edges!.push({ from: a, to: b, ...(op.label ? { label: unquote(op.label) } : {}), style: op.style, claimIds: [] });
      });
      return;
    }
    const lone = ensure(line, at);
    if (!lone) return;
  });
  if (!raw.nodes.length) problems.push("No Mermaid nodes were found. Start with `flowchart LR` and write lines like `A[Label] --> B[Label]`.");
  const spec = raw.nodes.length ? finish(raw, problems, `Diagram ${id}`) : undefined;
  return { specs: spec ? [spec] : [], problems };
}

// ---------- JSON / YAML ----------

export function parseDiagramData(text: string, id: string): ParsedDiagrams {
  const problems: string[] = [];
  let data: unknown;
  try {
    data = YAML.parse(text);
  } catch (e) {
    return { specs: [], problems: [`Could not read the file as JSON or YAML: ${(e as Error).message.split("\n")[0]}`] };
  }
  const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { diagrams?: unknown }).diagrams) ? (data as { diagrams: unknown[] }).diagrams : [data];
  const specs: DiagramSpec[] = [];
  list.forEach((item, i) => {
    if (!item || typeof item !== "object") return void problems.push(`Entry ${i + 1} is not a diagram.`);
    const withId = { id, ...(item as object) } as DiagramSpecInput;
    const spec = finish(withId, problems, `Diagram ${withId.id ?? `#${i + 1}`}`);
    if (spec) specs.push(spec);
  });
  return { specs, problems };
}

/** Works out the format from the file name and the first line, and reads it. `name` is a file name or a diagram id. */
export function parseDiagramSource(text: string, name: string): ParsedDiagrams {
  const id = idFromName(name.split(/[\\/]/).pop() ?? name);
  const trimmed = text.replace(/^﻿/, "").trim();
  const ext = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === "mmd" || ext === "mermaid" || /^(?:%%[^\n]*\n\s*)*(?:flowchart|graph)\b/i.test(trimmed)) return parseMermaid(trimmed, id);
  if (ext === "json" || ext === "yaml" || ext === "yml" || /^[[{]/.test(trimmed) || /^(?:diagrams|nodes|id)\s*:/m.test(trimmed)) return parseDiagramData(trimmed, id);
  return parseDiagramText(trimmed, id);
}

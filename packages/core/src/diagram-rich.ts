// Rich labels: subscripts, superscripts, italic symbols and coloured words, drawn with SVG <tspan>.
//
// Markup (everything else is plain text):
//   X_v  X_{vision}   subscript: after a letter or digit, one or two characters, or braces
//   W^2  W^{-1}       superscript, the same way
//   *x*               italic (a symbol); the opening * follows a space or the start
//   {{word|blue}}     a coloured word (a colour role of the theme); {{word}} alone is bold
//   \_ \^ \* \{       a literal character
// A label that uses none of these is drawn exactly as before.

import type { FontFace } from "./diagram-font.ts";

export interface Run {
  t: string;
  sub?: boolean;
  sup?: boolean;
  it?: boolean;
  bold?: boolean;
  /** A colour role of the theme. */
  role?: string;
}

/** Size of sub- and superscripts relative to the line. */
export const SCRIPT_SCALE = 0.7;
// The colour roles of diagram.ts, repeated here so the two files do not import each other at load time.
const ROLES = new Set<string>(["blue", "green", "orange", "purple", "rose", "teal", "grey"]);
const alnum = (c: string | undefined) => !!c && /[A-Za-z0-9À-ɏͰ-Ͽ)}\]]/.test(c);

/** The index of the `}` that closes the `{` at `open`, or -1. */
function closing(s: string, open: number, a = "{", b = "}"): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === a) depth++;
    else if (s[i] === b && --depth === 0) return i;
  }
  return -1;
}

const merge = (runs: Run[]): Run[] => {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.t) continue;
    const last = out[out.length - 1];
    if (last && !!last.sub === !!r.sub && !!last.sup === !!r.sup && !!last.it === !!r.it && !!last.bold === !!r.bold && last.role === r.role) last.t += r.t;
    else out.push({ ...r });
  }
  return out;
};

/** The runs of a label. Never throws: markup that does not close is plain text. */
export function parseRich(s: string): Run[] {
  const runs: Run[] = [];
  const add = (t: string, extra: Partial<Run> = {}) => runs.push({ t, ...extra });
  const wrap = (inner: string, extra: Partial<Run>) => {
    for (const r of parseRich(inner)) runs.push({ ...r, ...Object.fromEntries(Object.entries(extra).filter(([k, v]) => v && !(r as unknown as Record<string, unknown>)[k])) });
  };
  let plain = "";
  const flush = () => {
    if (plain) add(plain);
    plain = "";
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\" && i + 1 < s.length && /[_^*{}\\]/.test(s[i + 1]!)) {
      plain += s[++i];
      continue;
    }
    if (c === "{" && s[i + 1] === "{") {
      const end = s.indexOf("}}", i + 2);
      if (end > 0) {
        flush();
        const inner = s.slice(i + 2, end);
        const bar = inner.lastIndexOf("|");
        const role = bar >= 0 ? inner.slice(bar + 1).trim() : undefined;
        const text = bar >= 0 ? inner.slice(0, bar) : inner;
        wrap(text, role && ROLES.has(role) ? { role } : { bold: true });
        i = end + 1;
        continue;
      }
    }
    if (c === "*" && (i === 0 || /[\s(\[,;:]/.test(s[i - 1]!)) && s[i + 1] && !/[\s*]/.test(s[i + 1]!)) {
      let end = -1;
      for (let j = i + 1; j < s.length; j++) {
        if (s[j] === "\\") j++;
        else if (s[j] === "*" && s[j - 1] !== " ") {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        flush();
        wrap(s.slice(i + 1, end), { it: true });
        i = end;
        continue;
      }
    }
    if ((c === "_" || c === "^") && i > 0 && alnum(s[i - 1])) {
      const key = c === "_" ? "sub" : "sup";
      if (s[i + 1] === "{") {
        const end = closing(s, i + 1);
        if (end > 0) {
          flush();
          wrap(s.slice(i + 2, end), { [key]: true });
          i = end;
          continue;
        }
      } else {
        const m = (c === "_" ? /^[A-Za-z0-9]{1,2}(?![A-Za-z0-9])/ : /^[+-]?[A-Za-z0-9]{1,2}(?![A-Za-z0-9])/).exec(s.slice(i + 1));
        if (m) {
          flush();
          add(m[0], { [key]: true });
          i += m[0].length;
          continue;
        }
      }
    }
    plain += c;
  }
  flush();
  return merge(runs);
}

/** True when the label has anything to draw other than plain text. */
export const isRich = (runs: Run[]): boolean => runs.some((r) => r.sub || r.sup || r.it || r.bold || r.role);

/** The text without markup, with scripts written as `_x` and `^x`; for alt text and captions. */
export function richText(s: string): string {
  return parseRich(s)
    .map((r) => (r.sub ? (r.t.length > 1 ? `_{${r.t}}` : `_${r.t}`) : r.sup ? (r.t.length > 1 ? `^{${r.t}}` : `^${r.t}`) : r.t))
    .join("");
}

/** Width of a label in the font, sub- and superscripts at 70 %. */
export function richWidth(s: string, face: FontFace, size: number, bold?: FontFace): number {
  return parseRich(s).reduce((w, r) => w + (r.bold && bold ? bold : face).width(r.t, size * (r.sub || r.sup ? SCRIPT_SCALE : 1)), 0);
}

/** Words for line breaking: markup that spans spaces ({{a b|blue}}, _{a b}, *a b*) stays in one piece. */
export function richWords(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\" && i + 1 < s.length) {
      cur += c + s[++i];
      continue;
    }
    let end = -1;
    if (c === "{" && s[i + 1] === "{") end = s.indexOf("}}", i + 2) + 1;
    else if ((c === "_" || c === "^") && s[i + 1] === "{" && i > 0 && alnum(s[i - 1])) end = closing(s, i + 1);
    else if (c === "*" && (i === 0 || /[\s(\[,;:]/.test(s[i - 1]!)) && s[i + 1] && !/[\s*]/.test(s[i + 1]!)) {
      const e = s.indexOf("*", i + 2);
      if (e > 0 && s[e - 1] !== " ") end = e;
    }
    if (end > i) {
      cur += s.slice(i, end + 1);
      i = end;
      continue;
    }
    if (/\s/.test(c)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  // "n = 5" stays on one line: a line does not break around an equals sign
  const joined: string[] = [];
  for (const w of out) {
    const last = joined[joined.length - 1];
    if (last !== undefined && (w === "=" || last === "=" || last.endsWith(" =") )) joined[joined.length - 1] = `${last} ${w}`;
    else joined.push(w);
  }
  return joined;
}

/** Greedy breaking by measured width, markup-aware. Hard line breaks (\n) are kept. */
export function richWrap(text: string, maxW: number, face: FontFace, size: number, maxLines: number, bold?: FontFace): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const w of richWords(para)) {
      const next = cur ? `${cur} ${w}` : w;
      if (!cur || richWidth(next, face, size, bold) <= maxW) cur = next;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur || !para) lines.push(cur);
  }
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    keep[maxLines - 1] = `${keep[maxLines - 1]} ${lines.slice(maxLines).join(" ")}`;
    return keep;
  }
  return lines;
}

/** Sub-labels may run past five words when they are symbols or values (`k = 5, T = 0.7 and p = 0.9`). */
export function isSymbolic(s: string): boolean {
  const words = s.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const marked = words.filter((w) => /[=_^\d∑×±≈<>≤≥∈→+*/]|\{\{/.test(w) || /^[A-Za-z]$/.test(w)).length;
  return marked >= words.length / 2;
}

export const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

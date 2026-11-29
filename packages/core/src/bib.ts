// Minimal BibTeX reader. Enough to know which keys exist and how to cite them.

export interface BibEntry {
  key: string;
  type: string;
  title: string;
  authors: string[];
  year: string;
  venue: string;
  doi?: string;
  url?: string;
  fields: Record<string, string>;
}

function readValue(src: string, i: number): { value: string; end: number } {
  while (/\s/.test(src[i] ?? "")) i++;
  const ch = src[i];
  if (ch === "{") {
    let depth = 0;
    let j = i;
    for (; j < src.length; j++) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    return { value: src.slice(i + 1, j), end: j + 1 };
  }
  if (ch === '"') {
    let j = i + 1;
    let depth = 0;
    for (; j < src.length; j++) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") depth--;
      else if (src[j] === '"' && depth === 0) break;
    }
    return { value: src.slice(i + 1, j), end: j + 1 };
  }
  let j = i;
  while (j < src.length && !/[,}\s]/.test(src[j]!)) j++;
  return { value: src.slice(i, j), end: j };
}

export interface BibSpan {
  key: string;
  /** Position of "@" and of the character after the closing brace. */
  start: number;
  end: number;
  /** Where each field's value (with its braces or quotes) sits. */
  fields: { name: string; start: number; end: number }[];
}

/** Where entries and their field values are in the text, so single fields can be edited in place. */
export function bibSpans(text: string): BibSpan[] {
  const spans: BibSpan[] = [];
  const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (/^(?:comment|string|preamble)$/i.test(m[1]!)) continue;
    const fields: BibSpan["fields"] = [];
    let i = re.lastIndex;
    while (i < text.length) {
      while (/[\s,]/.test(text[i] ?? "")) i++;
      if (text[i] === "}" || i >= text.length) break;
      const name = /^([A-Za-z][\w-]*)\s*=\s*/.exec(text.slice(i));
      if (!name) break;
      i += name[0].length;
      const { end } = readValue(text, i);
      fields.push({ name: name[1]!.toLowerCase(), start: i, end });
      i = end;
    }
    while (i < text.length && text[i] !== "}") i++;
    spans.push({ key: m[2]!, start: m.index, end: Math.min(text.length, i + 1), fields });
    re.lastIndex = i;
  }
  return spans;
}

const clean = (s: string) => s.replace(/[{}]/g, "").replace(/\\["'`^~=.]/g, "").replace(/\s+/g, " ").trim();

export function parseBib(text: string): BibEntry[] {
  const entries: BibEntry[] = [];
  const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const type = m[1]!.toLowerCase();
    if (type === "comment" || type === "string" || type === "preamble") continue;
    const key = m[2]!;
    const fields: Record<string, string> = {};
    let i = re.lastIndex;
    while (i < text.length) {
      while (/[\s,]/.test(text[i] ?? "")) i++;
      if (text[i] === "}" || i >= text.length) break;
      const nameMatch = /^([A-Za-z][\w-]*)\s*=/.exec(text.slice(i));
      if (!nameMatch) break;
      i += nameMatch[0].length;
      const { value, end } = readValue(text, i);
      fields[nameMatch[1]!.toLowerCase()] = clean(value);
      i = end;
    }
    re.lastIndex = i;
    entries.push({
      key,
      type,
      title: fields.title ?? "",
      authors: (fields.author ?? "").split(/\s+and\s+/).map((a) => a.trim()).filter(Boolean),
      year: fields.year ?? "",
      venue: fields.journal ?? fields.booktitle ?? fields.publisher ?? "",
      doi: fields.doi,
      url: fields.url,
      fields,
    });
  }
  return entries;
}

export function lastName(author: string): string {
  if (author.includes(",")) return author.split(",")[0]!.trim();
  const parts = author.trim().split(/\s+/);
  // Vancouver style puts initials last: "Mander BA", "Walker M.P."
  if (parts.length > 1 && /^(?:[A-Z]{1,3}|(?:[A-Z]\.){1,3})$/.test(parts[parts.length - 1]!)) return parts[0]!;
  return parts[parts.length - 1] ?? author;
}

/** "Smith, 2020", "Smith & Lee, 2020", "Smith et al., 2020" */
export function shortCite(e: BibEntry): string {
  const names = e.authors.map(lastName);
  const who = names.length === 0 ? e.key : names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} & ${names[1]}` : `${names[0]} et al.`;
  return e.year ? `${who}, ${e.year}` : `${who}`;
}

export function fullReference(e: BibEntry): string {
  const authors = e.authors.length > 6 ? `${e.authors.slice(0, 6).join(", ")}, et al.` : e.authors.join(", ");
  const sentence = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
  const bits = [authors, e.year ? `(${e.year})` : "", e.title ? sentence(e.title) : "", e.venue ? sentence(e.venue) : "", e.doi ? `https://doi.org/${e.doi}` : e.url ?? ""];
  return bits.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

// Turning a stored file into paragraphs. PDFs, Markdown, text and LaTeX go through the paper reader
// (`openDocument`), so the library holds exactly the passages the reading tools would see. HTML and XML
// (publisher or PubMed Central full text) are flattened to headings and paragraphs first.

import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { documentFrom, openDocument, type ReadableDocument } from "../reader.ts";

export type FileKind = "pdf" | "xml" | "html" | "txt";

export function kindOf(name: string): FileKind | null {
  switch (extname(name).toLowerCase()) {
    case ".pdf":
      return "pdf";
    case ".xml":
    case ".nxml":
      return "xml";
    case ".html":
    case ".htm":
      return "html";
    case ".txt":
    case ".md":
    case ".tex":
      return "txt";
    default:
      return null;
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
const decode = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (m, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : NaN;
    if (Number.isFinite(code)) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    return ENTITIES[String(name).toLowerCase()] ?? m;
  });

/** HTML, or JATS XML, as Markdown-like text: headings as "#" lines, paragraphs separated by blank lines. */
export function markupToText(markup: string): string {
  let s = markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|nav|footer|ref-list|back|table-wrap|fig|aside)\b[\s\S]*?<\/\1>/gi, "")
    // JATS: the title of the article or of a section
    .replace(/<(article-title|title)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => `\n\n## ${inner.replace(/<[^>]+>/g, "")}\n\n`)
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, _n, inner: string) => `\n\n## ${inner.replace(/<[^>]+>/g, "")}\n\n`)
    .replace(/<\/(?:p|div|li|tr|blockquote|abstract)>|<br\s*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, "");
  s = decode(s)
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

/** Reads a stored file into passages. Throws when it holds no readable text (a scanned PDF, an empty page). */
export async function parseFile(file: string, name: string, kind: FileKind): Promise<ReadableDocument> {
  if (kind === "html" || kind === "xml") return documentFrom(name, [markupToText(readFileSync(file, "utf8"))], false);
  return openDocument(file, name);
}

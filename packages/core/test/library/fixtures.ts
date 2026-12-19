// Shared by the library tests: a temporary workspace and small hand-made files. No network, nothing real.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const tempDir = (name = "lib") => mkdtempSync(join(tmpdir(), `urt-${name}-`));

/** A small but valid PDF with one text line per entry, page by page. */
export function pdf(pages: string[][]): Buffer {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const kids: string[] = [];
  for (const lines of pages) {
    const stream = `BT /F1 10 Tf 40 780 Td ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj 0 -14 Td`).join(" ")} ET`;
    const content = objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const page = objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`);
    kids.push(`${page} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** A two-page paper about spaced practice. */
export const SPACED_PAGES = [
  ["Introduction", "Spaced practice is thought to improve how much students remember over time."],
  ["Results", "Recall was higher after spaced practice than after massed practice in our sample."],
];

export function writePdf(dir: string, name: string, pages = SPACED_PAGES): string {
  const file = join(dir, name);
  writeFileSync(file, pdf(pages));
  return file;
}

export function writeText(dir: string, name: string, text: string): string {
  const file = join(dir, name);
  writeFileSync(file, text, "utf8");
  return file;
}

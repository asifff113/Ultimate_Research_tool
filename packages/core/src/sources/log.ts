import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const SEARCH_LOG_FILE = "search-log.jsonl";

export const SearchRun = z.object({
  source: z.string(),
  label: z.string().optional(),
  query: z.string(),
  count: z.number().int().nonnegative(),
  error: z.string().optional(),
});
export type SearchRun = z.infer<typeof SearchRun>;

export const SearchLogEntry = z.object({
  time: z.string(),
  source: z.string(),
  query: z.string(),
  filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  resultCount: z.number().int().nonnegative(),
  afterMerge: z.number().int().nonnegative(),
  runs: z.array(SearchRun).optional(),
});
export type SearchLogEntry = z.infer<typeof SearchLogEntry>;

export const searchLogPath = (folder: string) => join(folder, SEARCH_LOG_FILE);

export function appendSearchLog(folder: string, entry: SearchLogEntry): void {
  mkdirSync(folder, { recursive: true });
  appendFileSync(searchLogPath(folder), JSON.stringify(entry) + "\n", "utf8");
}

export function readSearchLog(folder: string): SearchLogEntry[] {
  const file = searchLogPath(folder);
  if (!existsSync(file)) return [];
  const entries: SearchLogEntry[] = [];
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = SearchLogEntry.safeParse(JSON.parse(line));
      if (parsed.success) entries.push(parsed.data);
    } catch {
      /* ignore malformed trailing lines */
    }
  }
  return entries;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();

const formatFilters = (filters: Record<string, string | number | boolean>) => {
  const parts = Object.entries(filters)
    .filter(([, v]) => v !== "" && v !== undefined)
    .map(([k, v]) => `${k}=${String(v)}`);
  return parts.length ? parts.join(", ") : "none";
};

const formatDate = (iso: string) => (iso.length >= 16 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso);

/** Renders recorded literature searches as a PRISMA-S style Markdown table for a Methods section. */
export function renderSearchLog(input: string | SearchLogEntry[]): string {
  const entries = typeof input === "string" ? readSearchLog(input) : input;
  if (!entries.length) return "No searches recorded yet.";

  const lines = [
    "| Date | Source | Exact Query | Filters | Results | After Merge |",
    "| --- | --- | --- | --- | --- | --- |",
  ];

  for (const entry of entries) {
    const date = cell(formatDate(entry.time));
    const filters = cell(formatFilters(entry.filters));
    if (entry.runs?.length) {
      for (const [idx, run] of entry.runs.entries()) {
        const count = run.error ? `0 (error: ${cell(run.error)})` : String(run.count);
        const merged = idx === 0 ? String(entry.afterMerge) : "—";
        const query = `\`${cell(run.query).replace(/`/g, "'")}\``;
        lines.push(`| ${date} | ${cell(run.source)} | ${query} | ${filters} | ${count} | ${merged} |`);
      }
    } else {
      const query = `\`${cell(entry.query).replace(/`/g, "'")}\``;
      lines.push(`| ${date} | ${cell(entry.source)} | ${query} | ${filters} | ${entry.resultCount} | ${entry.afterMerge} |`);
    }
  }

  return lines.join("\n");
}

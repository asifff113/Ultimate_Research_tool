// `urt init`: a new paper project with guidance files.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { paths } from "./project.ts";

export interface InitOptions {
  title?: string;
  field?: string;
  paperType?: string;
  provider?: string;
  model?: string;
  /** Publisher or venue; selects its AI-use statement (urt venues). */
  venue?: string;
}

const NOTES = `# Notes

Write in plain bullet points. The tool turns these into the paper; it will not invent anything that is not here or in your tables.

## Problem
- What problem does this work address, and why does it matter?
- What is already known? (Mention the papers by their refs.bib key, e.g. @smith2020.)
- What is missing?

## What we did
- Data / participants / materials:
- Method or procedure:
- How results were measured:

## What we found
- Main results (the numbers go in results/*.csv; describe them here in words):

## What we think it means
- Interpretation:
- How it compares with prior work:

## Limitations
-

## Contributions
-
`;

const RESULTS_README = `Put one CSV file per results table here.

- First row: column headers (e.g. Method, Accuracy (%), F1)
- First column: row labels (e.g. Ours, Baseline)
- File name = table name (main.csv becomes the "main" table)

Every cell gets a reference such as {{main.ours.accuracy}}. The writer uses these
references instead of typing numbers, so the paper always matches your data.
Add a caption per table in urt.yaml under "tables".
`;

const SAMPLES_README = `Optional: put 2–5 pieces of your own writing here (.md, .txt or .tex),
ideally sections you wrote yourself rather than co-authored text.
The writer uses them as examples of your voice.
`;

export function initProject(dir: string, opts: InitOptions = {}): string[] {
  const p = paths(dir);
  if (existsSync(p.config)) throw new Error(`${p.config} already exists.`);
  mkdirSync(p.results, { recursive: true });
  mkdirSync(p.samples, { recursive: true });
  const config = {
    title: opts.title ?? "Working title of your paper",
    authors: ["Your Name"],
    field: opts.field ?? "general",
    paperType: opts.paperType ?? "research-article",
    spelling: "US",
    ...(opts.venue ? { venue: opts.venue } : {}),
    model: { provider: opts.provider ?? "ollama", name: opts.model ?? "llama3.1:8b" },
    tables: {},
  };
  const header = `# Ultimate Research Tool project
# field: general | cs-engineering | life-sciences | social-sciences | physical-sciences
# paperType: research-article | conference-paper | short-paper
# venue: elsevier | ieee | … ("urt venues") sets the wording and place of the AI-use statement
# model.provider: ollama | anthropic | openai | gemini | openrouter | openai-compatible
#   API keys come from environment variables (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY).
`;
  const files: [string, string][] = [
    [p.config, header + YAML.stringify(config)],
    [p.notes, NOTES],
    [join(p.results, "README.txt"), RESULTS_README],
    [p.bib, "% Your references in BibTeX format. Export from Zotero, Mendeley, or Google Scholar.\n"],
    [join(p.samples, "README.txt"), SAMPLES_README],
  ];
  for (const [f, body] of files) if (!existsSync(f)) writeFileSync(f, body, "utf8");
  return files.map(([f]) => f);
}

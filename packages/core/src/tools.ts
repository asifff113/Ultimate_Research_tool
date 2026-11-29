// The app is a toolbox. Each tool is one entry here; the web page shows them as cards on the home
// screen and opens the tool's own screen (route #/<id>) with one click. To add a tool: add an entry,
// add its screen to the web page, and (if it needs a server) its routes under /api/<id>/.

export type ToolStatus = "ready" | "beta" | "planned";

export interface ToolInfo {
  id: string;
  name: string;
  tagline: string;
  description: string;
  status: ToolStatus;
  /** A short emoji-free glyph for the card. */
  glyph: string;
  /** Shared services the tool uses: "models" (any AI provider) and/or "learning" (learned packs). */
  uses: ("models" | "learning")[];
}

export const TOOLS: ToolInfo[] = [
  {
    id: "writing",
    name: "Writing",
    tagline: "Your research in, a finished paper out",
    description: "Write a paper from your notes, results and references, or improve a draft you already have. Numbers and citations stay tied to your data.",
    status: "ready",
    glyph: "W",
    uses: ["models", "learning"],
  },
  { id: "literature", name: "Literature search", tagline: "Find and map related work", description: "Search OpenAlex and arXiv, group results by theme, build a reading list, and add references to a paper.", status: "ready", glyph: "L", uses: ["models"] },
  { id: "reader", name: "Paper reader", tagline: "Read PDFs with grounded summaries", description: "Summaries and answers that quote the paper they come from.", status: "planned", glyph: "R", uses: ["models"] },
  { id: "reviewer", name: "Reviewer simulation", tagline: "See the objections before reviewers do", description: "Likely reviewer objections tied to the exact sentences that trigger them.", status: "ready", glyph: "V", uses: ["models"] },
  { id: "rebuttal", name: "Response to reviewers", tagline: "Answer every comment, track every change", description: "Split reviews into points, map each to a change, and draft the response letter.", status: "ready", glyph: "B", uses: ["models"] },
];

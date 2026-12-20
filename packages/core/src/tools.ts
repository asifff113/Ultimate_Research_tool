// The app is a toolbox. Each tool is one entry here, and this list is the one place a new tool is announced:
// the web page shows the entries as cards on the home screen, and `urt tools` lists them. A tool that is
// built adds its own files, named by its id: packages/cli/web/tools/<id>.js (its screen), packages/cli/src/routes/<id>.ts
// (its /api/<id>/ routes) and packages/cli/src/commands/<id>.ts (its command). The registries find them by
// that name. Writing is the exception: its screens and routes belong to the page itself. See docs/tools/README.md.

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
  { id: "literature", name: "Literature search", tagline: "Find and map related work", description: "Search OpenAlex, arXiv, PubMed and Europe PMC (and Semantic Scholar with your own key), find related papers, build a reading list, and add works to your library or references to a paper.", status: "ready", glyph: "L", uses: ["models"] },
  { id: "reader", name: "Paper reader", tagline: "Read PDFs with grounded summaries", description: "Summaries and answers that quote the paper they come from.", status: "ready", glyph: "R", uses: ["models"] },
  { id: "reviewer", name: "Reviewer simulation", tagline: "See the objections before reviewers do", description: "Likely reviewer objections tied to the exact sentences that trigger them.", status: "ready", glyph: "V", uses: ["models"] },
  { id: "rebuttal", name: "Response to reviewers", tagline: "Answer every comment, track every change", description: "Split reviews into points, map each to a change, and draft the response letter.", status: "ready", glyph: "B", uses: ["models"] },
  { id: "library", name: "Library", tagline: "Your papers, files and notes in one place", description: "Keep PDFs, full text, tags, collections and notes. Import from a reference manager, fetch free full text where it is allowed, and export BibTeX, RIS or CSV.", status: "beta", glyph: "Lb", uses: [] },
  { id: "ask-library", name: "Ask your library", tagline: "Questions over all your papers, with sources", description: "Ask a question and get an answer where every sentence cites the paper, the quote and the page. It says so when your library does not answer.", status: "beta", glyph: "Q", uses: ["models"] },
  { id: "matrix", name: "Extraction matrix", tagline: "The same facts from every paper, in one table", description: "Choose the columns once. Each cell holds the value, its quote and page, and a tick you set when you have checked it. Cells read from tables and figures are flagged. Export to CSV.", status: "beta", glyph: "M", uses: ["models"] },
  { id: "evidence", name: "Evidence answer", tagline: "What the papers say about a question", description: "Ask a question, search, and see for each paper which way it points. A yes, no or mixed summary is weighted by study design and size, and retracted papers are flagged.", status: "beta", glyph: "E", uses: ["models"] },
  { id: "screening", name: "Screening", tagline: "Decide which papers belong in your review", description: "Set your criteria and screen records in the order a classifier learns from your decisions. You decide every record. It says you can stop only when a statistical test shows your target recall, and gives PRISMA counts, a second reviewer with agreement scores, and an optional model as second reviewer.", status: "beta", glyph: "S", uses: ["models"] },
  { id: "risk-of-bias", name: "Risk of bias", tagline: "How far to trust each study, judged by the published rules", description: "Answer the signalling questions of RoB 2 or ROBINS-I for each study, with a model suggesting answers and quotes. Code applies the published algorithm, and a judgement counts only when you have confirmed every answer. Supports two reviewers, kappa, traffic-light and summary charts.", status: "beta", glyph: "Rb", uses: ["models"] },
  { id: "citation-map", name: "Citation map", tagline: "See how papers cite each other", description: "Start from a few papers and map what they cite and what cites them, with a timeline and the papers often cited together that are not in your library yet.", status: "beta", glyph: "Cm", uses: [] },
  { id: "citation-check", name: "Citation check", tagline: "Does the cited paper support the sentence?", description: "See whether papers cite yours in support, in contrast or only in passing, and check that each citation in your draft supports the sentence it sits in.", status: "beta", glyph: "Cc", uses: ["models"] },
  { id: "gaps", name: "Gap finder", tagline: "What your matrix does not cover yet", description: "A grid of populations, methods, outcomes and years built from your matrix. Limits and future work stated by the authors are listed apart from gaps inferred from the grid, and papers that point different ways are shown with their quotes.", status: "beta", glyph: "G", uses: ["models"] },
  { id: "statistics", name: "Statistics", tagline: "Common tests and meta-analysis on your data", description: "Descriptive statistics and common tests on your CSV files, with the assumptions checked, and a meta-analysis with heterogeneity and a funnel plot. Results are saved where the writer can use them.", status: "beta", glyph: "St", uses: [] },
  { id: "bibliometrics", name: "Bibliometrics", tagline: "Maps of authors, keywords and citations", description: "Co-authorship, keyword and citations-by-year maps for a search or your library, with top tables and exports that VOSviewer and Gephi read.", status: "beta", glyph: "Bm", uses: [] },
  { id: "review-workflow", name: "Systematic review", tagline: "From search to a draft with PRISMA", description: "Chains search, screening, full-text screening, extraction, risk of bias and statistics to a PRISMA flow chart, the writer and the PRISMA checklist.", status: "planned", glyph: "Sr", uses: ["models"] },
];

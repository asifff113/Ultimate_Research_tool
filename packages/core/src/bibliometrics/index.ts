// Bibliometrics: co-authorship and keyword maps, top tables and citations by year, for the library or a search,
// from OpenAlex records. See docs/tools/bibliometrics.md.

export * from "./model.ts";
export { bibliometricsDir, clampCap as clampBibCap, DEFAULT_CAP as BIB_DEFAULT_CAP, MAX_CAP as BIB_MAX_CAP, deleteSearch, describeCoverage, keywordsOf, listSearches, loadPapers, readRecords, readSearch, runSearch, selectLibraryWorks, toBibRecord, type BibFetchOptions, type BibInput, type LoadOptions } from "./fetch.ts";
export * from "./analysis.ts";
export * from "./export.ts";
export * from "./run.ts";

// Statistics and meta-analysis: distributions, descriptives, common tests with their assumption checks, effect sizes,
// fixed and random-effects meta-analysis, forest and funnel plots, and results written where the writer can cite them.
// Everything is computed here, offline; nothing leaves the computer. See docs/tools/statistics.md.

export * from "./dist.ts";
export { describe as describeValues, quantile, toNumber, type Descriptives } from "./basic.ts";
export * from "./shapiro.ts";
export * from "./tests.ts";
export * from "./effect.ts";
export * from "./meta.ts";
export * from "./plot.ts";
export * from "./analysis.ts";
export * from "./save.ts";

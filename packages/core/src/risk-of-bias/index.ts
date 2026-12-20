// Risk of bias: the published algorithms of RoB 2 and ROBINS-I applied to answers a person confirms. A model may
// pre-fill answers with quotes; code decides the judgements. The question text is not part of the program (licence):
// see docs/tools/risk-of-bias.md.

import pkg from "../../package.json" with { type: "json" };

export * from "./model.ts";
export * from "./tools.ts";
export * from "./algorithm.ts";
export * from "./store.ts";
export * from "./answers.ts";
export * from "./questions.ts";
export * from "./prefill.ts";
export * from "./compare.ts";
export * from "./outputs.ts";
export * from "./view.ts";

/** The version of this program, for the methods sentence. */
export const robAppVersion = (): string => pkg.version;

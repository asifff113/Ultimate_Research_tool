// Field packs and paper types are data, so new fields can be added without touching the engine.

export interface SectionSpec {
  id: string;
  heading: string;
  purpose: string;
}

export interface PaperType {
  id: string;
  label: string;
  sections: SectionSpec[];
}

export interface FieldPack {
  id: string;
  label: string;
  conventions: string[];
  sectionGuidance: Record<string, string>;
  reporting: string[];
}

const S = {
  intro: { id: "introduction", heading: "Introduction", purpose: "Problem and why it matters, what is known, the gap, what this paper does, main findings in brief, contributions." },
  related: { id: "related_work", heading: "Related Work", purpose: "Prior work grouped by theme, and how this paper differs from each group. Only cite keys from the library." },
  methods: { id: "methods", heading: "Methods", purpose: "What was done, in enough detail to reproduce: data/materials, procedure, measures, analysis." },
  method: { id: "method", heading: "Method", purpose: "The proposed approach: setup, components, and design choices with their reasons." },
  experiments: { id: "experiments", heading: "Experimental Setup", purpose: "Datasets, baselines, metrics, implementation details, and evaluation protocol." },
  results: { id: "results", heading: "Results", purpose: "What was found, reported with the numbers from the tables, in order of importance. No interpretation beyond what the data shows." },
  discussion: { id: "discussion", heading: "Discussion", purpose: "What the results mean, how they relate to prior work, alternative explanations, limitations, and implications." },
  conclusion: { id: "conclusion", heading: "Conclusion", purpose: "The main finding and its significance in a few sentences, and concrete next steps." },
} satisfies Record<string, SectionSpec>;

export const PAPER_TYPES: PaperType[] = [
  { id: "research-article", label: "Research article (IMRaD)", sections: [S.intro, S.methods, S.results, S.discussion, S.conclusion] },
  { id: "conference-paper", label: "Conference paper", sections: [S.intro, S.related, S.method, S.experiments, S.results, S.discussion, S.conclusion] },
  { id: "short-paper", label: "Short paper", sections: [S.intro, S.methods, S.results, S.discussion] },
];

export const FIELD_PACKS: FieldPack[] = [
  {
    id: "general",
    label: "General",
    conventions: [
      "Use 'we' for decisions the authors made; passive voice is fine for routine procedures.",
      "Past tense for what was done and found; present tense for what is generally known and for what the paper shows.",
      "Match hedging to evidence: no hedge for direct measurements, one hedge for interpretations.",
    ],
    sectionGuidance: {},
    reporting: [],
  },
  {
    id: "cs-engineering",
    label: "Computer science & engineering",
    conventions: [
      "Active voice with 'we' is standard.",
      "Describe the method in present tense; report experiments in past or present tense consistently.",
      "Every performance claim names the metric, the dataset/split, and the baseline it is compared against.",
      "End the introduction with a short list of concrete contributions.",
    ],
    sectionGuidance: {
      experiments: "State datasets and splits, baselines, metrics, hyperparameters, hardware, and number of runs/seeds if known.",
      results: "Lead with the main comparison. Report deltas against the strongest baseline, not the weakest.",
    },
    reporting: ["datasets and splits", "baselines", "metrics", "hyperparameters", "compute", "random seeds / number of runs", "code availability"],
  },
  {
    id: "life-sciences",
    label: "Life sciences & biomedicine",
    conventions: [
      "Methods in past tense; passive voice is acceptable for procedures.",
      "Report sample sizes, statistical tests, effect sizes, and confidence intervals or p-values with every inferential claim.",
      "Use associational language ('was associated with') for observational designs; causal verbs only for randomized or experimental designs.",
      "Mention ethics approval and consent where human or animal subjects are involved.",
    ],
    sectionGuidance: {
      methods: "Cover study design, participants/samples, materials, procedures, outcomes, and statistical analysis.",
      results: "Report n per group, the test used, effect size, and CI or p-value for each comparison.",
    },
    reporting: ["study design", "sample size and how it was determined", "inclusion/exclusion criteria", "statistical tests", "ethics approval", "relevant guideline (CONSORT, STROBE, ARRIVE, PRISMA)"],
  },
  {
    id: "social-sciences",
    label: "Social sciences",
    conventions: [
      "State hypotheses or research questions explicitly before the results that address them.",
      "Report effect sizes alongside significance tests.",
      "Be explicit about the sample and the limits of generalisation.",
    ],
    sectionGuidance: {
      methods: "Cover participants and sampling, measures, procedure, and analysis plan (note preregistration if any).",
    },
    reporting: ["sampling and recruitment", "measures and their reliability", "analysis plan", "preregistration", "effect sizes"],
  },
  {
    id: "physical-sciences",
    label: "Physical sciences",
    conventions: [
      "Use SI units and report uncertainties with measured values.",
      "Describe instrumentation and calibration in Methods.",
      "Separate measured results from model or theory predictions.",
    ],
    sectionGuidance: {
      results: "Report values with uncertainties and units; compare against theory or prior measurements explicitly.",
    },
    reporting: ["instrumentation", "calibration", "uncertainty analysis", "units"],
  },
];

export function paperType(id: string): PaperType {
  return PAPER_TYPES.find((p) => p.id === id) ?? PAPER_TYPES[0]!;
}

export function fieldPack(id: string): FieldPack {
  return FIELD_PACKS.find((f) => f.id === id) ?? FIELD_PACKS[0]!;
}

---
id: systematic-review
label: Systematic review / meta-analysis
description: A reproducible review with a stated search strategy and inclusion criteria (PRISMA style).
claimFocus: "The review question, the search and selection methods, the number of studies at each stage, and the pooled findings with how certain they are."
checks:
  citeLiterature: true
  noOpinion: true
sections:
  - id: introduction
    heading: Introduction
    purpose: The question, why it matters, prior reviews, and the objective of this review.
    words: 500
    takes: [background, contribution]
  - id: methods
    heading: Methods
    purpose: Eligibility criteria, information sources and search strategy, selection process, data extraction, risk-of-bias assessment, and synthesis methods.
    words: 800
    takes: [method]
    excludes: [observation, interpretation]
  - id: results
    heading: Results
    purpose: Study selection, characteristics of included studies, risk of bias, and the synthesised findings with numbers.
    words: 900
    takes: [observation]
  - id: discussion
    heading: Discussion
    purpose: Summary of evidence, comparison with prior reviews, limitations of the evidence and of the review, implications.
    words: 800
    takes: [interpretation, limitation]
  - id: conclusion
    heading: Conclusion
    purpose: The answer to the review question and its implications for practice and research.
    words: 200
    takes: [contribution]
---
- Follow PRISMA reporting: every methodological choice is stated so another team could repeat the review.
- Report counts at each selection stage and pooled estimates with confidence intervals when available.
- Strength of conclusions must match the quality and consistency of the evidence.
- Neutral, transparent tone; no advocacy.

---
id: conference-paper
label: Conference paper (CS / engineering)
description: A page-limited conference paper with an explicit contributions list and an experimental section.
claimFocus: "A clear list of contributions, the method's design choices and their reasons, and each comparison against a named baseline."
checks:
  contributionsStatement: true
sections:
  - id: introduction
    heading: Introduction
    purpose: The problem, why existing approaches fall short, what this paper does, the main result, and a short list of contributions.
    words: 700
    takes: [background, contribution]
  - id: related_work
    heading: Related Work
    purpose: Prior work grouped by theme, and how this paper differs from each group.
    words: 450
    takes: [background]
    excludes: [observation]
  - id: method
    heading: Method
    purpose: The approach — setup, components, and the reasons behind design choices.
    words: 600
    takes: [method]
    excludes: [observation, interpretation]
  - id: experiments
    heading: Experimental Setup
    purpose: Datasets, baselines, metrics, implementation details, and evaluation protocol.
    words: 350
    takes: [method]
    excludes: [observation, interpretation]
  - id: results
    heading: Results
    purpose: Main comparison first, then ablations and analyses, each tied to numbers.
    words: 600
    takes: [observation]
  - id: discussion
    heading: Discussion
    purpose: What the results mean, why the method works or fails, limitations.
    words: 400
    takes: [interpretation, limitation]
  - id: conclusion
    heading: Conclusion
    purpose: The contribution in two or three sentences and the future work the researcher names (none if the notes give none).
    words: 150
    takes: [contribution]
---
- Direct and confident; active voice with "we".
- Lead with the result. Reviewers skim: the first sentence of each paragraph should carry its point.
- Every performance claim names the metric, the dataset or split, and the baseline.
- Related work positions the paper; it is not a list of summaries.
- Space is tight: no throat-clearing, no restating the abstract.

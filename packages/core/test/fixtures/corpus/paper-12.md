---
title: "A Simulated Model of Sleep Hours and Exam Scores"
authors: ["Yusuf Abbasi", "Helen Strand"]
year: 2026
venue: "Fictional Journal of Test Studies"
doi: 10.0000/fictional.12
design: "simulation"
---

This paper is fictional, written for software tests.

## Abstract

We built a simple simulation of students' sleep hours and exam scores. The model generates synthetic students and runs them through one simulated academic year. The fitted slope suggests that each extra hour of sleep goes with a gain in exam score. The model is a teaching tool and is not evidence about real students.

## Introduction

Simulations are useful when real data are hard to collect or when researchers want to test how a model behaves under known conditions. Sleep and exam scores are a good case for a simple simulation, because the relationship can be specified in advance and then checked against the output. This paper describes one such model and reports what it produces. The aim is teaching and testing rather than inference.

## Methods

Each run created synthetic students with a sleep time and an exam score. Sleep hours were drawn from a normal distribution centred on seven hours, and exam scores were generated from a linear rule with random noise. The rule is written as

`score_i = a + b * hours_i + k * e_i`

where a is the intercept, b is the slope and e_i is random noise. The model was run 1,000 times, each with a fresh set of synthetic students. Random seeds were fixed for each run so that the results can be reproduced exactly. The noise term was drawn from a normal distribution with a fixed spread, and the same spread was used in every run. The code is written in plain TypeScript and needs no external libraries. Each replication stores the slope, the intercept and the residual spread, which are summarised in the results.

The outcome in every run was the exam score out of 100. We compared each run against a baseline of six hours of sleep, and we recorded the slope of the fitted line in each replication. The intervention in the model is each extra hour of sleep, and no other intervention is modelled.

## Results

We generated 10,000 synthetic students across the 1,000 replications. The average slope across runs was b = 0.42 points per hour (95% CI 0.39 to 0.45). The spread of slopes across runs was small, which reflects the simple structure of the model rather than any real-world variation.

The model reproduces the linear relationship it was built to produce, so the result is expected. Scores rose by about four points for every ten hours of extra sleep over the simulated year, but the scale of the scores is set by the rule and not by data. We checked the output against a hand calculation for ten runs, and the slopes matched to the third decimal place.

## Discussion

The simulation is a useful way to show how a linear model behaves when the true relationship is known. It is not a test of the real effect of sleep on exams. A real study would need measured sleep and measured scores, and it would need to deal with confounding, which the model does not include. For a teaching audience, the value of the model lies in showing how a fitted slope recovers a known rule, and in showing how wide the spread of slopes is when the rule is fixed.

Teachers and students should read the output as a demonstration of method. The model could be extended with nonlinear rules or with student groups, and those extensions would be useful for testing how well a real analysis recovers known effects.

## Limitations

The model contains only sleep and scores. It has no measurement error, no dropout and no differences between schools. The noise term is simple, and the results depend on the assumptions built into the generator. The model covers one simulated academic year only.

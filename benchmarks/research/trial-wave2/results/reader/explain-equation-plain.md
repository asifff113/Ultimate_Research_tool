# paper-12.md

**Explained (plain):** P6, Methods

## What the paper says

- The simulation was executed 1,000 times using new synthetic students each time.
  > "The model was run 1,000 times, each with a fresh set of synthetic students." — Methods [P6]
- To ensure the results could be reproduced exactly, fixed random seeds were used for every run.
  > "Random seeds were fixed for each run so that the results can be reproduced exactly." — Methods [P6]
- The noise component was pulled from a normal distribution with a constant spread across all runs.
  > "The noise term was drawn from a normal distribution with a fixed spread, and the same spread was used in every run." — Methods [P6]
- The software is written in TypeScript without using any external libraries.
  > "The code is written in plain TypeScript and needs no external libraries." — Methods [P6]
- Each replication records the slope, intercept, and residual spread for summary.
  > "Each replication stores the slope, the intercept and the residual spread, which are summarised in the results." — Methods [P6]

## Background (general explanation, not from the paper)

- A normal distribution is a probability distribution that is symmetric about the mean, often called a bell curve.
- A slope indicates how much the dependent variable changes for every unit change in the independent variable.
- Random seeds are starting values used by algorithms to generate a sequence of pseudo-random numbers, allowing for reproducible results.

## Symbols

- `score_i`: not defined in this paper
- `a`: not defined in this paper
- `b`: not defined in this paper
- `hours_i`: not defined in this paper
- `k`: not defined in this paper
- `e_i`: not defined in this paper

_2 sentence(s) from the model could not be traced to the paper and were left out._

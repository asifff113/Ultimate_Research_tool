// A small library of invented papers for the grounding and search tests. Every sentence is written for the
// tests; nothing comes from a real paper.

import { openLibrary, type Library } from "../../src/library/index.ts";
import { tempDir, writeText } from "../library/fixtures.ts";

export const SPACED = `# Spacing study notes

## Abstract

We compare spaced and massed practice for learning new vocabulary in a small classroom sample of 48 students.

## Methods

Each student learned forty words over two weeks. The spaced group practised on alternate days, and the massed group practised in a single evening session.

## Results

Recall after one week was 72% in the spaced group and 55% in the massed group. The difference was larger for rare words than for common words.

## Discussion

Spacing helped most when the interval between sessions matched the delay before the test, which suggests that timing matters more than total study time.
`;

export const SLEEP = `# Night sleep and memory

## Abstract

We ask whether a night of sleep protects newly learned word pairs from forgetting in healthy adults.

## Results

Participants who slept recalled 9 more word pairs than participants who stayed awake. Deep sleep duration correlated with recall of the pairs.

## Discussion

The sleep benefit was strongest for material that had been rehearsed only once before the retention interval.
`;

export const RETRIEVAL = `# Retrieval practice in lessons

## Abstract

Teachers asked pupils to answer short questions at the start of each lesson, and we measured end of term scores.

## Results

Pupils who answered questions at the start of lessons scored 12 points higher at the end of term than pupils who only re-read their notes.
`;

export interface Corpus {
  dir: string;
  lib: Library;
  spaced: number;
  sleep: number;
  retrieval: number;
  files: { spaced: number; sleep: number; retrieval: number };
}

/** Three works with one stored text each. `license` is recorded for the first two only. */
export async function corpus(): Promise<Corpus> {
  const dir = tempDir("grounding");
  const lib = openLibrary(dir);
  const spaced = lib.addWork({ title: "Spacing study notes", abstract: "We compare spaced and massed practice for learning new vocabulary in a small classroom sample of 48 students.", year: "2020", doi: "10.1000/spaced" }).id;
  const sleep = lib.addWork({ title: "Night sleep and memory", abstract: "We ask whether a night of sleep protects newly learned word pairs from forgetting in healthy adults.", year: "2021", doi: "10.1000/sleep" }).id;
  const retrieval = lib.addWork({ title: "Retrieval practice in lessons", abstract: "Teachers asked pupils to answer short questions at the start of each lesson.", year: "2022", doi: "10.1000/retrieval" }).id;
  const a = await lib.attachFile(spaced, writeText(dir, "spaced.md", SPACED), { source: "test", license: "CC-BY-4.0" });
  const b = await lib.attachFile(sleep, writeText(dir, "sleep.md", SLEEP), { source: "test", license: "CC-BY-4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/" });
  const c = await lib.attachFile(retrieval, writeText(dir, "retrieval.md", RETRIEVAL), { source: "test" });
  return { dir, lib, spaced, sleep, retrieval, files: { spaced: a.fileId, sleep: b.fileId, retrieval: c.fileId } };
}

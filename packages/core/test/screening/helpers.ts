// Hand-written records for the screening tests. Nothing here comes from a real paper.

import type { ScreenRecord } from "../../src/screening/index.ts";

const SLEEP = [
  "Sleep duration and memory consolidation in adults",
  "Napping improves recall of word lists after a night of sleep",
  "Slow wave sleep supports memory consolidation in students",
  "Sleep deprivation impairs working memory in adults",
  "Effects of bedtime on memory consolidation after learning",
  "Short sleep and poor recall in an adult sample",
];
const TAX = [
  "Corporate tax rates and foreign investment",
  "Income tax reform and household savings",
  "Property tax assessment in rural districts",
  "Value added tax and consumer prices",
  "Tax compliance among small firms",
  "Carbon tax design and industrial output",
];

/** n records: every third one is about sleep and memory (relevant), the rest about tax. */
export function topicRecords(n: number): { records: Omit<ScreenRecord, "id">[]; relevant: boolean[] } {
  const records: Omit<ScreenRecord, "id">[] = [];
  const relevant: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const isSleep = i % 3 === 0;
    const base = (isSleep ? SLEEP : TAX)[i % 6]!;
    records.push({
      title: `${base} (study ${i})`,
      abstract: isSleep ? `We measured memory and sleep in ${20 + i} adults and report recall scores after sleep. Cohort ${i}.` : `We analysed tax records of ${20 + i} firms and report revenue and compliance. Panel ${i}.`,
      authors: [],
      year: "2020",
      doi: "",
    });
    relevant.push(isSleep);
  }
  return { records, relevant };
}

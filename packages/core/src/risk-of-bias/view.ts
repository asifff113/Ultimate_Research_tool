// An assessment as the screen and the command show it: per domain, its questions with the answer, the suggestion
// and the official text (when a person supplied the file), and the judgements the algorithm gives.

import { domainQuestions, evaluateAssessment, type AssessmentEval } from "./algorithm.ts";
import { type Assessment, type StoredAnswer, type ToolDef } from "./model.ts";
import type { QuestionTexts } from "./questions.ts";
import { blankAnswer } from "./answers.ts";
import { variantOf } from "./tools.ts";

export interface QuestionView {
  id: string;
  key: string;
  answers: string[];
  /** The algorithm's path goes through this question now. */
  onPath: boolean;
  /** The official text, when the person has supplied the file. */
  text: string | null;
  answer: StoredAnswer;
}

export interface DomainView {
  id: string;
  name: string;
  variant: string;
  variants: { id: string; label: string }[];
  manual: boolean;
  status: string;
  /** What counts: your own judgement, else the algorithm's, from confirmed answers. */
  level: string | null;
  algorithm: string | null;
  override: { level: string; reason: string } | null;
  /** What the suggestions would give; a preview. */
  provisional: string | null;
  waiting: string[];
  note: string;
  questions: QuestionView[];
}

export interface AssessmentView {
  assessment: Assessment;
  domains: DomainView[];
  overall: AssessmentEval["overall"];
  /** How many questions on the algorithm's paths are confirmed, of those asked so far. */
  progress: { confirmed: number; total: number };
}

export function assessmentView(tool: ToolDef, a: Assessment, texts: QuestionTexts | null): AssessmentView {
  const ev = evaluateAssessment(tool, a);
  let confirmed = 0;
  let total = 0;
  const domains = ev.domains.map((d): DomainView => {
    const v = variantOf(tool, d.domain, a.variants);
    const questions = domainQuestions(tool, a, d.domain).map((q): QuestionView => {
      const answer = a.answers[q.key] ?? blankAnswer();
      if (q.onPath && !v.manual) {
        total++;
        if (answer.confirmed) confirmed++;
      }
      return { id: q.id, key: q.key, answers: q.answers, onPath: q.onPath, text: texts?.get(d.domain, v.id, q.id) ?? null, answer };
    });
    const dom = tool.domains.find((x) => x.id === d.domain)!;
    return {
      id: d.domain,
      name: d.name,
      variant: v.id,
      variants: dom.variants.map((x) => ({ id: x.id, label: x.label })),
      manual: !!v.manual,
      status: d.confirmed.status,
      level: d.level,
      algorithm: d.algorithm,
      override: d.override,
      provisional: d.provisional.status === "done" ? d.provisional.level! : null,
      waiting: d.waiting,
      note: a.domainNotes[d.domain] ?? "",
      questions,
    };
  });
  return { assessment: a, domains, overall: ev.overall, progress: { confirmed, total } };
}

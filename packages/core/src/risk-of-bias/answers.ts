// What a person does to an assessment: confirm an answer (the model's suggestion or their own), take a
// confirmation back, choose a variant, set a judgement themselves. All plain edits of an `Assessment`; callers
// run them inside `updateAssessment`. A pre-fill never touches a confirmed answer (see prefill.ts).

import { questionKey, type Assessment, type AnswerValue, type RobEvidence, type StoredAnswer, type ToolDef } from "./model.ts";
import { domainOf, variantOf } from "./tools.ts";

export const blankAnswer = (): StoredAnswer => ({ confirmed: null, suggestion: null, rejected: null, note: "" });

/** The stored answer for a key, made if it is not there. */
export function answerAt(a: Assessment, key: string): StoredAnswer {
  return (a.answers[key] ??= blankAnswer());
}

/** Splits "d2:assignment:2.3" and checks that the question exists in the tool, so a typo cannot store an answer nobody reads. */
export function checkKey(tool: ToolDef, key: string): { domain: string; variant: string; question: string; answers: AnswerValue[] } {
  const [domain, variant, ...rest] = key.split(":");
  const question = rest.join(":");
  const v = domainOf(tool, domain ?? "").variants.find((x) => x.id === variant);
  const q = v?.questions.find((x) => x.id === question);
  if (!v || !q) throw new Error(`"${key}" is not a question of ${tool.name}.`);
  return { domain: domain!, variant: v.id, question: q.id, answers: q.answers };
}

const emptyEvidence = (): RobEvidence => ({ quote: "", passage: "", section: "", page: 0, fileId: null, fileName: "", fromAbstract: false });

export interface ConfirmInput {
  /** The value to confirm. Left out: the model's suggestion is confirmed as it is. */
  value?: AnswerValue;
  /** Words you copied from the study as the support for your own value. */
  quote?: string;
}

export function confirmAnswer(tool: ToolDef, a: Assessment, key: string, input: ConfirmInput = {}, now: Date = new Date()): void {
  const info = checkKey(tool, key);
  const cur = answerAt(a, key);
  const value = input.value ?? cur.suggestion?.value;
  if (!value) throw new Error("There is no suggestion to confirm: choose an answer.");
  if (!info.answers.includes(value)) throw new Error(`"${value}" is not an allowed answer to question ${info.question}. Allowed: ${info.answers.join(", ")}.`);
  const same = cur.suggestion && cur.suggestion.value === value && input.quote === undefined;
  const evidence: RobEvidence = same ? { quote: cur.suggestion!.quote, passage: cur.suggestion!.passage, section: cur.suggestion!.section, page: cur.suggestion!.page, fileId: cur.suggestion!.fileId, fileName: cur.suggestion!.fileName, fromAbstract: cur.suggestion!.fromAbstract } : { ...emptyEvidence(), quote: (input.quote ?? "").trim() };
  cur.confirmed = { ...evidence, value, time: now.toISOString(), from: same ? "suggestion" : "you" };
}

/** Takes a confirmation back: the answer counts for nothing again until it is confirmed. */
export function unconfirmAnswer(tool: ToolDef, a: Assessment, key: string): void {
  checkKey(tool, key);
  const cur = a.answers[key];
  if (cur) cur.confirmed = null;
}

export function setAnswerNote(tool: ToolDef, a: Assessment, key: string, note: string): void {
  checkKey(tool, key);
  answerAt(a, key).note = note;
}

/** Forgets a suggestion (and a refused one) so the next pre-fill asks again. A confirmed answer stays. */
export function clearSuggestion(tool: ToolDef, a: Assessment, key: string): void {
  checkKey(tool, key);
  const cur = a.answers[key];
  if (cur) {
    cur.suggestion = null;
    cur.rejected = null;
  }
}

export function setVariant(tool: ToolDef, a: Assessment, domainId: string, variantId: string): void {
  const d = domainOf(tool, domainId);
  if (!d.variants.some((v) => v.id === variantId)) throw new Error(`The domain "${d.name}" has no variant "${variantId}".`);
  a.variants[domainId] = variantId;
}

/** Sets (or, with no level, removes) a judgement of your own for a domain or "overall". A reason is required. */
export function setOverride(tool: ToolDef, a: Assessment, target: string, level: string | null, reason: string): void {
  if (target !== "overall") domainOf(tool, target);
  if (level === null) {
    delete a.overrides[target];
    return;
  }
  if (!tool.levels.some((l) => l.id === level)) throw new Error(`"${level}" is not a level of ${tool.name}. Levels: ${tool.levels.map((l) => l.id).join(", ")}.`);
  if (!reason.trim()) throw new Error("Say why: a judgement you set yourself needs a reason.");
  a.overrides[target] = { level, reason: reason.trim() };
}

/** Answers of the active variants that are confirmed, as "key -> value". */
export function confirmedAnswers(tool: ToolDef, a: Assessment): Record<string, AnswerValue> {
  const out: Record<string, AnswerValue> = {};
  for (const d of tool.domains) {
    const v = variantOf(tool, d.id, a.variants);
    for (const q of v.questions) {
      const c = a.answers[questionKey(d.id, v.id, q.id)]?.confirmed;
      if (c) out[questionKey(d.id, v.id, q.id)] = c.value;
    }
  }
  return out;
}

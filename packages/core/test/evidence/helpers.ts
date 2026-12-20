// Shared by the evidence tests: hand-written fictional papers, a fake search fetcher and a fake model. Nothing real.

import type { ChatModel, ChatRequest } from "../../src/llm.ts";
import type { Fetcher } from "../../src/scholar.ts";

export interface FakePaper {
  title: string;
  abstract: string;
  doi: string;
  retracted?: boolean;
  /** What the fake Crossref says about this DOI: a notice type such as "retraction". */
  crossref?: string;
  year?: number;
}

const inverted = (text: string) => {
  const index: Record<string, number[]> = {};
  text.split(" ").forEach((w, i) => (index[w] ??= []).push(i));
  return index;
};

/** A fetcher that answers OpenAlex searches with the papers (the same list for any query) and Crossref lookups from them. */
export function fakeFetcher(papers: FakePaper[], log: string[] = []): Fetcher {
  return async (url) => {
    log.push(url);
    const ok = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body), headers: { get: () => null } });
    if (url.includes("api.openalex.org")) {
      return ok({ results: papers.map((p, i) => ({ id: `https://openalex.org/W${i + 1}`, doi: `https://doi.org/${p.doi}`, title: p.title, publication_year: p.year ?? 2019, authorships: [{ author: { display_name: `Author ${i + 1}` } }], cited_by_count: 5, abstract_inverted_index: p.abstract ? inverted(p.abstract) : null, type: "article", is_retracted: !!p.retracted })) });
    }
    if (url.includes("api.crossref.org")) {
      const doi = decodeURIComponent(url.split("/works/")[1]!);
      const p = papers.find((x) => x.doi === doi);
      return ok({ message: { title: [p?.title ?? ""], ...(p?.crossref ? { "updated-by": [{ type: p.crossref, DOI: "10.1000/notice", label: "Retraction" }] } : {}) } });
    }
    return { ok: false, status: 404, text: async () => "", headers: { get: () => null } };
  };
}

export interface FakeReply {
  verdict: string;
  finding: string;
  quote: string;
  passage?: string;
  design?: string;
  design_quote?: string;
  sample_size?: string;
  sample_quote?: string;
}

/** A model that answers by the paper's title. `queries` is what it suggests when asked for searches. */
export function fakeModel(byTitle: Record<string, FakeReply>, queries: string[] = []): ChatModel & { calls: ChatRequest[]; titles: string[] } {
  const calls: ChatRequest[] = [];
  const titles: string[] = [];
  return {
    provider: "fake",
    model: "fake-1",
    remote: false,
    calls,
    titles,
    async complete(req) {
      calls.push(req);
      if (req.user.includes("keyword searches")) return JSON.stringify({ queries });
      const title = /Paper: (.*)/.exec(req.user)![1]!;
      titles.push(title);
      const r = byTitle[title];
      if (!r) return JSON.stringify({ verdict: "not relevant", finding: "", quote: title, design: "not stated" });
      return JSON.stringify({ passage: "", design: "not stated", design_quote: "", sample_size: "", sample_quote: "", ...r });
    },
  };
}

export const QUESTION = "Does spaced practice improve recall in school students?";

const RCT = (n: number, title: string, found: string) => `We ran a randomised controlled trial with ${n} students at several schools. ${found}`;

export const PAPERS: FakePaper[] = [
  { title: "Spacing in primary school lessons: a trial", doi: "10.1000/p1", abstract: RCT(120, "", "Students who practised with spacing recalled more words after one week than students who practised in one block.") },
  { title: "Homework timing and vocabulary: a cohort", doi: "10.1000/p2", abstract: "A prospective cohort study followed 300 pupils for a year. Pupils whose homework was spread over the week scored higher on vocabulary tests." },
  { title: "Small classroom study of spaced review", doi: "10.1000/p3", abstract: RCT(40, "", "Spaced review led to better recall of science facts at the end of term.") },
  { title: "Pooled results on distributed practice", doi: "10.1000/p4", abstract: "This meta-analysis pooled 2000 pupils from many studies. Distributed practice improved recall compared with massed practice." },
  { title: "Survey of revision habits and recall", doi: "10.1000/p5", abstract: "In a cross-sectional survey of 60 students, spacing revision was not related to recall scores." },
  { title: "Interleaving and spacing in maths classes", doi: "10.1000/p6", abstract: "Spacing helped recall in maths classes, according to a teacher report." },
  { title: "Retracted claims about spacing", doi: "10.1000/p7", retracted: true, abstract: "A trial of 90 students reported that spacing improved recall for all of them." },
  { title: "Spacing and recall at a rural school", doi: "10.1000/p8", crossref: "retraction", abstract: "We ran a randomised controlled trial with 80 students. Spacing improved recall in the rural school." },
  { title: "Numbers that are not in the text", doi: "10.1000/p9", abstract: "A small study of spacing in schools reported better recall for the spaced group." },
  { title: "Spacing without a design statement", doi: "10.1000/p10", abstract: "Students in the spaced group recalled more of the lesson than students in the massed group, with 50 students taking part." },
];

/** Replies for PAPERS: six that support (one with a made-up design quote), one that opposes, two that must be dropped. */
export const REPLIES: Record<string, FakeReply> = {
  "Spacing in primary school lessons: a trial": { verdict: "supports", finding: "Spaced practice gave better recall after one week.", quote: "Students who practised with spacing recalled more words after one week", design: "RCT", design_quote: "We ran a randomised controlled trial with 120 students", sample_size: "120", sample_quote: "randomised controlled trial with 120 students" },
  "Homework timing and vocabulary: a cohort": { verdict: "supports", finding: "Spread-out homework went with higher vocabulary scores.", quote: "Pupils whose homework was spread over the week scored higher on vocabulary tests.", design: "cohort", design_quote: "A prospective cohort study followed 300 pupils for a year.", sample_size: "300", sample_quote: "followed 300 pupils for a year" },
  "Small classroom study of spaced review": { verdict: "supports", finding: "Spaced review gave better recall of science facts.", quote: "Spaced review led to better recall of science facts at the end of term.", design: "RCT", design_quote: "We ran a randomised controlled trial with 40 students", sample_size: "40", sample_quote: "randomised controlled trial with 40 students" },
  "Pooled results on distributed practice": { verdict: "supports", finding: "Distributed practice improved recall.", quote: "Distributed practice improved recall compared with massed practice.", design: "meta-analysis", design_quote: "This meta-analysis pooled 2000 pupils from many studies.", sample_size: "2,000", sample_quote: "pooled 2000 pupils" },
  "Survey of revision habits and recall": { verdict: "opposes", finding: "Spacing revision was not related to recall.", quote: "spacing revision was not related to recall scores", design: "cross-sectional", design_quote: "In a cross-sectional survey of 60 students", sample_size: "60", sample_quote: "survey of 60 students" },
  "Interleaving and spacing in maths classes": { verdict: "supports", finding: "Spacing helped recall in maths classes.", quote: "Spacing greatly boosted recall in every maths class tested.", design: "RCT", design_quote: "We ran a randomised controlled trial in maths", sample_size: "200", sample_quote: "200 students took part" },
  "Spacing and recall at a rural school": { verdict: "supports", finding: "Spacing improved recall.", quote: "Spacing improved recall in the rural school.", design: "RCT", design_quote: "We ran a randomised controlled trial with 80 students.", sample_size: "80", sample_quote: "randomised controlled trial with 80 students" },
  "Numbers that are not in the text": { verdict: "supports", finding: "Recall was 75% better in the spaced group.", quote: "reported better recall for the spaced group", design: "not stated" },
  "Spacing without a design statement": { verdict: "supports", finding: "The spaced group recalled more of the lesson.", quote: "Students in the spaced group recalled more of the lesson than students in the massed group", design: "cohort", design_quote: "This was a large cohort of students followed for years", sample_size: "50", sample_quote: "with 50 students taking part" },
};

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, type Project } from "../src/project.ts";
import { checkDraft, RULES } from "../src/check.ts";
import type { Claim, Draft, Ledger } from "../src/writer.ts";

const tempDirs: string[] = [];
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const claim = (id: string, type: Claim["type"], text: string): Claim =>
  ({ id, type, text, cells: [], citations: [], strength: "direct" });

function projectWith(opts: { design?: string; csv?: string; ledger?: Ledger; genre?: string } = {}): Project {
  const dir = mkdtempSync(join(tmpdir(), "urt-claims-"));
  tempDirs.push(dir);
  const design = opts.design ? `design: ${opts.design}\n` : "";
  writeFileSync(join(dir, "urt.yaml"), `title: T\ngenre: ${opts.genre ?? "research-article"}\n${design}`);
  if (opts.csv) {
    mkdirSync(join(dir, "results"), { recursive: true });
    writeFileSync(join(dir, "results", "main.csv"), opts.csv);
  }
  if (opts.ledger) {
    mkdirSync(join(dir, ".urt"), { recursive: true });
    writeFileSync(join(dir, ".urt", "ledger.json"), JSON.stringify(opts.ledger));
  }
  return loadProject(dir);
}

const draftOf = (sections: [string, string, string][], abstract = ""): Draft => ({
  title: "T",
  abstract,
  sections: sections.map(([id, heading, text]) => ({ id, heading, text })),
  model: "test",
  generatedAt: "",
});

function flagsFor(p: Project, text: string, rule: string, section = "results") {
  const heading = section[0]!.toUpperCase() + section.slice(1);
  return checkDraft(p, draftOf([[section, heading, text]])).filter((flag) => flag.rule === rule);
}

test("URT501 flags causal wording for ledger observations and interpretations", () => {
  const examples = [
    "We found that long working hours cause burnout in teachers.",
    "Long working hours lead to lower wellbeing in our sample.",
    "The number of meetings results in lower satisfaction among workers.",
    "Sleep quality drives recall performance in students.",
    "The effect of shift work on stress was large in our sample.",
    "Our survey shows that flexible hours improve wellbeing for employees.",
  ];
  const claims = examples.map((s, i) => claim(`C${i + 1}`, i % 2 ? "interpretation" : "observation", s));
  const p = projectWith({ design: "cross-sectional", ledger: { claims } });
  for (const s of examples) {
    const [finding] = flagsFor(p, s, "URT501");
    assert.match(finding?.fix ?? "", /assoc|linked/i, s);
  }
});

test("URT501 leaves study questions, cited findings and causal caveats alone", () => {
  const ledger = { claims: [claim("C1", "interpretation", "Long working hours cause teacher burnout.")] };
  const p = projectWith({ design: "cohort", ledger });
  for (const sentence of [
    "We tested whether long working hours cause teacher burnout.",
    "Long working hours cause teacher burnout [@prior].",
    "We cannot conclude that long working hours cause teacher burnout.",
    "Long working hours were associated with teacher burnout.",
    "Storage drives held the teacher burnout survey files.",
    "Shift work causes lower wellbeing.",
  ]) assert.equal(flagsFor(p, sentence, "URT501", "discussion").length, 0, sentence);
});

test("URT501 requires an observational design and the appropriate claim type", () => {
  const text = "We found that long working hours cause burnout in teachers.";
  const ledger = { claims: [claim("C1", "observation", text)] };
  for (const opts of [
    { ledger }, { design: "rct", ledger }, { design: "quasi-experiment", ledger },
    { design: "cohort" }, { design: "cohort", ledger: { claims: [claim("C1", "background", text)] } },
  ]) assert.equal(flagsFor(projectWith(opts), text, "URT501").length, 0, JSON.stringify(opts));
});

test("URT502 flags 'almost significant' phrasings", () => {
  const p = projectWith();
  for (const s of [
    "The difference between groups showed a trend towards statistical significance.",
    "The result approached significance at p = .06.",
    "The effect was marginally significant in the smaller subgroup.",
    "The comparison was borderline significant.",
    "The subgroup difference was nearly significant.",
    "We saw a trend toward improvement (p = .07).",
    "The test failed to reach significance, but the pattern was consistent.",
  ]) assert.equal(flagsFor(p, s, "URT502").length, 1, s);
});

test("URT502 leaves ordinary significance and directional trend statements alone", () => {
  const p = projectWith();
  for (const s of [
    "The difference between groups was statistically significant, p = .01.",
    "The result did not reach significance.",
    "The trend over the three waves was significant at p < .01.",
    "We found no significant difference between the two conditions.",
    "There was a trend toward earlier bedtimes over the winter.",
    "We avoid describing results as marginally significant.",
  ]) assert.equal(flagsFor(p, s, "URT502").length, 0, s);
});

test("URT503 flags a test with no effect size and no interval", () => {
  const p = projectWith();
  for (const s of [
    "Recall differed between groups, t(88) = 2.14.",
    "The groups differed on latency, F(2, 88) = 3.41.",
    "The association was significant, p = .03.",
    "The proportion differed between arms, χ²(1) = 5.2.",
    "The comparison reached significance, z = 2.9.",
    "The rank comparison returned U = 29.",
    "The test returned a p-value of .013.",
  ]) assert.equal(flagsFor(p, s, "URT503").length, 1, s);
});

test("URT503 recognizes effect sizes and intervals and skips test plans", () => {
  const p = projectWith();
  for (const s of [
    "Recall differed between groups, t(88) = 2.14, d = .45.",
    "The groups differed on latency, F(2, 88) = 3.41, eta2 = 0.07.",
    "The association was significant, p = .03, with OR = 1.8.",
    "The groups differed on recall, t(88) = 2.14, 95% CI [0.4, 1.9].",
    "The comparison was significant, p = .03, and the mean difference was 2.1 points.",
    "We used a Mann–Whitney U test.",
    "Results with p < .05 were considered statistically significant.",
  ]) assert.equal(flagsFor(p, s, "URT503").length, 0, s);
});

const resultsCsv = 'Contrast,t,p,95% CI,OR\nSleep extension,2.14,.037,"[0.4, 1.9]",\nEarlier bedtime,2.21,.027,,1.8\nLate shift,2.13,<.05,,\n';

test("URT503 checks the linked row and suggests a link for an interval in a named row", () => {
  const p = projectWith({ csv: resultsCsv });
  for (const sentence of [
    "Recall differed with sleep extension, t = {{main.sleep_extension.t}}.",
    "Earlier bedtime was linked to recall, t = {{main.earlier_bedtime.t}}.",
    "For sleep extension, t(88) = 2.14, 95% CI {{main.sleep_extension.95_ci}}.",
  ]) assert.equal(flagsFor(p, sentence, "URT503").length, 0, sentence);

  const [finding] = flagsFor(p, "Recall differed for sleep extension, t(88) = 2.14.", "URT503");
  assert.match(finding?.fix ?? "", /\{\{main\.sleep_extension\.95_ci\}\}/);
  for (const sentence of [
    "The late shift differed, t(88) = 2.13.",
    "Recall differed between groups, t(88) = 2.14.",
    "Sleep extension and earlier bedtime both differed, t(88) = 2.14.",
  ]) {
    const [finding] = flagsFor(p, sentence, "URT503");
    assert.ok(finding, sentence);
    assert.doesNotMatch(finding.fix ?? "", /\{\{/);
  }
});

test("URT503 suggests an exact p from the matching row even with an effect size", () => {
  const p = projectWith({ csv: resultsCsv });
  const text = "Earlier bedtime was linked to recall (p < .05, OR = {{main.earlier_bedtime.or}}).";
  const [finding] = flagsFor(p, text, "URT503");
  assert.match(finding?.fix ?? "", /p = \{\{main\.earlier_bedtime\.p\}\}/);
  for (const sentence of [
    "Earlier bedtime was linked to recall (p = .027, OR = 1.8).",
    "Earlier bedtime was linked to recall (p < .001, OR = 1.8).",
    "Recall differed for the late shift (p < .05, d = 0.4).",
    "Recall differed for sleep extension and earlier bedtime (p < .05, d = 0.4).",
  ]) assert.equal(flagsFor(p, sentence, "URT503").length, 0, sentence);
});

test("URT504 distinguishes substantive limitations, generic labels and genres", () => {
  const p = projectWith();
  for (const sentence of [
    "The limitations are discussed elsewhere.",
    "We found no limitations.",
    "Limitations apply to this research.",
    "The hybrid system reached the best recall.",
  ]) assert.equal(flagsFor(p, sentence, "URT504", "discussion").length, 1, sentence);
  for (const sentence of [
    "We cannot rule out residual confounding.",
    "One limitation is that the sample came from one site.",
    "The results are restricted to a single school.",
  ]) assert.equal(flagsFor(p, sentence, "URT504", "discussion").length, 0, sentence);
  assert.equal(flagsFor(projectWith({ genre: "research-proposal" }), "We will recruit participants.", "URT504").length, 0);
});

test("URT504 flags a ledger limitation elsewhere in the paper or omitted entirely", () => {
  const text = "The sample was recruited at a single university.";
  const p = projectWith({ ledger: { claims: [claim("C1", "limitation", text)] } });
  for (const results of ["Recall was higher for the hybrid system.", text]) {
    const flags = checkDraft(p, draftOf([
      ["results", "Results", results],
      ["discussion", "Results and Discussion", "We cannot rule out residual confounding."],
    ])).filter((f) => f.rule === "URT504");
    assert.equal(flags.length, 1);
    assert.match(flags[0]!.message, /Ledger limitation C1/);
  }
  assert.equal(flagsFor(p, `One limitation is that ${text.toLowerCase()}`, "URT504", "discussion").length, 0);
});

test("URT504 accepts a two-part ledger limitation that the Discussion states in its own words", () => {
  const text = "There was potential for self-selection into hybrid roles and the study only included participants from one country.";
  const p = projectWith({ ledger: { claims: [claim("C1", "limitation", text)] } });
  const worded = "There was potential for self-selection bias into hybrid roles. Teachers may differ in motivation.";
  assert.equal(flagsFor(p, worded, "URT504", "discussion").length, 0);
  assert.equal(flagsFor(p, "We cannot rule out residual confounding.", "URT504", "discussion").length, 1);
});

test("urt check reports all four rules and the two grounded statistical fixes", () => {
  const text = "Long working hours cause teacher burnout.";
  const limitation = "Participating schools recorded no weekend shifts.";
  const p = projectWith({
    design: "cohort", csv: resultsCsv,
    ledger: { claims: [claim("C1", "interpretation", text), claim("C2", "limitation", limitation)] },
  });
  const draft = draftOf([
    ["results", "Results", "Recall differed for sleep extension (t = 2.14, p < .05). The comparison approached significance."],
    ["discussion", "Discussion", text],
  ]);
  writeFileSync(join(p.dir, ".urt", "draft.json"), JSON.stringify(draft));
  const cli = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));
  const run = (...args: string[]) => execFileSync(process.execPath, [cli, "check", ...args], { encoding: "utf8" });
  const output = run(p.dir);
  const listed = run("--rules");
  for (const id of ["URT501", "URT502", "URT503", "URT504"]) {
    assert.equal(RULES[id]?.severity, "warning");
    assert.match(output, new RegExp(id));
    assert.match(listed, new RegExp(id));
  }
  assert.match(output, /makes a causal claim under a cohort design/);
  assert.match(output, /draft needs a limitations paragraph/);
  assert.match(output, /Ledger limitation C2 is missing from the Discussion/);
  assert.match(output, /\{\{main\.sleep_extension\.95_ci\}\}/);
  assert.match(output, /p = \{\{main\.sleep_extension\.p\}\}/);
});

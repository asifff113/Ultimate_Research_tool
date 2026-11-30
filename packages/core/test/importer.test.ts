import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitPaste, importPaste, extractResultTables, referencesToBibtex } from "../src/importer.ts";
import { loadProject } from "../src/project.ts";
import type { ChatModel } from "../src/llm.ts";

const PASTE = `# Sleep and memory in older adults

We recruited 64 adults aged 65+ and randomised them to a sleep-extension group or a control group.

Table 1: Recall scores after four weeks
| Group | Recall (%) | n |
|---|---|---|
| Sleep extension | 71.3 | 32 |
| Control | 64.8 | 32 |

Group\tSleep (h)\tSD
Sleep extension\t7.4\t0.6
Control\t6.5\t0.7

The effect was significant (p = 0.012) and Cohen's d was 0.63.

@article{walker2017,
  title = {Why We Sleep},
  author = {Walker, Matthew},
  year = {2017},
  journal = {Scribner}
}

## References
Mander BA, Winer JR, Walker MP. Sleep and human aging. Neuron. 2017;94(1):19-36.
`;

test("splitPaste finds title, markdown and tab tables, bibtex, and the reference list", () => {
  const s = splitPaste(PASTE);
  assert.equal(s.title, "Sleep and memory in older adults");
  assert.equal(s.bibtex.length, 1);
  assert.equal(s.tables.length, 2);
  assert.equal(s.tables[0]!.source, "markdown");
  assert.equal(s.tables[0]!.caption, "Recall scores after four weeks");
  assert.equal(s.tables[0]!.name, "recall_scores_after_four");
  assert.deepEqual(s.tables[0]!.rows[1], ["Sleep extension", "71.3", "32"]);
  assert.equal(s.tables[1]!.source, "tsv");
  assert.match(s.references, /Mander BA/);
  assert.doesNotMatch(s.rest, /\| Group|walker2017|Mander/);
  assert.match(s.rest, /p = 0\.012/);
});

test("prose with commas is not mistaken for a CSV table", () => {
  const s = splitPaste("We used A, B, and C.\nThen D, E, and F were added.\nFinally G, H, and I.\n");
  assert.equal(s.tables.length, 0);
});

const fake = (reply: unknown): ChatModel => ({ provider: "fake", model: "fake", remote: false, complete: async () => JSON.stringify(reply) });

test("extracted values that are not in the text are dropped", async () => {
  const model = fake({
    tables: [{ name: "stats", caption: "Statistics", rowHeader: "Measure", columns: ["Value"], rows: [{ label: "p", values: ["0.012"] }, { label: "d", values: ["0.63"] }, { label: "invented", values: ["0.99"] }] }],
  });
  const { tables, dropped } = await extractResultTables("The effect was significant (p = 0.012) and Cohen's d was 0.63.", model);
  assert.equal(dropped, 1);
  assert.deepEqual(tables[0]!.rows, [["Measure", "Value"], ["p", "0.012"], ["d", "0.63"]]);
});

test("references not in the pasted list are dropped", async () => {
  const model = fake({
    references: [
      { authors: ["Mander BA", "Winer JR", "Walker MP"], title: "Sleep and human aging", year: "2017", venue: "Neuron", doi: "" },
      { authors: ["Ghost A"], title: "A paper that was never cited", year: "2020", venue: "Nowhere", doi: "" },
    ],
  });
  const { bibtex, dropped } = await referencesToBibtex("Mander BA, Winer JR, Walker MP. Sleep and human aging. Neuron. 2017;94(1):19-36.", model);
  assert.equal(dropped, 1);
  assert.match(bibtex[0]!, /@article\{mander2017sleep,/);
});

test("importPaste writes a loadable project (no model: exact parsing only)", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "urt-")), "paper");
  const report = await importPaste(dir, PASTE, { genre: "short-paper", field: "life-sciences", model: { provider: "ollama", name: "x" } });
  assert.equal(report.title, "Sleep and memory in older adults");
  assert.equal(report.tables.length, 2);
  assert.ok(existsSync(join(dir, "pasted.md")));
  const p = loadProject(dir);
  assert.equal(p.genre.id, "short-paper");
  assert.equal(p.field.id, "life-sciences");
  assert.ok(p.cells.has("recall_scores_after_four.sleep_extension.recall"));
  assert.equal(p.bib[0]!.key, "walker2017");
  assert.match(readFileSync(join(dir, "notes.md"), "utf8"), /References \(as pasted\)/);
});

test("every built-in genre and field loads", async () => {
  const { loadSkills } = await import("../src/packs.ts");
  const s = loadSkills();
  assert.deepEqual(s.errors, []);
  assert.ok(s.genres.length >= 10);
  assert.ok(s.fields.some((f) => f.id === "humanities"));
  for (const g of s.genres) assert.ok(g.style.length > 0 && g.sections.every((x) => x.takes.length > 0), g.id);
});

test("references a model skipped in the first pass are retried one by one", async () => {
  const list = `Bakker, A. B., & Demerouti, E. (2017). Job demands–resources theory: Taking stock and looking forward. Journal of Occupational Health Psychology, 22(3), 273–285.
Maslach, C., & Leiter, M. P. (2016). Understanding the burnout experience: recent research and its implications for psychiatry. World Psychiatry, 15(2), 103–111.`;
  const replies = [
    { references: [{ authors: ["Bakker, A. B.", "Demerouti, E."], title: "Job demands–resources theory: Taking stock and looking forward", year: "2017", venue: "Journal of Occupational Health Psychology", doi: "" }] },
    { references: [{ authors: ["Maslach, C.", "Leiter, M. P."], title: "Understanding the burnout experience: recent research and its implications for psychiatry", year: "2016", venue: "World Psychiatry", doi: "" }] },
  ];
  const model: ChatModel = { provider: "fake", model: "fake", remote: false, complete: async () => JSON.stringify(replies.shift()) };
  const { bibtex, dropped } = await referencesToBibtex(list, model);
  assert.equal(dropped, 0);
  assert.equal(bibtex.length, 2);
  assert.match(bibtex[1]!, /maslach2016understanding/);
});

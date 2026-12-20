# Risk of bias

How far to trust each study. For every study (and the result you are looking at) you answer the signalling questions of **RoB 2** (randomized trials) or **ROBINS-I version 2** (non-randomized follow-up studies). **Code applies the published algorithm** to turn your answers into a judgement for each domain and for the study. **A model may suggest an answer with a quote from the study; a person confirms every one.** In one study a model agreed with Cochrane authors on RoB 2 with a kappa of only 0.22, so a model never decides anything here.

**What leaves your computer:** nothing, unless you press "Suggest answers". Then, for each domain, one request goes to the model you choose. It contains the study's title, the passages of that study that best match the questions (up to about 12,000 characters, chosen by the library's own search on your computer), the abstract, the result you named, and the text of the questions of that domain **from your own question file** (see below). With a local model (Ollama, LM Studio …) nothing leaves this computer; with a cloud model those passages and that question text go to the provider, and the screen and the command say so before the run. Nothing is sent to any website. Assessments are stored in your workspace, in `library/risk-of-bias/`.

## The licence, and the question file

The wording of the RoB 2 and ROBINS-I signalling questions is © their authors and licensed **CC BY-NC-ND 4.0** (no commercial use, no derivatives). This program is Apache-2.0, so **no question text is in the repository**. What ships, in `packages/core/skills/risk-of-bias/`, is:

- the **structure**: domains, question ids, the answer codes each question allows;
- the **algorithm**: how answers lead to a domain judgement and to an overall judgement, as data (decision trees), written in our own words from the published decision tables and flowcharts;
- links to the official sources: [RoB 2](https://www.riskofbias.info/welcome/rob-2-0-tool) (paper: [doi:10.1136/bmj.l4898](https://doi.org/10.1136/bmj.l4898)), [ROBINS-I](https://www.riskofbias.info/) (paper: [doi:10.1136/bmj.i4919](https://doi.org/10.1136/bmj.i4919)).

**To see the official question text on the screen, and to let a model suggest answers, you supply it yourself:**

1. Download the official tool from the links above.
2. Make a small JSON file with the question wording you want to show. For RoB 2 it looks like this (the quoted words stand for the official text):

   ```json
   { "tool": "rob2", "questions": { "1.1": "…", "1.2": "…", "d2:adhering:2.3": "…" } }
   ```

   A key is a question id (`1.1`), `<domain>:<id>` (`d2:2.3`) or `<domain>:<variant>:<id>` (`d2:adhering:2.3`); the most specific key wins. Questions that differ between the variants of a domain (RoB 2 domain 2, ROBINS-I domains 1 and 4) can be given separately.
3. Save it as `<workspace>/library/risk-of-bias/questions/<tool>.json` (`rob2.json`, `robins-i.json`), paste it into the page ("Official question text"), or give it to a command with `--questions file.json`.

**Without the file** the screen and the command show question ids and a link to the official guidance. You can still answer and get judgements, because the algorithm needs only the ids. A model cannot be asked for suggestions without the text, so "Suggest answers" refuses.

Not shipped, link only: **NOS** (Newcastle-Ottawa), **QUADAS-2**, **JBI** checklists and **AMSTAR 2**. Their terms have not been confirmed, so this tool does not include them. Use their own pages.

## How a judgement is made

1. You (or a model, as a suggestion) answer a question: Yes, Probably yes, Probably no, No, No information, Not applicable. ROBINS-I also has Weak/Strong yes and Weak/Strong no on some questions.
2. **Only answers you have confirmed count.** A model's answer is stored apart, shown as a suggestion with its quote and place in the study, and a judgement that would depend on it stays open ("waiting for confirmed answers to 1.2"). A preview of what the suggestions would give is shown beside it, labelled as a preview.
3. The domain's decision tree is walked from the confirmed answers; the questions it passes through are the ones you need to confirm. Questions off the path are greyed out ("not needed on the current path").
4. A domain judgement is the worst result of its parts (RoB 2 domain 2 and ROBINS-I domains 3 and 4 have parts). ROBINS-I domain 4 with both parts "Serious" is Critical; ROBINS-I domain 3 asks its severity questions when any part is Serious.
5. The overall judgement is the worst domain, and appears when every domain has one.
6. **You may override** any domain or the overall judgement. The reason is required and is kept, and the output says "set by reviewer".

"Some concerns in several domains" (RoB 2) and "several Moderate or Serious domains" (ROBINS-I) can, according to the guidance, add up to a worse overall judgement. That is a reviewer's decision, not a formula: the tool shows a hint and leaves the judgement to you.

### Where the algorithms come from, and what is not covered

- **RoB 2**: the decision tables and flowcharts of the full guidance (22 August 2019, tables 4, 6, 8, 10, 12, 14 and figures 1 to 7), for parallel-group trials. Both variants of domain 2 (effect of assignment, effect of adhering). One combination is not printed in a table but is in the flowchart of the same document (sequence not random, allocation concealed, no baseline problem: some concerns); the flowchart is followed. Cluster, crossover and other designs have their own versions of RoB 2 and are not included.
- **ROBINS-I version 2** (launch version, 22 November 2024, follow-up studies): the algorithm figures of that document, for domains 1 (variants A and B), 2, 3, 4 (assignment and adhering), 6 and 7, and the overall rule. **Domain 5 (missing data) has no algorithm here**: in the copy we read, the page where its figure belongs is empty. You answer its questions for your record and set the domain judgement yourself, with a reason. The preliminary questions (confounders, the target trial, the screening that can end an assessment at Critical) are not included; if screening ends it, set the judgement yourself.
- The tests walk every path of every decision tree, and compare RoB 2 with the printed tables row by row. The ROBINS-I figures were read by eye from the document, so the ROBINS-I rows should be checked against the official online tool before you rely on them for a publication.

## Using it

**Screen** (Risk of bias): New assessment (pick the tool, the result you assess, a reviewer name, and the studies), open one, answer each question or confirm the model's suggestion, and watch the judgements change. Variant choices, notes per domain and per study, and your own judgements are on the same page. On the list: tick assessments of one tool for the traffic-light plot, the summary bar chart (both SVG), the CSV, and the methods sentence.

**Command:**

```
urt risk-of-bias new --tool rob2 --works 1,2 --outcome "recall at one week"
urt risk-of-bias show <id>                    (add --questions rob2.json to see the official text)
urt risk-of-bias answer <id> 1.1=Y 1.2=PN     (or 1.1=confirm to take a suggestion)
urt risk-of-bias prefill <id> --questions rob2.json --provider ollama --model gemma4:12b
urt risk-of-bias judge <id> d5 moderate --reason "..."     (a judgement of your own)
urt risk-of-bias finish <id>
urt risk-of-bias compare <id> <other-id>
urt risk-of-bias export <id>,<id> --format csv|traffic|bars|methods --out file
urt risk-of-bias tools
```

## Suggestions with quotes

For each domain one request asks the model for `{ id, answer, quote, passage }` per question, at temperature 0 (the run is logged with the full prompt, see [grounding.md](grounding.md)). A suggestion is kept only if

- the answer is one the question allows,
- an answer other than "No information" has a quote, and
- **the quote is in that study** (its stored text, or its title and abstract; checked with the grounding service, after folding quotes, dashes and hyphenation).

Anything else is dropped; what the model said is kept, marked as refused, so you can see it. A re-run **never changes an answer you confirmed** (it does not even ask about it), only replaces suggestions you have not confirmed, and a confirmation you make while a run is going is kept.

## Two reviewers

Each reviewer has their own assessment of the same study and result (use a different reviewer name). In **blind mode** neither sees the other's answers: the screen shows only that another reviewer exists and whether they have finished. When **both have marked their assessment finished**, "compare" shows

- the disagreements (answer by answer; "yes" and "probably yes" count as the same answer, and so do "no" and "probably no", as the guidance advises for agreement statistics),
- **Cohen's kappa per domain** and over all answers (not defined, and shown as n/a, when both used one answer only), computed from the questions both have confirmed,
- the domain and overall judgements that differ.

## Outputs

- **Traffic-light plot** (SVG): one row per study, a coloured circle per domain and for the overall judgement, with a symbol in it so it can be read without colour. Judgements that are still waiting show as grey "?".
- **Summary bar chart** (SVG): the share of studies at each level, per domain and overall.
- **CSV**: one row per assessment: the study, each domain's judgement with the confirmed answers behind it (`1.1=Y; 1.2=PY`) and your notes, the overall judgement, and who set what. "set by reviewer" marks an override.
- **Methods sentence**: names the tool and its version, says the judgements were computed by the published algorithm in this program (with its version), how many answers came from a model's suggestion (and which model, at temperature 0), that every answer was confirmed by a person, how many reviewers, and how many judgements were set by hand.

## Files

`packages/core/skills/risk-of-bias/rob2.json` and `robins-i.json` (structure and rules), `packages/core/src/risk-of-bias/` (the engine), `packages/cli/src/routes/risk-of-bias.ts`, `packages/cli/src/commands/risk-of-bias.ts`, `packages/cli/web/tools/risk-of-bias.js`.

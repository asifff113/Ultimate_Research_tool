# Before you submit (the gate)

One command, `urt gate`, says whether the paper is ready for a venue, or lists exactly what blocks it. It reads the draft and the venue's rules and **never changes the draft**. It uses no model and sends nothing anywhere: everything is counted and matched on this computer.

```
urt gate <paper-folder> [--venue <id>]
```

- With no `--venue` it uses `venue:` in `urt.yaml`. Without any venue it still runs the draft, reference and figure checks and says the venue limits were not checked.
- It prints a verdict ("Ready" or "N items block submission"), then the items that block, then the ones worth a look. A passed check is counted, not listed.
- The exit code is `1` when anything blocks and `0` otherwise, so it can run in CI. A paper with no draft yet is an error.
- The same items are in the app: **Check** tab, "Before you submit". Each item that belongs to a place in the draft has a "show in the paper" link that opens the Paper tab at that paragraph. The panel asks `GET /api/gate` (optionally `?venue=<id>`).

## What it checks

| Group | Check | Blocks when | Warns when |
|---|---|---|---|
| Length | Main text words (`wordLimit`) | over a firm limit | over a limit the venue words as "ideally" |
| Length | Abstract words (`abstractWordLimit`) | over a firm limit | over a soft limit |
| Length | Pages (`pageLimit`) | never: pages cannot be counted from a draft, so a reminder to check the compiled file | |
| Required parts | Each `requiredSections` heading | the heading is not in the draft | |
| Required parts | Each `requiredStatements` kind (data availability, code availability, conflicts of interest, funding, ethics approval, author contributions) | neither a section for it nor a paragraph that states it is found | |
| Anonymity (only when `review: double-blind`) | Author name from `urt.yaml`, or an email address | the full name or an email is in the text | the surname only; an affiliation such as "University of …"; the authors' own work cited in the first person ("our previous work", "we previously showed", or "we … [@yourkey]"); a link to GitHub, GitLab, OSF and similar; a grant number; an acknowledgements section |
| Draft checks | Everything `urt check` finds ([CHECKS.md](../CHECKS.md)), including the claim-strength rules URT501–URT504 | a check at error level | a check at warning level (notes are only counted) |
| References | Every `[@key]` is in `refs.bib` | the key is missing | an entry with missing fields or a duplicate, a cited reference with no DOI, references never checked online (`urt refs`) |
| Figures and tables | Figure checks URT401–URT405; `figureLimit` and `tableLimit` | over a limit | a check at warning level |
| AI-use declaration | The venue wants a declaration of AI use, and exports include one | exports leave it out (`disclosure: false`) and the draft has no section for it | |

Words are counted the way a venue's counter sees them: values filled in from your tables, citations and `[fig:id]` marks left out. "Main text" leaves out the abstract, acknowledgements, references, appendices and declarations. A statement paragraph counts without a heading when it says what the statement says ("The data are available in …"). The reference list and the AI-use section are written at export, so a venue that requires them is not blocked for their absence from the draft.

The anonymity scan reads the title and every section of the draft. It cannot see names inside a figure, in the document properties of a file, or in supplementary files: check those by hand.

## Where each venue rule comes from

Every limit lives in the venue's file in [`packages/core/skills/venues/`](../../packages/core/skills/venues/), next to the AI-use rules, with `guidelines` (the venue's own author-guidelines page) and `guidelinesChecked` (the day it was read). The file does not load if it states a limit without both. If a page does not state a limit plainly, the field is empty and the file says so in a note.

| Venue file | Recorded (read 2026-12-19) | Source |
|---|---|---|
| `neurips` | 9 content pages (pages are only a reminder), double-blind | neurips.cc, Main Track Handbook 2026 |
| `icml` | 8 pages main body, double-blind | icml.cc, Author Instructions 2026 and Call for Papers 2026 |
| `acl` (ACL Rolling Review) | 8 pages (long paper), double-blind, a Limitations section is required | aclrollingreview.org, Call for Papers |
| `plos` (PLOS ONE) | abstract at most 300 words, Abstract, Introduction, Acknowledgments and References required, single-blind, Vancouver references. No word limit is stated | journals.plos.org, Submission Guidelines and Editorial and Peer Review Process |
| `nature` (Articles) | summary paragraph "ideally" at most 200 words (soft), data availability, author contributions and competing interests statements. Only typical lengths are given, so no word limit | nature.com, Formatting guide |
| `elsevier`, `ieee`, `springer-nature`, `taylor-francis`, `wiley`, `icmje` | none: limits are set per journal | their journals' own instructions for authors |

Not read, because the site stops automated readers with a bot check: BMJ, JAMA and PNAS. They are not recorded rather than guessed.

## Adding your journal

Copy a venue file into your paper's `skills/venues/` folder, give it a new `id`, and fill in what the journal's own page states. Leave out anything it does not say. The `write` and `revise` lines are the AI-use statement wording; copy them from the closest existing file if the venue has no rule. Example:

```yaml
---
id: my-journal
label: My Journal
source: https://example.org/ai-policy
checked: "2026-12-19"
placement: before-references
heading: AI use
write: "The authors used {tools} to {purpose}."
revise: "The authors used {tools} to {purpose}."
wordLimit: { words: 6000, counts: main-text }   # strict: false makes it a warning
abstractWordLimit: { words: 250 }
requiredStatements: [data-availability, conflicts-of-interest]
review: double-blind
figureLimit: 6
guidelines: https://example.org/author-guidelines
guidelinesChecked: "2026-12-19"
---
- Notes shown by `urt venues`.
```

Then `urt gate --venue my-journal`.

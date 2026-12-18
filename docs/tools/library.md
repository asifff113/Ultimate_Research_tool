# Library

One library per workspace: your papers, their files and full text, your tags, notes and decisions. The tools that work on "my papers" (ask your library, the extraction matrix, screening, the citation check) all read the same library, so nothing is entered twice.

**Nothing leaves your computer.** The library makes no network requests at all, except one read-only request to Zotero running on this same computer (below). Files you attach are copied into the library folder; the originals are not touched.

## What is stored where

Everything is in one folder inside the workspace:

```
<workspace>/library/
  library.db        the database (SQLite, one file)
  library.db-wal    working files SQLite keeps beside it while it is open
  files/ab/ab12….pdf   your files, named by their content
```

Copy or back up the `library` folder as a whole. Close the program first, or the `-wal` file may hold the newest changes.

The database holds:

| What | Kept |
|---|---|
| **Works** | title, authors, year, venue, abstract, type, DOI, arXiv, PubMed and PMC ids, link, retraction flag, citation count, a citation key, and details such as volume and pages |
| **Files** | each attached file: its name, kind (PDF, HTML, XML, text), size, a fingerprint, and whether its text could be read |
| **Full text** | the text of each file, paragraph by paragraph, with the section and page of each paragraph |
| **Tags and collections** | your own labels, and folders (a work can be in several; folders can hold folders) |
| **Notes** | your notes on a work |
| **Decisions** | include / exclude / maybe at a stage of a review, who decided, why, and the quote that shows it |
| **Record of changes** | what was added, merged, edited, removed or restored, and when. It is only ever added to |

Files are stored under their fingerprint, so a file added twice (or to two works) takes the space of one. A PDF whose text cannot be read, such as a scan, is still kept, with the reason; run it through OCR and attach the result.

## Putting papers in

| From | How |
|---|---|
| A BibTeX file (`.bib`) | Zotero, Mendeley, JabRef, EndNote, Google Scholar and most others export it. A `file =` field brings the PDFs along when the paths still exist |
| An RIS file (`.ris`) | same; `L1` attachment paths are followed |
| A CSL-JSON file (`.json`) | Zotero and Better BibTeX export it |
| Zotero, directly | with Zotero open, the library reads it through Zotero's own local API: items, tags, collections, notes and PDFs. Turn on Zotero → Settings → Advanced → "Allow other applications on this computer to communicate with Zotero". It is only read, never changed. If Zotero is closed, or does not allow it, the import says so and does nothing |
| A reading list | the reading list of the literature search is imported with the tag "reading list" |
| A file on its own | a PDF, Markdown, text, LaTeX, HTML or publisher XML file becomes a work named after its title |

Every import ends with counts: works **added**, **merged** into a work you already had, **skipped** (no title), and files **attached** (and how many were missing or unreadable). Importing the same thing twice changes nothing.

## The same paper twice

A new record is matched with the works you already have, first by identifier (DOI, arXiv id, PubMed id, PMC id, Semantic Scholar id), then by title:

- the same title within two years is one work (a preprint and its journal version differ by about that much);
- a title that is 90% the same words needs the same first author and a year at most apart;
- titles of fewer than four words ("Introduction") also need the same first author;
- two different DOIs mean two works (a correction often repeats the title of its paper), except when one is an arXiv DOI: then the published DOI replaces the preprint's and the arXiv id stays.

A match adds what the library did not know (an abstract, a DOI, a venue) and never overwrites what it already says.

## Removing a work

Removing a work **hides** it; nothing is deleted. It disappears from lists, searches and exports, but its files, text, notes, tags, decisions and history are kept, because a review has to report every record it excluded and why. Adding the same paper again brings it back instead of making a copy. Lists can include removed works when asked.

## Where things came from, and licences

Every work, file and paragraph of text records **where it came from** (the import format or database, such as "bibtex", "zotero" or "openalex") and **when** it was fetched or imported. A **licence** is recorded only when the input carries one: a `license` or `rights` field in a BibTeX or CSL-JSON file, Zotero's Rights field, or one set later (for example from an open-access lookup). Creative Commons names and links are written one way ("CC-BY-4.0"); other statements ("© 2021 Publisher") are kept as given. A licence on a record is passed on to its attached files only when it is an open one (Creative Commons or public domain), because "© Publisher" says nothing about reuse.

Text can be asked for by licence: all texts with any recorded licence, only those with an open one, or only those with none. The "ask your library" tool uses this to decide what it may quote in full and what it may only use the abstract of.

## Searching and filtering

Works can be filtered by words (in title, authors, venue, abstract; accents and capitals do not matter), year, tag, collection (with its sub-collections), whether they have a file or readable text, retraction, and the latest decision at a stage. The full text can be searched for paragraphs containing all your words; each hit carries the page and the passage number the paper reader uses.

## Getting papers out

- **BibTeX** (`.bib`) for LaTeX and reference managers. Citation keys are kept, tags become `keywords`.
- **RIS** (`.ris`) for EndNote, Mendeley and others.
- **CSV** for a spreadsheet: one row per work with tags, collections and counts. Cells a spreadsheet would run as a formula get a leading apostrophe.

Any filter above limits what is exported (for example, only the works tagged "include").

## Decisions and quotes

A decision about a work can carry a quote. The library checks the quote against the work's abstract and full text and records whether it was found. A caller can require that: "no quote in the paper, no decision". The screening tool uses that to keep a model's reasons honest.

## For developers

```ts
import { openLibrary, importFile, exportBibtex } from "./packages/core/src/library/index.ts";

const lib = openLibrary(workspaceDir);          // creates library/library.db on first use
const report = await importFile(lib, "my-zotero-export.bib");
const works = lib.listWorks({ text: "spaced practice", yearFrom: 2018 });
await lib.attachFile(works[0].id, "paper.pdf"); // copies, hashes, reads the text
const hits = lib.searchText("massed practice");
lib.close();
```

The schema is versioned in the `schema_version` table and changed only by migrations (`MIGRATIONS` in `db.ts`); a library made by a newer version is refused rather than guessed at. Tests are in `packages/core/test/library/` and use temporary folders and no network.

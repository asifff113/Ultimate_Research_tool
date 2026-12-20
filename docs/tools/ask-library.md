# Ask your library

Ask a question and get an answer from your own papers, where **every sentence names the paper, the page and the exact quote behind it**. It also says so when your library does not answer.

Studies of tools like NotebookLM and SciSpace find that their usual failure is not an invented fact but **attribution drift**: a true sentence cited to the wrong paper or passage. This tool checks each sentence against the stored text of the work it cites, and leaves out what fails.

## How it works

1. **Find the passages.** The question is searched across the library (or one collection, one tag, or a list of works) with the library's full-text index ([grounding.md](grounding.md)). The best chunks of text go to the model. Works that have no quotable full text are searched by their abstract.
2. **Ask the model**, at temperature 0, for sentences. Each sentence must give the work, the passage and a **verbatim quote**. If the passages do not answer, the model says so.
3. **Check every sentence in code**, no model: the work exists and is not removed; the quote is in that work's stored text or abstract; every number of the sentence is in the paragraph holding the quote. A quote that is in a *different* work is reported as attribution drift, naming the work it is really from.
4. **Build the answer** from the sentences that pass. If none pass, the answer is "Your library does not answer this.", with the closest passages shown so you can look yourself.

For a question about several papers, each paper gets its own search and model request. A final request combines the checked answers and cites the quotes it uses. The tool adds counts in code when the evidence supplies a count for each contributing paper. If only one paper answers, its finding is still shown.

What fails is listed under "left out", with the reason, closed by default on the screen. A kept sentence marked **check: says more than its quote** merits a closer look at the cited passage.

## What may be quoted

- Full text is quoted only from **files you supplied** (attached or imported by you) or files with a **recorded licence**. A file fetched from the network (Europe PMC, Unpaywall, arXiv) without a recorded licence is not shown to the model and not quoted; the work is answered from its **abstract** instead, and the answer says so.
- "Open licences only" narrows full text to Creative Commons and public domain files.
- Every result states its **coverage**: how many works were in scope, how many have quotable full text, how many were answered from the abstract only, and how many passages were left out for want of a licence.

## Conversations

A conversation is saved in `<workspace>/library/threads/`. A follow-up sends the earlier questions and the sentences that were kept to the model, so "and in adults?" works, but **every new sentence is checked again** against the stored text; an earlier answer is never trusted.

## Where it is

- **Screen:** the "Ask your library" card. A question box, a scope picker, the answer with numbered citations; a number opens its paragraph with the quote marked. "Copy as Markdown with citekeys" puts `[@key]` after each sentence, ready for a paper.
- **Command:** `urt ask "<question>" [--collection <name>] [--tag <name>] [--provider <p> --model <m>] [--thread <id>] [--open] [--markdown] [--out <file.md>]`. The library is the one in `--workspace` (default `papers`).
- **MCP:** `urt_library_ask`, for other AI assistants. It uses only models on this computer.
- **Engine:** `askLibrary`, `askInThread`, `answerMarkdown` in `packages/core/src/ask-library/`.

## The run log

Each question is one line of `<workspace>/library/runs.jsonl`: the run id (shown with the answer), the model, temperature, the **full prompt**, the chunks shown, and the sentences kept and dropped with their reasons. That makes an answer reproducible and checkable. The log stays on your computer.

## What leaves the computer

The **question** and the **retrieved passages** (and the earlier turns of a conversation) go to the model you pick. A multi-paper answer also sends the checked per-paper findings and their quotes for the final combination. With a local model, such as one run by Ollama on this computer, **nothing leaves**. With a hosted model, they are sent to that provider; the screen and the command say which, before asking. Nothing else is sent anywhere; search and every check run inside the library's own database file.

## Limits

The check proves a sentence has a real quote behind it in the right paper, and that its numbers are in that passage. It cannot prove that the sentence *means* what the quote says: read the quote next to the sentence, which is why every citation opens it.

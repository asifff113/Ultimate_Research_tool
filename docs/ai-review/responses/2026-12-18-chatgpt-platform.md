# ChatGPT: build one research platform instead of many subscriptions (2026-12-18)

Saved by the owner's request; merged into [../../PLATFORM-PLAN.md](../../PLATFORM-PLAN.md). Summary of the reply, not a copy:

- **Free tools today:** Semantic Scholar, Google Scholar, ResearchRabbit (free plan), Zotero, Elicit (limited), Consensus (limited), Connected Papers, ASReview, NotebookLM, VOSviewer, PubMed, Scite (paid).
- **Rebuild their capabilities on open data:** search (Semantic Scholar), extraction and reviews (Elicit), evidence answers (Consensus), citation networks (ResearchRabbit), supporting/contradicting citations (Scite), PDF explain and compare (SciSpace), chat over papers (NotebookLM), references (Zotero), screening (Rayyan), writing (Paperpal), statistics (Julius), bibliometrics (VOSviewer).
- **Free APIs:** OpenAlex, Semantic Scholar, Crossref, PubMed, Europe PMC, arXiv, Unpaywall.
- **Suggested stack:** Next.js, FastAPI, PostgreSQL, pgvector/Qdrant, LangGraph, Ollama, BGE/SPECTER2 embeddings, GROBID/Docling, Cytoscape.js, SciPy/Statsmodels, ASReview.
- **How to be better:** every claim with paper, verified DOI, supporting passage, page, evidence strength and conflicting findings; a literature matrix with custom columns; a research-gap engine that separates author-reported limitations from AI-inferred gaps; a reproducible log of queries, filters, criteria and exclusions.
- **Roadmap:** MVP search + PDF + cited chat + library → matrix and export → citation graph, gaps, screening → citation-context classification, stats, manuscript help → agents and collaboration.
- **Strongest advice:** make discovery, evidence verification and literature review excellent before adding twenty mediocre features. A global Scite clone needs full-text coverage and licences that open metadata does not give.

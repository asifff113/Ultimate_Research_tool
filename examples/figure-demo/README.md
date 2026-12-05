# Figure demo

Six result tables and a `figures.json` with one figure of each chart type: dot, strip, bar (SD, n, stars), line, heatmap and forest.

```powershell
pnpm urt figure examples/figure-demo
```

This writes SVG, source-data CSV, pgfplots (`.tex`) and caption files to `examples/figure-demo/out/figures/`, and `figures.html` and `figures.md` next to them. Once the paper has a draft, `pnpm urt export examples/figure-demo` embeds the same figures in its HTML, Markdown and LaTeX (Word gets each figure as a picture, then its caption). Cite a figure in the text with `[fig:recall-by-dataset]`. The tests render all four formats from a hand-built draft.

See [docs/FIGURES.md](../../docs/FIGURES.md).

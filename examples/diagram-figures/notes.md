# Diagram figures demo

Four diagrams that use the newer pieces: a three-panel comparison at one scale (17), a token strip, stacked block,
mask matrix and arrow classes (21), a pipeline with a zoom-in callout (23) and a PRISMA 2020 flow chart (24).

```powershell
pnpm urt diagram examples/diagram-figures           # draw all four to out/figures/
pnpm urt diagram gallery examples/diagram-figures   # every theme on one page
```

The numbers in the flow chart are invented and add up. Replace them with your own counts:
`pnpm urt diagram flow prisma --template`, then `pnpm urt diagram flow prisma counts.yaml`.

# Model benchmark

Which models write papers best with this tool, from our own tests. Run your own with:

```bash
pnpm urt bench --provider <provider> --model <name>
```

## What is measured

Three short tasks that mirror real use. Every score is computed by code; no AI judges another AI.

| Task | What the model must do | What is scored |
|---|---|---|
| **Claims** | Turn notes and a results table into the paper's claim list (structured JSON) | Valid output, results tied to table cells, no invented references |
| **Draft** | Write a Results paragraph from two claims | Numbers inserted as links to the data (none typed by hand, none invalid), few style problems |
| **Revise** | Improve an AI-sounding paragraph with locked numbers and citations | Rewrite accepted (nothing locked was lost or invented), AI patterns reduced |

**Score (0–100)** = reliability (50) + writing quality (30) + speed (20). Each task gets at most 10 minutes.

## Results

| # | Model | Where | Score | Reliability | Writing | Speed | Time | Tested |
|---|---|---|---|---|---|---|---|---|
| 1 | gemma4-coder (Ollama) | local | **84** | 50/50 | 30/30 | 4/20 | 246 s | 2026-11-29 |
| 2 | gemma4:12b (Ollama) | local | **81** | 50/50 | 30/30 | 1/20 | 292 s | 2026-11-29 |
| 3 | qwen3-vl:8b (Ollama) | local | **25** | 25/50 | 0/30 | 0/20 | 3790 s | 2026-11-29 |

Hardware for the local results: a laptop RTX 4070 with 8 GB VRAM, about 6 GB of it in use by other apps, so the models ran partly on the CPU. Speed scores will be much higher on a free GPU.

**Notes.**
- Both Gemma 4 models were fully reliable: every number linked, nothing typed by hand, and the AI patterns in the revise task went from 9 to 0.
- `qwen3-vl:8b` always reasons before answering, and on writing tasks it never got to the answer. Avoid thinking-only models for drafting.

Hosted models (Claude, GPT, Gemini and others) have not been benchmarked yet. Results are welcome: run `urt bench` and add your row to `leaderboard.json` in a pull request.

# How the app keeps improving

The app improves in three ways. All of them produce plain files, so the heavy work can happen anywhere (another computer, a university cluster, Colab) and only the result needs to come back here.

## 1. Learning from real papers: knowledge packs

```bash
urt learn ./papers/biology --field life-sciences     # PDF, Markdown, text or LaTeX
urt learn --list
```

Or use **Learning** in the web page, where you can pick a field and drop in papers.

For each field the app keeps a **knowledge pack** (`~/.urt/learned/<field>.json`) with:

| What | Used for |
|---|---|
| Example paragraphs from real papers, sorted by section (abstract, introduction, methods, results, discussion, …) | Style anchors. When you haven't given samples of your own writing, the writer and the draft improver are shown how published papers in your field write that section, and match the register without copying content. |
| How often each word appears in real writing in the field | The checker only flags an "overused" word if your draft uses it far more often than real papers in your field do. For example, "robust" is normal in statistics. |
| Sentence-length statistics per section | Reference for rhythm (used more in later versions). |

The same paper is never learned twice. Packs are capped in size: the newest 1,500 paragraphs per section type and the 30,000 most frequent words.

**Use papers you have the right to read.** Packs stay on your computer and are for your own use.

### Building packs elsewhere

A pack is JSON with this shape (`"format": "urt-knowledge-pack", "version": 1`):

```json
{
  "format": "urt-knowledge-pack", "version": 1, "field": "life-sciences", "updated": "…",
  "documents": [{ "name": "…", "title": "…", "words": 5210, "hash": "…", "added": "…" }],
  "paragraphs": [{ "kind": "methods", "text": "…", "source": "…", "words": 142 }],
  "vocab": { "the": 31544, "participants": 912 },
  "totalWords": 520000,
  "sentences": { "methods": { "n": 4120, "mean": 21.3, "sd": 9.8 } }
}
```

Build packs from thousands of papers on any machine, using this tool's `urt learn` or your own script that writes the same format. Then bring them in with `urt learn --import pack.json` or **Learning → Import pack**. Imports merge into the local pack and skip papers already in it.

## 2. Learning from your decisions: feedback

In an improved draft, the **Changes** tab has a **Keep original** button for every rewritten paragraph. Each time you use it, the original and the rejected rewrite are saved to `~/.urt/learned/feedback.jsonl`.

That is preference data: it tells a model what *you* consider a worse rewrite.

## 3. Training a model elsewhere

```bash
urt learn --export training.jsonl
```

Or use **Learning → Download training data**. The file is JSONL in two formats that most fine-tuning services accept:

- **Style examples** (chat format):
  `{"messages":[{"role":"system",…},{"role":"user","content":"Write a methods paragraph."},{"role":"assistant","content":"<real paragraph>"}]}`
- **Preference pairs** from your feedback:
  `{"prompt":"…","chosen":"<your original>","rejected":"<the rewrite you rejected>"}`

Fine-tune wherever you like:

- **Local:** a local model with Unsloth/Axolotl, exported to GGUF and loaded into Ollama with a Modelfile.
- **Hosted:** a hosted fine-tuning service.

Then connect the result in **Models** like any other model.

## Closing the loop: measure every change

Every improvement should show up as a number. Run the benchmark before and after:

```bash
urt bench --provider ollama --model my-finetuned-model
urt bench --list
```

The Models page shows your results next to the project's. A change that doesn't raise the score (or lowers reliability) isn't an improvement.

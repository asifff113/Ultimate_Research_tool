# Request: ideas to make this research tool better

I'm building a research tool for academics. Its first module is a **paper-writing assistant**. Its goal is to help researchers write papers that sound like *them* (not generic AI), keep proper academic structure, and hold up in peer review. Our current plan (v0.1) is below.

I'm looking for **your ideas to make it better**, not an assessment of how good it is. Be direct and skip the praise. Disagree wherever you think we're wrong.

Please answer in this structure:

1. **Top 5 ideas to make this better**, ranked by impact on researchers. For each one: what it is, why it matters, and effort (S/M/L).
2. **Missing features**: things researchers would love that the plan doesn't include. Cover the whole workflow: before writing, while writing, before submission, and after reviews come back.
3. **Cut or postpone**: what in the MVP is not worth building first, and why.
4. **Biggest risks**: why this could fail (users, tech, ethics, competition), and how to reduce each risk.
5. **Writing quality**: which "AI tells" in academic writing matter most? Which flags would be false alarms in normal scientific prose? Give concrete examples.
6. **Voice matching**: what's the most practical way to capture an author's style from only 2–5 of their documents?
7. **Tech choices**: would you change anything (TypeScript core, CLI + MCP server first, Tauri 2 app later, BYOK + Ollama/local models)? Why?
8. **The "wow" feature**: the one feature that would make a researcher tell their lab mates about this tool.
9. **Your own tells**: be honest. Which words, phrases, and structural patterns does *your* model overuse in academic writing? List as many as you can. We'll use them to build the linter.

Constraints to respect:
- The author stays in control of the content. The tool helps them write; it doesn't write the paper for them.
- No "undetectable" or "bypass the AI detector" features. We fix the writing itself and support honest AI-use disclosure.
- It must work with users' own API keys and with local models.

---

## Our current plan

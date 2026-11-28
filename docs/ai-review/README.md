# Getting ideas from other AIs

1. Open **`paste-this.md`**, copy all of it, and paste it into each AI as a new chat.
   - Good picks: **ChatGPT**, **Gemini**, **DeepSeek**, **Grok**, and **Perplexity**. Perplexity searches the web, so also ask it: *"Which competing tools did we miss?"*
   - A fresh **Claude.ai** chat also works. It won't have seen this conversation.
2. Save each reply as a file in `responses/`, e.g. `responses/chatgpt.md`, `responses/gemini.md`. Plain copy-paste is fine.
3. Tell Claude Code: *"merge the AI feedback."* It will produce `synthesis.md` with:
   - ideas several AIs agree on
   - strong ideas only one AI suggested
   - contradictions, and which side to take
   - a combined "AI tells" list for the linter (from question 9)
   - proposed changes to the plan, which you approve before anything is edited

Tip: if you'd rather your idea not be used for training, turn off training / data sharing in each AI's settings before pasting.

`paste-this.md` is built from `prompt.md` + `../vision-and-writing-module.md`. If the plan changes, ask Claude Code to rebuild it.

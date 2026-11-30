# Use the tool from another AI assistant (MCP)

`urt mcp` runs a [Model Context Protocol](https://modelcontextprotocol.io) server on standard input and output, so an assistant that supports MCP can write, revise, check and export papers with this tool. The rules stay the same as everywhere else: numbers come from your tables, citations from your references, and the checks are deterministic.

## Connect it

Use the full path to your copy of the project (`/path/to/ultimate-research-tool` below).

Claude Code:

```bash
claude mcp add research -- node /path/to/ultimate-research-tool/packages/cli/src/main.ts mcp --workspace /path/to/papers
```

Assistants configured with a JSON file (Claude Desktop and others):

```json
{
  "mcpServers": {
    "research": {
      "command": "node",
      "args": ["/path/to/ultimate-research-tool/packages/cli/src/main.ts", "mcp", "--workspace", "/path/to/papers"]
    }
  }
}
```

## Tools

| Tool | What it does |
|---|---|
| `urt_write` | Notes, results and references in; a checked and exported paper out |
| `urt_revise` | Improve an existing draft with numbers, citations and formulas locked |
| `urt_check` | The checks for a paper, with the values from your tables that fix vague comparisons |
| `urt_export` | Word, LaTeX, Markdown and HTML report; optionally returns the text |
| `urt_papers` | The papers in the workspace, and the genres and fields available |

## Where your text goes

- The server reads and writes only inside the workspace folder (`--workspace`, default `papers`).
- Writing and revising use a local model (Ollama) unless you start the server with another one: `--provider <id> --model <name>`.
- A call can name a different **local** provider. It cannot send your text to a remote provider you did not set up, unless you start the server with `--allow-remote`.
- Every result says which model was used and whether it is local. The assistant you connect sees the text you give it and the results it receives; that part is governed by that assistant, not by this tool.

Writing a paper with a local model takes minutes. The server reports progress; if your assistant gives up early, raise its tool timeout. Only one paper is written at a time.

The server supports the stateless protocol (2026-07-28) and the older handshake (2025-11-25 back to 2024-11-05).

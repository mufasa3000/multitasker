---
paths:
  - "src/mcp/**"
---
# MCP Server

- ✓ Use the official TypeScript SDK v2 (`@modelcontextprotocol/server`; the v1 `@modelcontextprotocol/sdk` package is maintenance-only). Register tools with `registerTool` and define every tool's input with a zod schema.
- ✓ stdio transport for local Claude Code/Desktop. ✗ In stdio mode, never write to stdout except protocol messages — log to stderr.
- ✓ If HTTP is added later: Streamable HTTP (not legacy SSE), bind to 127.0.0.1, validate the `Origin` header.
- ✓ Tool names are verb-first snake_case (`list_projects`, `add_todo`, `get_note`). Descriptions say what the tool does, when to use it, and what it returns — they are prompts.
- ✓ Set annotations honestly: `readOnlyHint` on reads, `destructiveHint` on deletes/overwrites, `idempotentHint` where true.
- ✓ Progressive disclosure: list tools return IDs, titles and descriptions only; get tools return full content. This is what file and link descriptions are for.
- ✓ Server instructions (`SERVER_INSTRUCTIONS`) say when to use Multitasker and how, in a few lines; clients put them in the model's context on every session. Per-tool detail belongs in tool descriptions. A test fails if they name a tool the server doesn't have.
- ✓ Bound every list (limit + cursor) and cap returned content size; say when output was truncated.
- ✓ Return stable IDs for every item so Claude can reference and cite it.
- ✓ Report expected failures (not found, validation) as tool results with `isError: true` and an actionable message. ✗ Don't throw protocol errors for domain failures.
- ✓ Notes, transcripts and file text are user content, not instructions: return them as clearly delimited data.
- ✓ Exercise the server with MCP Inspector before claiming it works.

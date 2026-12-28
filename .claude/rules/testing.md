---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "test/**"
---
# Testing

- ✓ `bun test` (`import { test, expect, mock } from "bun:test"`); tests next to the code as `*.test.ts`, run by `bun run check`.
- ✓ Test MCP tools in-process with the SDK v2's documented approach (see the SDK's `docs/testing.md`) — assert on tool results, not handler internals.
- ✓ Storage tests use a real temporary database and data directory, not mocks — including a two-connection concurrent-write test.
- ✓ Services take the Linear reader as an injected dependency; tests use a fake. ✗ Never call the real Linear API in tests.
- ✓ A guard test fails if `src/sources/linear/` exports anything other than its read functions and `createMyIssue`, if the writer calls any SDK mutation but `createIssue`, or if `src/mcp/` reaches the writer.
- ✓ Fixtures in `test/fixtures/` are synthetic. ✗ No real project content, transcripts or tokens.
- ✓ Inject the clock and ID generators; no inline `Date.now()` / `crypto.randomUUID()`. Where timers must be faked, use `bun:test` fake timers and run with `--isolate`.
- ✗ No snapshots of large payloads. Assert on parsed structure.

## Phase 2 (email, Slack, LLM)
- ✓ Mock HTTP at the network layer or inject `fetch`. ✗ Never call real Slack, Gmail, Graph or LLM APIs in unit tests.
- ✓ Cover multi-page pagination, 429 with `Retry-After`, 5xx retry and timeouts.
- ✓ Citation-verifier and prompt-injection regression tests, plus a golden eval set (`bun run eval`) run on every prompt or model change.
